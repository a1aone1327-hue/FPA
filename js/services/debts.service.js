/* ==============================
   #Описание
   ============================== */
/*
 * Долги между людьми в Firestore (users/{uid}/debts, погашения — подколлекция payments) и их общее состояние.
 * Синхронизация запускается один раз после входа (main.js); раздел читает готовый список через getDebtsState()
 * и подписывается через subscribeDebts(). Погашения одного долга читаются по запросу: subscribeDebtPayments().
 *
 * Если долг tracked (деньги учитываются на аккаунте), выдача или получение и каждое погашение — операции
 * «debt_out» / «debt_in» с признаком debtId (см. debts.model.js): остаток аккаунта меняется в той же транзакции.
 * Запись о погашении хранит состояние долга «до» и ссылку на операцию, поэтому ПОСЛЕДНЕЕ погашение можно отменить.
 * Долг, по которому ещё не было погашений, можно отменить целиком (deleteDebt): операция выдачи удаляется,
 * остаток аккаунта возвращается.
 *
 * Экспортирует: startDebts, stopDebts, getDebtsState, subscribeDebts, subscribeDebtPayments, createDebt, updateDebt,
 * repayDebt, undoLastRepayment, deleteDebt, setDebtArchived.
 * Зависит от: core/firebase.js, core/data-paths.js, core/sdk/firestore.js, debts.model.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { db } from "../core/firebase.js";
import { dataCollection, dataDoc, dataSubcollection, dataSubdoc } from "../core/data-paths.js";
import { increment, onSnapshot, orderBy, query, runTransaction, serverTimestamp } from "../core/sdk/firestore.js";
import { STATE_FIELDS, applyRepayment, openingType, repaymentType, snapshotState } from "./debts.model.js";

/* ==============================
   #Состояние
   ============================== */
const state = {
    status: "idle",   // idle | loading | ready | error
    error: null,
    uid: null,
    list: [],         // все долги, включая закрытые и архивные, в порядке создания
    byId: new Map()
};

const listeners = new Set();
let unsubscribe = null;

/* ==============================
   #Вспомогательные
   ============================== */
const emit = () => listeners.forEach((listener) => listener(state));

function requireUid() {
    if (!state.uid) throw new Error("Долги не запущены: пользователь не вошёл.");
    return state.uid;
}

const toMillis = (value) => (typeof value === "number" ? value : value?.toMillis?.() ?? Date.now());

/** Ошибка с кодом: по нему раздел показывает понятный текст. */
const fail = (code, message) => Object.assign(new Error(message), { code });

/** Аккаунт для движения денег: должен существовать, быть действующим и в валюте долга. */
async function readUsableAccount(transaction, uid, accountId, currency) {
    const reference = dataDoc(uid, "accounts", accountId);
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists() || snapshot.data().archived) throw fail("account-unavailable", "Аккаунт в архиве или удалён.");
    if (snapshot.data().currency !== currency) throw fail("currency-mismatch", "Валюта аккаунта не совпадает с валютой долга.");
    return reference;
}

/* ==============================
   #Подписка
   ============================== */
export function startDebts(uid) {
    stopDebts();
    state.uid = uid;
    state.status = "loading";
    emit();

    unsubscribe = onSnapshot(dataCollection(uid, "debts"), (snapshot) => {
        state.list = snapshot.docs
            .map((item) => ({ id: item.id, ...item.data(), createdAtMs: toMillis(item.data().createdAt) }))
            .sort((a, b) => a.createdAtMs - b.createdAtMs);
        state.byId = new Map(state.list.map((debt) => [debt.id, debt]));
        state.status = "ready";
        state.error = null;
        emit();
    }, (error) => {
        console.error("[debts]", error);
        state.status = "error";
        state.error = error;
        emit();
    });
}

export function stopDebts() {
    unsubscribe?.();
    unsubscribe = null;
    Object.assign(state, { status: "idle", error: null, uid: null, list: [], byId: new Map() });
    emit();
}

export function getDebtsState() {
    return state;
}

/** Подписка на изменения. Возвращает функцию отписки. */
export function subscribeDebts(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Погашения одного долга, от старых к новым. Возвращает функцию отписки. */
export function subscribeDebtPayments(debtId, listener, onError) {
    const reference = query(dataSubcollection(requireUid(), "debts", debtId, "payments"), orderBy("createdAt", "asc"));
    return onSnapshot(reference, (snapshot) => listener(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))), onError);
}

/* ==============================
   #Запись: долг
   ============================== */
/**
 * stored — результат toStoredDebt(); currency — валюта аккаунта (или валюта профиля, если деньги не учитываются).
 * Для tracked-долга в той же транзакции создаётся операция выдачи или получения и меняется остаток аккаунта.
 */
export function createDebt(stored, currency) {
    const uid = requireUid();
    const debtRef = dataDoc(uid, "debts");

    return runTransaction(db, async (transaction) => {
        const record = { ...stored, currency, archived: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
        if (stored.tracked) {
            const accountRef = await readUsableAccount(transaction, uid, stored.accountId, currency);
            const operationRef = dataDoc(uid, "transactions");
            const type = openingType(stored.direction);
            transaction.set(operationRef, {
                type,
                amountMinor: stored.principalMinor,
                currency,
                date: stored.startDate,
                accountId: stored.accountId,
                debtId: debtRef.id,
                note: `${stored.direction === "lent" ? "Дал в долг" : "Взял в долг"}: ${stored.person}`.slice(0, 200),
                tags: [],
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
            transaction.update(accountRef, { balanceMinor: increment(type === "debt_in" ? stored.principalMinor : -stored.principalMinor), updatedAt: serverTimestamp() });
            record.openingTransactionId = operationRef.id;
        }
        transaction.set(debtRef, record);
    });
}

/** Правка: только имя, комментарий и срок возврата. Сумма, дата, вид и учёт денег после создания не меняются. */
export function updateDebt(debtId, stored) {
    const reference = dataDoc(requireUid(), "debts", debtId);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw fail("not-found", "Долг удалён.");
        transaction.update(reference, { person: stored.person, note: stored.note, dueDate: stored.dueDate, updatedAt: serverTimestamp() });
    });
}

export function setDebtArchived(debtId, archived) {
    const reference = dataDoc(requireUid(), "debts", debtId);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw fail("not-found", "Долг удалён.");
        transaction.update(reference, { archived, updatedAt: serverTimestamp() });
    });
}

/**
 * Отмена долга целиком, пока не было ни одного погашения: операция выдачи или получения удаляется,
 * остаток аккаунта возвращается, сам долг удаляется. Если погашения были, сначала отмените их.
 */
export function deleteDebt(debtId) {
    const uid = requireUid();
    const debtRef = dataDoc(uid, "debts", debtId);

    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(debtRef);
        if (!snapshot.exists()) throw fail("not-found", "Долг уже удалён.");
        const debt = snapshot.data();
        if (debt.lastPaymentId) throw fail("has-payments", "По долгу были погашения: сначала отмените их.");

        let operation = null;
        let accountSnapshot = null;
        const operationRef = debt.openingTransactionId ? dataDoc(uid, "transactions", debt.openingTransactionId) : null;
        const accountRef = debt.tracked ? dataDoc(uid, "accounts", debt.accountId) : null;
        if (operationRef) operation = await transaction.get(operationRef);
        if (accountRef) accountSnapshot = await transaction.get(accountRef);

        // Операцию могли уже убрать иначе (тогда остаток аккаунта уже вернулся): возвращаем деньги, только если она была.
        if (operation?.exists()) {
            transaction.delete(operationRef);
            if (accountSnapshot?.exists()) {
                const back = operation.data().type === "debt_in" ? -operation.data().amountMinor : operation.data().amountMinor;
                transaction.update(accountRef, { balanceMinor: increment(back), updatedAt: serverTimestamp() });
            }
        }
        transaction.delete(debtRef);
    });
}

/* ==============================
   #Запись: погашения
   ============================== */
/**
 * Погашение (частичное или полное): details — { date, accountId (нужен только для tracked-долга) }, amountMinor — сумма.
 * Всё в одной транзакции: долг, запись о погашении и (для tracked) операция с остатком аккаунта.
 */
export function repayDebt(debtId, details, amountMinor) {
    const uid = requireUid();
    const debtRef = dataDoc(uid, "debts", debtId);

    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(debtRef);
        if (!snapshot.exists()) throw fail("not-found", "Долг удалён.");
        const debt = snapshot.data();
        if (debt.status !== "active") throw fail("debt-closed", "Долг уже закрыт.");
        if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > debt.balanceMinor) throw fail("invalid-amount", "Сумма — от копейки до остатка долга.");

        const accountRef = debt.tracked ? await readUsableAccount(transaction, uid, details.accountId, debt.currency) : null;
        const { next, payment } = applyRepayment(debt, amountMinor);
        const paymentRef = dataSubdoc(uid, "debts", debtId, "payments");

        let transactionId = null;
        if (debt.tracked) {
            const operationRef = dataDoc(uid, "transactions");
            const type = repaymentType(debt.direction);
            transaction.set(operationRef, {
                type,
                amountMinor,
                currency: debt.currency,
                date: details.date,
                accountId: details.accountId,
                debtId,
                note: `${debt.direction === "lent" ? "Мне вернули" : "Вернул долг"}: ${debt.person}`.slice(0, 200),
                tags: [],
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
            transaction.update(accountRef, { balanceMinor: increment(type === "debt_in" ? amountMinor : -amountMinor), updatedAt: serverTimestamp() });
            transactionId = operationRef.id;
        }
        transaction.set(paymentRef, {
            ...payment,
            date: details.date,
            accountId: debt.tracked ? details.accountId : null,
            transactionId,
            before: snapshotState(debt),
            createdAt: serverTimestamp()
        });
        transaction.update(debtRef, { ...next, lastPaymentId: paymentRef.id, updatedAt: serverTimestamp() });
        return payment;
    });
}

/**
 * Отмена ПОСЛЕДНЕГО погашения: долг возвращается в состояние «до», операция и запись удаляются,
 * остаток аккаунта восстанавливается. Одной транзакцией.
 */
export function undoLastRepayment(debtId) {
    const uid = requireUid();
    const debtRef = dataDoc(uid, "debts", debtId);

    return runTransaction(db, async (transaction) => {
        const debtSnapshot = await transaction.get(debtRef);
        if (!debtSnapshot.exists()) throw fail("not-found", "Долг удалён.");
        const debt = debtSnapshot.data();
        if (!debt.lastPaymentId) throw fail("nothing-to-undo", "Погашений для отмены нет.");

        const paymentRef = dataSubdoc(uid, "debts", debtId, "payments", debt.lastPaymentId);
        const paymentSnapshot = await transaction.get(paymentRef);
        if (!paymentSnapshot.exists()) throw fail("nothing-to-undo", "Запись о погашении не найдена.");
        const payment = paymentSnapshot.data();

        let operationRef = null;
        let operation = null;
        let accountRef = null;
        let accountSnapshot = null;
        if (payment.transactionId) {
            operationRef = dataDoc(uid, "transactions", payment.transactionId);
            operation = await transaction.get(operationRef);
            accountRef = dataDoc(uid, "accounts", payment.accountId);
            accountSnapshot = await transaction.get(accountRef);
        }

        const restored = Object.fromEntries(STATE_FIELDS.map((field) => [field, payment.before[field] ?? null]));
        transaction.update(debtRef, { ...restored, updatedAt: serverTimestamp() });
        transaction.delete(paymentRef);
        if (operation?.exists()) {
            transaction.delete(operationRef);
            if (accountSnapshot?.exists()) {
                const back = operation.data().type === "debt_in" ? -operation.data().amountMinor : operation.data().amountMinor;
                transaction.update(accountRef, { balanceMinor: increment(back), updatedAt: serverTimestamp() });
            }
        }
    });
}
