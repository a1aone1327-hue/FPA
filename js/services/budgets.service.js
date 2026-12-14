/* ==============================
   #Описание
   ============================== */
/*
 * Бюджеты в Firestore: users/{uid}/budgets/{ГГГГ-ММ}, по документу на месяц.
 * Лимиты хранятся списком внутри документа и меняются в транзакции (прочитать, изменить,
 * записать): так две правки подряд не затирают друг друга.
 *
 * Экспортирует: subscribeBudget, getBudget, saveSettings, addLimit, updateLimit, removeLimit,
 * copyBudget, resetBudget.
 * Зависит от: core/firebase.js, core/sdk/firestore.js, budgets.model.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { db } from "../core/firebase.js";
import { dataDoc } from "../core/data-paths.js";
import { deleteDoc, getDoc, onSnapshot, runTransaction, serverTimestamp } from "../core/sdk/firestore.js";
import { MAX_LIMITS, copyBudgetData, createEmptyBudget, normalizeBudget } from "./budgets.model.js";

/* ==============================
   #Вспомогательные
   ============================== */
function budgetRef(uid, period) {
    return dataDoc(uid, "budgets", period);
}

/** Меняет документ бюджета месяца в транзакции. change получает нормализованный бюджет и возвращает новый. */
function changeBudget(uid, period, change) {
    const reference = budgetRef(uid, period);
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        const current = normalizeBudget(snapshot.exists() ? snapshot.data() : null, period);
        const next = change(current);
        const stored = {
            period,
            totalLimitMinor: next.totalLimitMinor,
            reserveMinor: next.reserveMinor,
            plannedIncomeMinor: next.plannedIncomeMinor,
            rollover: next.rollover,
            warnPercent: next.warnPercent,
            limits: next.limits,
            createdAt: snapshot.exists() ? snapshot.data().createdAt : serverTimestamp(),
            updatedAt: serverTimestamp()
        };
        transaction.set(reference, stored);
    });
}

/** Лимит для хранения: только нужные поля. */
function toStoredLimit(limit) {
    return limit.kind === "percent"
        ? { categoryId: limit.categoryId, kind: "percent", percent: limit.percent }
        : { categoryId: limit.categoryId, kind: "fixed", amountMinor: limit.amountMinor };
}

/* ==============================
   #Чтение
   ============================== */
/** Следит за бюджетом месяца. onChange(бюджет, существует ли документ). Возвращает функцию отписки. */
export function subscribeBudget(uid, period, onChange, onError) {
    return onSnapshot(budgetRef(uid, period), (snapshot) => {
        onChange(normalizeBudget(snapshot.exists() ? snapshot.data() : null, period), snapshot.exists());
    }, onError);
}

/** Бюджет месяца один раз (нужно для копирования). Если документа нет — пустой бюджет. */
export async function getBudget(uid, period) {
    const snapshot = await getDoc(budgetRef(uid, period));
    return normalizeBudget(snapshot.exists() ? snapshot.data() : null, period);
}

/* ==============================
   #Запись
   ============================== */
/** settings: { totalLimitMinor, reserveMinor, plannedIncomeMinor, rollover, warnPercent }. */
export function saveSettings(uid, period, settings) {
    return changeBudget(uid, period, (budget) => ({ ...budget, ...settings }));
}

export function addLimit(uid, period, limit) {
    return changeBudget(uid, period, (budget) => {
        if (budget.limits.length >= MAX_LIMITS) throw Object.assign(new Error("Слишком много лимитов."), { code: "limit-count" });
        if (budget.limits.some((entry) => entry.categoryId === limit.categoryId)) throw Object.assign(new Error("Лимит уже есть."), { code: "limit-exists" });
        return { ...budget, limits: [...budget.limits, toStoredLimit(limit)] };
    });
}

/** Заменяет лимит категории previousCategoryId (категорию в лимите можно сменить). */
export function updateLimit(uid, period, previousCategoryId, limit) {
    return changeBudget(uid, period, (budget) => {
        if (!budget.limits.some((entry) => entry.categoryId === previousCategoryId)) {
            throw Object.assign(new Error("Лимит уже удалён."), { code: "not-found" });
        }
        if (limit.categoryId !== previousCategoryId && budget.limits.some((entry) => entry.categoryId === limit.categoryId)) {
            throw Object.assign(new Error("Лимит уже есть."), { code: "limit-exists" });
        }
        return { ...budget, limits: budget.limits.map((entry) => (entry.categoryId === previousCategoryId ? toStoredLimit(limit) : entry)) };
    });
}

export function removeLimit(uid, period, categoryId) {
    return changeBudget(uid, period, (budget) => ({ ...budget, limits: budget.limits.filter((entry) => entry.categoryId !== categoryId) }));
}

/** Копирует настройки и лимиты бюджета месяца from в месяц to (то, что там было, заменяется). */
export async function copyBudget(uid, from, to) {
    const source = await getBudget(uid, from);
    const data = copyBudgetData(source);
    return changeBudget(uid, to, (budget) => ({ ...createEmptyBudget(to), ...data, limits: data.limits.map(toStoredLimit) }));
}

/** Сбрасывает бюджет месяца: документ удаляется. */
export function resetBudget(uid, period) {
    return deleteDoc(budgetRef(uid, period));
}
