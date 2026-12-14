/* ==============================
   #Описание
   ============================== */
/*
 * Кредиты в Firestore (users/{uid}/credits, платежи — подколлекция payments) и их общее состояние.
 * Синхронизация запускается один раз после входа (main.js); раздел читает готовый список через
 * getCreditsState() и подписывается через subscribeCredits(). Платежи конкретного кредита читаются
 * по запросу: subscribeCreditPayments().
 *
 * ПЛАТЁЖ — одна транзакция Firestore, где вместе меняются: кредит (остаток, срок, счётчики), операция «расход»
 * (с признаком creditId: в «Операциях» её не правят), остаток аккаунта и запись о платеже. Запись о платеже хранит
 * состояние кредита «до» и ссылку на операцию, поэтому ПОСЛЕДНИЙ платёж можно отменить: всё возвращается назад.
 * Расчёты — в credits.model.js.
 *
 * Экспортирует: startCredits, stopCredits, getCreditsState, subscribeCredits, subscribeCreditPayments,
 * createCredit, updateCredit, payCredit, repayEarly, undoLastPayment, setCreditArchived.
 * Зависит от: core/firebase.js, core/data-paths.js, core/sdk/firestore.js, credits.model.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { db } from "../core/firebase.js";
import { dataCollection, dataDoc, dataSubcollection, dataSubdoc } from "../core/data-paths.js";
import {
    increment, onSnapshot, orderBy, query, runTransaction, serverTimestamp
} from "../core/sdk/firestore.js";
import { STATE_FIELDS, applyEarlyPayment, applyRegularPayment, canEditTerms, snapshotState } from "./credits.model.js";

/* ==============================
   #Состояние
   ============================== */
const state = {
    status: "idle",   // idle | loading | ready | error
    error: null,
    uid: null,
    list: [],         // все кредиты, включая закрытые и архивные, в порядке создания
    byId: new Map()
};

const listeners = new Set();
let unsubscribe = null;

/* ==============================
   #Вспомогательные
   ============================== */
const emit = () => listeners.forEach((listener) => listener(state));

function requireUid() {
    if (!state.uid) throw new Error("Кредиты не запущены: пользователь не вошёл.");
    return state.uid;
}

const toMillis = (value) => (typeof value === "number" ? value : value?.toMillis?.() ?? Date.now());

/** Ошибка с кодом: по нему раздел показывает понятный текст. */
const fail = (code, message) => Object.assign(new Error(message), { code });

/* ==============================
   #Подписка
   ============================== */
export function startCredits(uid) {
    stopCredits();
    state.uid = uid;
    state.status = "loading";
    emit();

    unsubscribe = onSnapshot(dataCollection(uid, "credits"), (snapshot) => {
        state.list = snapshot.docs
            .map((item) => ({ id: item.id, ...item.data(), createdAtMs: toMillis(item.data().createdAt) }))
            .sort((a, b) => a.createdAtMs - b.createdAtMs);
        state.byId = new Map(state.list.map((credit) => [credit.id, credit]));
        state.status = "ready";
        state.error = null;
        emit();
    }, (error) => {
        console.error("[credits]", error);
        state.status = "error";
        state.error = error;
        emit();
    });
}

export function stopCredits() {
    unsubscribe?.();
    unsubscribe = null;
    Object.assign(state, { status: "idle", error: null, uid: null, list: [], byId: new Map() });
    emit();
}

export function getCreditsState() {
    return state;
}

/** Подписка на изменения. Возвращает функцию отписки. */
export function subscribeCredits(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Платежи одного кредита, от старых к новым: [{ id, kind, number, date, amountMinor, ... }]. Возвращает функцию отписки. */
export function subscribeCreditPayments(creditId, listener, onError) {
    const reference = query(dataSubcollection(requireUid(), "credits", creditId, "payments"), orderBy("createdAt", "asc"));
    return onSnapshot(reference, (snapshot) => listener(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))), onError);
}

/* ==============================
   #Запись: кредит
   ============================== */
/** stored — результат toStoredCredit(); currency — валюта аккаунта кредита. */
export async function createCredit(stored, currency) {
    const reference = dataDoc(requireUid(), "credits");
    await runTransaction(db, async (transaction) => {
        transaction.set(reference, {
            ...stored,
            currency,
            archived: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
    });
}

/**
 * Правка кредита. Условия (сумма, ставка, срок, тип, дата) меняются, только пока нет платежей;
 * иначе сохраняются название, комментарий, аккаунт и категория. Проверяется заново внутри транзакции.
 */
export function updateCredit(creditId, stored) {
    const uid = requireUid();
    const reference = dataDoc(uid, "credits", creditId);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw fail("not-found", "Кредит удалён.");
        const current = snapshot.data();

        let patch = stored;
        if (!canEditTerms(current)) patch = { name: stored.name, note: stored.note, accountId: stored.accountId, categoryId: stored.categoryId };

        if (patch.accountId !== current.accountId) {
            const account = await transaction.get(dataDoc(uid, "accounts", patch.accountId));
            if (!account.exists() || account.data().archived) throw fail("account-unavailable", "Аккаунт в архиве или удалён.");
            if (account.data().currency !== current.currency) throw fail("currency-mismatch", "Валюта аккаунта не совпадает с валютой кредита.");
        }
        transaction.set(reference, { ...current, ...patch, updatedAt: serverTimestamp() });
    });
}

export function setCreditArchived(creditId, archived) {
    const reference = dataDoc(requireUid(), "credits", creditId);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw fail("not-found", "Кредит удалён.");
        transaction.update(reference, { archived, updatedAt: serverTimestamp() });
    });
}

/* ==============================
   #Запись: платежи
   ============================== */
/**
 * Общая часть платежа по графику и досрочного погашения.
 * calc(credit) возвращает { next, payment } из модели; noteOf(credit, payment) — комментарий операции.
 * Всё в одной транзакции: сначала чтения, потом записи.
 */
function recordPayment(creditId, { date, accountId }, calc, noteOf) {
    const uid = requireUid();
    const creditRef = dataDoc(uid, "credits", creditId);
    const accountRef = dataDoc(uid, "accounts", accountId);

    return runTransaction(db, async (transaction) => {
        const creditSnapshot = await transaction.get(creditRef);
        if (!creditSnapshot.exists()) throw fail("not-found", "Кредит удалён.");
        const credit = creditSnapshot.data();
        if (credit.status !== "active") throw fail("credit-closed", "Кредит уже закрыт.");

        const accountSnapshot = await transaction.get(accountRef);
        if (!accountSnapshot.exists() || accountSnapshot.data().archived) throw fail("account-unavailable", "Аккаунт в архиве или удалён.");
        if (accountSnapshot.data().currency !== credit.currency) throw fail("currency-mismatch", "Валюта аккаунта не совпадает с валютой кредита.");

        const { next, payment } = calc(credit);
        const operationRef = dataDoc(uid, "transactions");
        const paymentRef = dataSubdoc(uid, "credits", creditId, "payments");

        transaction.set(operationRef, {
            type: "expense",
            amountMinor: payment.amountMinor,
            currency: credit.currency,
            date,
            accountId,
            categoryId: credit.categoryId,
            creditId,
            note: noteOf(credit, payment).slice(0, 200),
            tags: [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
        transaction.update(accountRef, { balanceMinor: increment(-payment.amountMinor), updatedAt: serverTimestamp() });
        transaction.set(paymentRef, {
            ...payment,
            date,
            accountId,
            transactionId: operationRef.id,
            before: snapshotState(credit),
            createdAt: serverTimestamp()
        });
        transaction.update(creditRef, { ...next, lastPaymentId: paymentRef.id, updatedAt: serverTimestamp() });
        return payment;
    });
}

/** Платёж по графику: создаёт операцию «расход», уменьшает остаток аккаунта и долга. details: { date, accountId }. */
export function payCredit(creditId, details) {
    return recordPayment(creditId, details, applyRegularPayment, (credit, payment) => `${credit.name}: платёж № ${payment.number}`);
}

/** Досрочное погашение: amountMinor — сумма, mode — «term» (короче срок) или «payment» (меньше платёж). details: { date, accountId }. */
export function repayEarly(creditId, details, amountMinor, mode) {
    return recordPayment(creditId, details, (credit) => applyEarlyPayment(credit, amountMinor, mode), (credit) => `${credit.name}: досрочное погашение`);
}

/**
 * Отмена ПОСЛЕДНЕГО платежа (платёж по графику или досрочный): кредит возвращается в состояние «до»,
 * операция и запись о платеже удаляются, остаток аккаунта восстанавливается. Одной транзакцией.
 */
export function undoLastPayment(creditId) {
    const uid = requireUid();
    const creditRef = dataDoc(uid, "credits", creditId);

    return runTransaction(db, async (transaction) => {
        const creditSnapshot = await transaction.get(creditRef);
        if (!creditSnapshot.exists()) throw fail("not-found", "Кредит удалён.");
        const credit = creditSnapshot.data();
        if (!credit.lastPaymentId) throw fail("nothing-to-undo", "Платежей для отмены нет.");

        const paymentRef = dataSubdoc(uid, "credits", creditId, "payments", credit.lastPaymentId);
        const paymentSnapshot = await transaction.get(paymentRef);
        if (!paymentSnapshot.exists()) throw fail("nothing-to-undo", "Запись о платеже не найдена.");
        const payment = paymentSnapshot.data();

        const operationRef = dataDoc(uid, "transactions", payment.transactionId);
        const operationSnapshot = await transaction.get(operationRef);
        const accountRef = dataDoc(uid, "accounts", payment.accountId);
        const accountSnapshot = await transaction.get(accountRef);

        const restored = Object.fromEntries(STATE_FIELDS.map((field) => [field, payment.before[field] ?? null]));
        transaction.update(creditRef, { ...restored, updatedAt: serverTimestamp() });
        transaction.delete(paymentRef);
        // Операцию могли уже убрать иначе (тогда остаток аккаунта уже вернулся): возвращаем деньги, только если она была.
        if (operationSnapshot.exists()) {
            transaction.delete(operationRef);
            if (accountSnapshot.exists()) transaction.update(accountRef, { balanceMinor: increment(operationSnapshot.data().amountMinor), updatedAt: serverTimestamp() });
        }
    });
}
