/* ==============================
   #Описание
   ============================== */
/*
 * Цели в Firestore (users/{uid}/goals) и их общее состояние.
 * Синхронизация запускается один раз после входа (main.js); любой раздел читает готовый список
 * через getGoalsState() и подписывается через subscribeGoals().
 *
 * Деньги на цель кладёт и снимает только этот модуль: каждое движение — операция goal_in / goal_out
 * в users/{uid}/transactions. Запись операции, остаток аккаунта и накопленное на цели меняются
 * ОДНОЙ транзакцией Firestore, а проверки (хватает ли денег, не больше ли цели) делаются внутри неё,
 * поэтому две вкладки или два быстрых нажатия не сломают сумму.
 * Операции связаны с целью по id (goalId), а не по названию.
 *
 * Экспортирует: startGoals, stopGoals, getGoalsState, subscribeGoals, createGoal, updateGoal,
 * setGoalArchived, moveMoney, deleteGoalOperation, subscribeGoalOperations.
 * Зависит от: core/firebase.js, core/sdk/firestore.js, goals.model.js, transactions.model.js.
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
    query,
    runTransaction,
    serverTimestamp,
    where,
    writeBatch
} from "../core/sdk/firestore.js";
import { todayString } from "../utils/dates.js";
import { computeStatus } from "./goals.model.js";
import { computeBalanceDeltas, isGoalType } from "./transactions.model.js";

/* ==============================
   #Состояние
   ============================== */
const state = { status: "idle", error: null, uid: null, list: [], byId: new Map() };
const listeners = new Set();
let unsubscribe = null;

/* ==============================
   #Вспомогательные
   ============================== */
const goalsRef = (uid) => dataCollection(uid, "goals");
const transactionsRef = (uid) => dataCollection(uid, "transactions");
const accountRef = (uid, id) => dataDoc(uid, "accounts", id);

const emit = () => listeners.forEach((listener) => listener(state));

function requireUid() {
    if (!state.uid) throw new Error("Цели не запущены: пользователь не вошёл.");
    return state.uid;
}

const toMillis = (value) => (typeof value === "number" ? value : value?.toMillis?.() ?? Date.now());

/** Ошибка с кодом: по нему раздел показывает понятный текст. */
const fail = (code, message) => Object.assign(new Error(message), { code });

/* ==============================
   #Подписка
   ============================== */
/** Запускает синхронизацию для пользователя. Повторный вызов начинает заново. */
export function startGoals(uid) {
    stopGoals();
    state.uid = uid;
    state.status = "loading";
    emit();

    unsubscribe = onSnapshot(goalsRef(uid), (snapshot) => {
        state.list = snapshot.docs
            .map((item) => ({ id: item.id, ...item.data(), createdAtMs: toMillis(item.data().createdAt) }))
            .sort((a, b) => a.createdAtMs - b.createdAtMs);
        state.byId = new Map(state.list.map((goal) => [goal.id, goal]));
        state.status = "ready";
        state.error = null;
        emit();
    }, (error) => {
        console.error("[goals]", error);
        state.status = "error";
        state.error = error;
        emit();
    });
}

export function stopGoals() {
    unsubscribe?.();
    unsubscribe = null;
    Object.assign(state, { status: "idle", error: null, uid: null, list: [], byId: new Map() });
    emit();
}

export function getGoalsState() {
    return state;
}

/** Подписка на изменения. Возвращает функцию отписки. */
export function subscribeGoals(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Операции цели (взносы и снятия), для истории и прогноза. onChange(список, новые сверху). */
export function subscribeGoalOperations(goalId, onChange, onError) {
    const operationsQuery = query(transactionsRef(requireUid()), where("goalId", "==", goalId));
    return onSnapshot(operationsQuery, (snapshot) => {
        onChange(snapshot.docs
            .map((item) => ({ id: item.id, ...item.data(), createdAtMs: toMillis(item.data().createdAt) }))
            .sort((a, b) => b.date.localeCompare(a.date) || b.createdAtMs - a.createdAtMs));
    }, onError);
}

/* ==============================
   #Запись: сами цели
   ============================== */
/** draft: { name, note, targetMinor, deadline, icon, color }. */
export async function createGoal(draft, currency) {
    const batch = writeBatch(db);
    batch.set(doc(goalsRef(requireUid())), {
        name: draft.name,
        note: draft.note,
        icon: draft.icon,
        color: draft.color,
        currency,
        targetMinor: draft.targetMinor,
        savedMinor: 0,
        deadline: draft.deadline || null,
        status: "active",
        archived: false,
        achievedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    });
    await batch.commit();
}

/**
 * Меняет название, описание, сумму цели, срок, значок и цвет. Если сумму уменьшили до накопленного или ниже,
 * цель сразу считается достигнутой; если увеличили — снова в работе.
 */
export function updateGoal(goalId, draft) {
    const reference = doc(goalsRef(requireUid()), goalId);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw fail("not-found", "Цель удалена.");
        const current = snapshot.data();
        const status = computeStatus(current.savedMinor, draft.targetMinor);
        transaction.set(reference, {
            ...current,
            name: draft.name,
            note: draft.note,
            icon: draft.icon,
            color: draft.color,
            targetMinor: draft.targetMinor,
            deadline: draft.deadline || null,
            status,
            achievedAt: status === "achieved" ? current.achievedAt ?? todayString() : null,
            updatedAt: serverTimestamp()
        });
    });
}

export async function setGoalArchived(goalId, archived) {
    const reference = doc(goalsRef(requireUid()), goalId);
    await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw fail("not-found", "Цель удалена.");
        transaction.set(reference, { ...snapshot.data(), archived, updatedAt: serverTimestamp() });
    });
}

/* ==============================
   #Запись: деньги на цель и с цели
   ============================== */
/**
 * Кладёт деньги на цель (kind "in") или снимает (kind "out"). move: { kind, amountMinor, accountId, date, note }.
 * Проверки повторяются внутри транзакции по свежим данным из базы.
 */
export function moveMoney(goalId, move) {
    const uid = requireUid();
    const goalReference = doc(goalsRef(uid), goalId);
    const accountReference = accountRef(uid, move.accountId);
    const operationReference = doc(transactionsRef(uid));

    return runTransaction(db, async (transaction) => {
        const goalSnapshot = await transaction.get(goalReference);
        const accountSnapshot = await transaction.get(accountReference);
        if (!goalSnapshot.exists()) throw fail("not-found", "Цель удалена.");
        if (!accountSnapshot.exists()) throw fail("not-found", "Аккаунт не найден.");

        const goal = goalSnapshot.data();
        const account = accountSnapshot.data();
        if (goal.archived) throw fail("goal-archived", "Цель в архиве.");
        if (account.currency !== goal.currency) throw fail("currency-mismatch", "Разные валюты.");

        const remaining = goal.targetMinor - goal.savedMinor;
        if (move.kind === "in") {
            if (move.amountMinor > remaining) throw fail("goal-remaining", "Больше, чем осталось до цели.");
            if (move.amountMinor > account.balanceMinor) throw fail("insufficient-funds", "Не хватает денег на аккаунте.");
        } else if (move.amountMinor > goal.savedMinor) {
            throw fail("goal-saved", "На цели меньше, чем вы снимаете.");
        }

        const savedMinor = goal.savedMinor + (move.kind === "in" ? move.amountMinor : -move.amountMinor);
        const status = computeStatus(savedMinor, goal.targetMinor);
        const operation = {
            type: move.kind === "in" ? "goal_in" : "goal_out",
            amountMinor: move.amountMinor,
            currency: goal.currency,
            date: move.date,
            accountId: move.accountId,
            goalId,
            note: move.note ?? "",
            tags: []
        };

        transaction.set(operationReference, { ...operation, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        for (const [accountId, delta] of computeBalanceDeltas(null, operation)) {
            transaction.update(accountRef(uid, accountId), { balanceMinor: increment(delta), updatedAt: serverTimestamp() });
        }
        transaction.set(goalReference, {
            ...goal,
            savedMinor,
            status,
            achievedAt: status === "achieved" ? goal.achievedAt ?? move.date : null,
            updatedAt: serverTimestamp()
        });
    });
}

/** Удаляет взнос или снятие: деньги возвращаются туда, откуда пришли (и на аккаунт, и на цель). */
export function deleteGoalOperation(operationId) {
    const uid = requireUid();
    const operationReference = doc(transactionsRef(uid), operationId);

    return runTransaction(db, async (transaction) => {
        const operationSnapshot = await transaction.get(operationReference);
        if (!operationSnapshot.exists()) return;
        const operation = operationSnapshot.data();
        if (!isGoalType(operation.type)) throw fail("not-goal-operation", "Это не операция цели.");

        const goalReference = doc(goalsRef(uid), operation.goalId);
        const goalSnapshot = await transaction.get(goalReference);
        const goal = goalSnapshot.exists() ? goalSnapshot.data() : null;

        // Отмена взноса уменьшает накопленное, отмена снятия — увеличивает.
        const undoDelta = operation.type === "goal_in" ? -operation.amountMinor : operation.amountMinor;
        if (goal) {
            const savedMinor = goal.savedMinor + undoDelta;
            if (savedMinor < 0) throw fail("goal-saved", "Нельзя удалить: на цели уже меньше этой суммы.");
            if (savedMinor > goal.targetMinor) throw fail("goal-remaining", "Нельзя удалить: накопленное превысит цель.");
            const status = computeStatus(savedMinor, goal.targetMinor);
            transaction.set(goalReference, {
                ...goal,
                savedMinor,
                status,
                achievedAt: status === "achieved" ? goal.achievedAt : null,
                updatedAt: serverTimestamp()
            });
        }
        for (const [accountId, delta] of computeBalanceDeltas(operation, null)) {
            transaction.update(accountRef(uid, accountId), { balanceMinor: increment(delta), updatedAt: serverTimestamp() });
        }
        transaction.delete(operationReference);
    });
}
