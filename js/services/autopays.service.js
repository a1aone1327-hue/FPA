/* ==============================
   #Описание
   ============================== */
/*
 * Автоплатежи в Firestore (users/{uid}/autopays) и их общее состояние.
 * Синхронизация запускается один раз после входа (main.js); любой раздел читает готовый список
 * через getAutopaysState() и подписывается через subscribeAutopays().
 *
 * ОПЕРАЦИИ ПО РАСПИСАНИЮ. У проекта нет своего сервера, поэтому операции создаёт приложение
 * в браузере: после входа, при возвращении на вкладку, в полночь и после правки автоплатежа
 * (runDueAutopays). Если человек не заходил неделю, операции создаются с датами тех дней, когда
 * они должны были быть. Защита от дублей — в двух местах:
 *   1) курсор nextDate двигается ВМЕСТЕ с созданием операций, одной транзакцией Firestore;
 *   2) у каждой операции предсказуемый id (operationIdFor): повторная попытка попадает в тот же документ,
 *      а уже существующий платёж пропускается.
 * Остаток аккаунта меняется в той же транзакции, что и операции.
 *
 * Экспортирует: startAutopays, stopAutopays, getAutopaysState, subscribeAutopays, runDueAutopays,
 * createAutopay, updateAutopay, setAutopayStatus, setAutopayArchived.
 * Зависит от: core/firebase.js, core/sdk/firestore.js, autopays.model.js, utils/dates.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { db } from "../core/firebase.js";
import { dataCollection, dataDoc } from "../core/data-paths.js";
import {
    doc,
    increment,
    onSnapshot,
    runTransaction,
    serverTimestamp
} from "../core/sdk/firestore.js";
import { todayString } from "../utils/dates.js";
import {
    buildAutopayOperation, computeNextDate, isDue, operationIdFor, planRun, resolveNextDate
} from "./autopays.model.js";

/* ==============================
   #Состояние
   ============================== */
const state = {
    status: "idle",     // idle | loading | ready | error
    error: null,
    uid: null,
    list: [],           // все автоплатежи, включая архивные, в порядке создания
    byId: new Map(),
    run: { running: false, error: null, createdTotal: 0 },
    blocked: new Set()  // автоплатежи, которые не удалось обработать: повторяем при возврате на вкладку или вручную
};

const listeners = new Set();
let unsubscribe = null;
let running = null;           // идущий сейчас проход (Promise), чтобы не запускать два одновременно
let onCreated = null;         // обратный вызов для сообщения «создано N операций»
let midnightTimer = null;

const MAX_PASSES = 20;        // 20 проходов по MAX_PER_RUN операций — с большим запасом на «не заходил год»

/* ==============================
   #Вспомогательные
   ============================== */
const autopaysRef = (uid) => dataCollection(uid, "autopays");
const transactionsRef = (uid) => dataCollection(uid, "transactions");
const accountRef = (uid, id) => dataDoc(uid, "accounts", id);

const emit = () => listeners.forEach((listener) => listener(state));

function requireUid() {
    if (!state.uid) throw new Error("Автоплатежи не запущены: пользователь не вошёл.");
    return state.uid;
}

const toMillis = (value) => (typeof value === "number" ? value : value?.toMillis?.() ?? Date.now());

/** Ошибка с кодом: по нему раздел показывает понятный текст. */
const fail = (code, message) => Object.assign(new Error(message), { code });

/* ==============================
   #Подписка
   ============================== */
/**
 * Запускает синхронизацию для пользователя. Повторный вызов начинает заново.
 * options.onCreated(count) вызывается, когда по расписанию создано count операций.
 */
export function startAutopays(uid, options = {}) {
    stopAutopays();
    state.uid = uid;
    state.status = "loading";
    onCreated = options.onCreated ?? null;
    emit();

    unsubscribe = onSnapshot(autopaysRef(uid), (snapshot) => {
        state.list = snapshot.docs
            .map((item) => ({ id: item.id, ...item.data(), createdAtMs: toMillis(item.data().createdAt) }))
            .sort((a, b) => a.createdAtMs - b.createdAtMs);
        state.byId = new Map(state.list.map((rule) => [rule.id, rule]));
        state.status = "ready";
        state.error = null;
        emit();
        // Правило только что создали или поправили, либо пришли данные после входа: проверяем, нет ли платежей к созданию.
        runDueAutopays();
    }, (error) => {
        console.error("[autopays]", error);
        state.status = "error";
        state.error = error;
        emit();
    });

    document.addEventListener("visibilitychange", handleVisibility);
    scheduleMidnightRun();
}

export function stopAutopays() {
    unsubscribe?.();
    unsubscribe = null;
    document.removeEventListener("visibilitychange", handleVisibility);
    clearTimeout(midnightTimer);
    midnightTimer = null;
    onCreated = null;
    Object.assign(state, {
        status: "idle", error: null, uid: null, list: [], byId: new Map(),
        run: { running: false, error: null, createdTotal: 0 }, blocked: new Set()
    });
    emit();
}

export function getAutopaysState() {
    return state;
}

/** Подписка на изменения. Возвращает функцию отписки. */
export function subscribeAutopays(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function handleVisibility() {
    if (document.visibilityState === "visible") runDueAutopays({ force: true });
}

/** Следующий проход — сразу после полуночи: если приложение осталось открытым, новый день не пропустим. */
function scheduleMidnightRun() {
    clearTimeout(midnightTimer);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
    midnightTimer = setTimeout(() => {
        runDueAutopays({ force: true });
        scheduleMidnightRun();
    }, next - now);
}

/* ==============================
   #Создание операций по расписанию
   ============================== */
/**
 * Создаёт операции за все наступившие дни платежей. Возвращает, сколько операций создано.
 * force = true снимает блокировку с автоплатежей, которые не удалось обработать раньше.
 * Одновременно идёт один проход: повторный вызов возвращает уже идущий.
 */
export function runDueAutopays({ force = false } = {}) {
    if (!state.uid || state.status !== "ready") return Promise.resolve(0);
    if (running) return running;

    const today = todayString();
    if (force) state.blocked.clear();
    if (!state.list.some((rule) => isDue(rule, today) && !state.blocked.has(rule.id))) return Promise.resolve(0);

    running = (async () => {
        const uid = state.uid;
        let created = 0;
        state.run = { ...state.run, running: true, error: null };
        emit();

        try {
            for (let pass = 0; pass < MAX_PASSES && state.uid === uid; pass += 1) {
                const dayNow = todayString();
                const due = state.list.filter((rule) => isDue(rule, dayNow) && !state.blocked.has(rule.id));
                if (!due.length) break;

                let processed = 0;
                for (const rule of due) {
                    try {
                        const result = await processRule(uid, rule.id, dayNow);
                        processed += result.processed;
                        created += result.created;
                    } catch (error) {
                        // Не ломаем остальные автоплатежи: этот откладываем, причину покажет раздел.
                        console.error("[autopays] не удалось обработать", rule.id, error);
                        state.blocked.add(rule.id);
                        if (error?.code !== "account-unavailable") state.run = { ...state.run, error };
                    }
                }
                // Список автоплатежей обновляется снимком Firestore с задержкой, поэтому «ничего не обработано»
                // (а не «список пуст») — признак, что пора остановиться.
                if (!processed) break;
            }
        } finally {
            running = null;
            state.run = { running: false, error: state.run.error, createdTotal: state.run.createdTotal + created };
            emit();
        }
        if (created) onCreated?.(created);
        return created;
    })();
    return running;
}

/**
 * Один проход по одному автоплатежу в ОДНОЙ транзакции: операции, остаток аккаунта и курсор.
 * Всё читается заново внутри транзакции: если другая вкладка уже всё создала, здесь ничего не произойдёт.
 */
function processRule(uid, ruleId, today) {
    const ruleReference = doc(autopaysRef(uid), ruleId);

    return runTransaction(db, async (transaction) => {
        const ruleSnapshot = await transaction.get(ruleReference);
        if (!ruleSnapshot.exists()) return { processed: 0, created: 0 };
        const rule = { id: ruleId, ...ruleSnapshot.data() };
        if (!isDue(rule, today)) return { processed: 0, created: 0 };

        const plan = planRun(rule, today);
        if (!plan.dates.length) return { processed: 0, created: 0 };

        const accountReference = accountRef(uid, rule.accountId);
        const accountSnapshot = await transaction.get(accountReference);
        if (!accountSnapshot.exists() || accountSnapshot.data().archived) throw fail("account-unavailable", "Аккаунт автоплатежа в архиве или удалён.");
        if (accountSnapshot.data().currency !== rule.currency) throw fail("currency-mismatch", "Валюта аккаунта изменилась.");

        // Платёж, чей документ уже есть (например, правили график), пропускаем: так не будет дубля и двойного списания.
        const operationReferences = plan.dates.map((date) => doc(transactionsRef(uid), operationIdFor(ruleId, date)));
        const existing = await Promise.all(operationReferences.map((reference) => transaction.get(reference)));

        let created = 0;
        plan.dates.forEach((date, index) => {
            if (existing[index].exists()) return;
            transaction.set(operationReferences[index], {
                ...buildAutopayOperation(rule, date),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
            created += 1;
        });

        if (created) {
            const delta = (rule.type === "income" ? 1 : -1) * rule.amountMinor * created;
            transaction.update(accountReference, { balanceMinor: increment(delta), updatedAt: serverTimestamp() });
        }
        transaction.update(ruleReference, {
            nextDate: plan.nextDate,
            lastRunDate: plan.dates[plan.dates.length - 1],
            generatedCount: (rule.generatedCount ?? 0) + created,
            updatedAt: serverTimestamp()
        });
        return { processed: plan.dates.length, created };
    });
}

/* ==============================
   #Запись
   ============================== */
/**
 * draft — результат toStoredAutopay(); currency — валюта аккаунта автоплатежа.
 * Курсор ставится на дату начала: если она в прошлом, операции за эти дни создадутся сразу.
 */
export async function createAutopay(draft, currency) {
    const reference = doc(autopaysRef(requireUid()));
    await runTransaction(db, async (transaction) => {
        transaction.set(reference, {
            ...draft,
            currency,
            nextDate: computeNextDate(draft, draft.startDate),
            lastRunDate: null,
            generatedCount: 0,
            status: "active",
            archived: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
    });
}

/**
 * Меняет автоплатёж. Уже созданные операции не трогаем: правка действует на будущие платежи.
 * Курсор пересчитывается по resolveNextDate().
 */
export function updateAutopay(ruleId, draft) {
    const reference = doc(autopaysRef(requireUid()), ruleId);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw fail("not-found", "Автоплатёж удалён.");
        const current = snapshot.data();
        transaction.set(reference, {
            ...current,
            ...draft,
            nextDate: resolveNextDate(current, draft, todayString()),
            updatedAt: serverTimestamp()
        });
    });
}

/**
 * Пауза и возобновление. Пока автоплатёж на паузе, операции не создаются; при возобновлении платежи
 * за время паузы НЕ создаются задним числом — график продолжается с ближайшего дня.
 */
export function setAutopayStatus(ruleId, status) {
    const reference = doc(autopaysRef(requireUid()), ruleId);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw fail("not-found", "Автоплатёж удалён.");
        const current = snapshot.data();
        const patch = { status, updatedAt: serverTimestamp() };
        if (status === "active") patch.nextDate = computeNextDate(current, todayString());
        transaction.update(reference, patch);
    });
}

/** Архив и возврат из архива. При возврате платежи за время в архиве не создаются, как и после паузы. */
export function setAutopayArchived(ruleId, archived) {
    const reference = doc(autopaysRef(requireUid()), ruleId);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw fail("not-found", "Автоплатёж удалён.");
        const current = snapshot.data();
        const patch = { archived, updatedAt: serverTimestamp() };
        if (!archived && current.nextDate) patch.nextDate = computeNextDate(current, todayString());
        transaction.update(reference, patch);
    });
}
