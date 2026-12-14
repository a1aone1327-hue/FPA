/* ==============================
   #Описание
   ============================== */
/*
 * Операции в Firestore (users/{uid}/transactions).
 * Каждая запись операции меняет остатки аккаунтов, поэтому запись и изменение
 * остатков делаются ОДНИМ действием (пакет или транзакция Firestore): либо всё, либо ничего.
 *
 * Операции по долгам между людьми (debt_in / debt_out) здесь тоже не правятся и не удаляются: их ведёт
 * services/debts.service.js.
 * Платежи по кредитам (операции с creditId) здесь тоже не правятся и не удаляются: их ведёт
 * services/credits.service.js (отмена последнего платежа возвращает кредит в прежнее состояние).
 * Взносы в цели и снятия с целей (goal_in / goal_out) здесь не правятся и не удаляются: их ведёт
 * services/goals.service.js, потому что вместе с ними меняется накопленное на цели.
 *
 * Экспортирует: subscribeTransactions, createTransaction, updateTransaction, deleteTransaction.
 * Зависит от: core/firebase.js, core/sdk/firestore.js, transactions.model.js.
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
    orderBy,
    query,
    runTransaction,
    serverTimestamp,
    where,
    writeBatch
} from "../core/sdk/firestore.js";
import { computeBalanceDeltas, isDebtType, isGoalType } from "./transactions.model.js";

/* ==============================
   #Вспомогательные
   ============================== */
function transactionsRef(uid) {
    return dataCollection(uid, "transactions");
}

function accountRef(uid, accountId) {
    return dataDoc(uid, "accounts", accountId);
}

/** Время создания в миллисекундах (для сортировки внутри дня); у только что созданной записи метки ещё нет. */
function toMillis(value) {
    if (typeof value === "number") return value;
    return value?.toMillis?.() ?? Date.now();
}

/* ==============================
   #Чтение
   ============================== */
/**
 * Следит за операциями за период (даты «ГГГГ-ММ-ДД» включительно).
 * onChange получает список операций; onError — ошибку. Возвращает функцию отписки.
 */
export function subscribeTransactions(uid, { from, to }, onChange, onError) {
    const periodQuery = query(
        transactionsRef(uid),
        where("date", ">=", from),
        where("date", "<=", to),
        orderBy("date", "desc")
    );
    return onSnapshot(periodQuery, (snapshot) => {
        onChange(snapshot.docs.map((item) => {
            const data = item.data();
            return { id: item.id, ...data, createdAtMs: toMillis(data.createdAt) };
        }));
    }, onError);
}

/* ==============================
   #Запись
   ============================== */
/** stored — результат toStoredTransaction(). Создаёт операцию и сразу меняет остатки. */
export async function createTransaction(uid, stored) {
    const batch = writeBatch(db);
    batch.set(doc(transactionsRef(uid)), { ...stored, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    for (const [accountId, delta] of computeBalanceDeltas(null, stored)) {
        batch.update(accountRef(uid, accountId), { balanceMinor: increment(delta), updatedAt: serverTimestamp() });
    }
    await batch.commit();
}

/** Заменяет операцию и пересчитывает остатки (отменяет старое влияние и применяет новое). */
export function updateTransaction(uid, id, stored) {
    const reference = doc(transactionsRef(uid), id);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw Object.assign(new Error("Операция уже удалена."), { code: "not-found" });
        const old = snapshot.data();
        if (isGoalType(old.type)) throw Object.assign(new Error("Операцию цели меняют в разделе «Цели»."), { code: "goal-operation" });
        if (old.creditId) throw Object.assign(new Error("Платёж по кредиту меняют в разделе «Кредиты и долги»."), { code: "credit-operation" });
        if (isDebtType(old.type)) throw Object.assign(new Error("Операцию по долгу меняют в разделе «Кредиты и долги»."), { code: "debt-operation" });

        for (const [accountId, delta] of computeBalanceDeltas(old, stored)) {
            transaction.update(accountRef(uid, accountId), { balanceMinor: increment(delta), updatedAt: serverTimestamp() });
        }
        // Запись заменяется целиком: при смене вида ненужные поля (например, категория у перевода) исчезают.
        // Связь с автоплатежом сохраняем (пока это расход или доход): по ней в списке виден значок «автоплатёж».
        const keepAuto = old.autopayId && (stored.type === "expense" || stored.type === "income") ? { autopayId: old.autopayId } : {};
        transaction.set(reference, { ...stored, ...keepAuto, createdAt: old.createdAt, updatedAt: serverTimestamp() });
    });
}

/** Удаляет операцию и возвращает деньги на аккаунты. */
export function deleteTransaction(uid, id) {
    const reference = doc(transactionsRef(uid), id);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) return;
        if (isGoalType(snapshot.data().type)) throw Object.assign(new Error("Операцию цели удаляют в разделе «Цели»."), { code: "goal-operation" });
        if (snapshot.data().creditId) throw Object.assign(new Error("Платёж по кредиту отменяют в разделе «Кредиты и долги»."), { code: "credit-operation" });
        if (isDebtType(snapshot.data().type)) throw Object.assign(new Error("Операцию по долгу отменяют в разделе «Кредиты и долги»."), { code: "debt-operation" });
        for (const [accountId, delta] of computeBalanceDeltas(snapshot.data(), null)) {
            transaction.update(accountRef(uid, accountId), { balanceMinor: increment(delta), updatedAt: serverTimestamp() });
        }
        transaction.delete(reference);
    });
}
