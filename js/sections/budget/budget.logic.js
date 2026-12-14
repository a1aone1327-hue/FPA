/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Бюджет»: правила интерфейса без DOM и Firebase.
 * Проверяются в dev-tools/test-budget.mjs.
 *
 * Экспортирует: periodKey, previousPeriodKey, buildResult, getLimitCategoryOptions,
 * getProgress, describeForecast, getWriteErrorMessage.
 */

/* ==============================
   #Импорты
   ============================== */
import { computeBudget, computeCarry } from "../../services/budgets.model.js";
import { formatMoney } from "../../utils/money.js";
import { shiftMonth } from "../../utils/dates.js";

/* ==============================
   #Периоды
   ============================== */
/** { year: 2026, month: 10 } → «2026-10» (так называется документ бюджета). */
export function periodKey({ year, month }) {
    return `${year}-${String(month).padStart(2, "0")}`;
}

export function previousPeriodKey(period) {
    return periodKey(shiftMonth(period, -1));
}

/* ==============================
   #Расчёт для экрана
   ============================== */
/**
 * Состояние бюджета месяца с учётом переноса. previous — { budget, txList } прошлого месяца
 * (нужен, только если в бюджете включён перенос остатка); иначе null.
 */
export function buildResult({ budget, txList, categoriesById, previous = null }) {
    let carryByCategory = new Map();
    if (budget.rollover && previous) {
        carryByCategory = computeCarry(computeBudget({ budget: previous.budget, txList: previous.txList, categoriesById }));
    }
    return computeBudget({ budget, txList, categoriesById, carryByCategory });
}

/* ==============================
   #Варианты выбора в форме
   ============================== */
/**
 * Категории расходов для лимита: [{ id, label }] — основные и их подкатегории, без тех, на которые
 * лимит уже есть. keep — категория редактируемого лимита (остаётся в списке, даже если в архиве).
 */
export function getLimitCategoryOptions(tree, usedIds, keep = null) {
    const used = new Set(usedIds);
    const options = [];
    for (const parent of tree) {
        if (!used.has(parent.id)) options.push({ id: parent.id, label: `${parent.icon} ${parent.name}` });
        for (const child of parent.children) {
            if (!used.has(child.id)) options.push({ id: child.id, label: `\u00a0\u00a0\u00a0${child.icon} ${child.name}` });
        }
    }
    if (keep && !options.some((option) => option.id === keep.id)) {
        options.unshift({ id: keep.id, label: `${keep.icon} ${keep.name}${keep.archived ? " (в архиве)" : keep.hidden ? " (скрыта)" : ""}` });
    }
    return options;
}

/* ==============================
   #Показ
   ============================== */
/** Ширина полосы в процентах (от 0 до 100) и признак превышения. */
export function getProgress(spent, limit) {
    if (limit <= 0) return { percent: spent > 0 ? 100 : 0, over: spent > 0 };
    return { percent: Math.min(100, Math.round((spent / limit) * 100)), over: spent > limit };
}

/** Фраза про прогноз: { text, tone } или null, если прогноза нет. tone: "ok" | "over". */
export function describeForecast(projected, plannedTotal, currency) {
    if (projected == null || plannedTotal == null) return null;
    const diff = projected - plannedTotal;
    if (diff <= 0) {
        return { tone: "ok", text: `При текущем темпе к концу месяца потратите около ${formatMoney(projected, currency)} — в рамках бюджета.` };
    }
    return { tone: "over", text: `При текущем темпе к концу месяца потратите около ${formatMoney(projected, currency)} — это на ${formatMoney(diff, currency)} больше бюджета.` };
}

/* ==============================
   #Ошибки
   ============================== */
export function getWriteErrorMessage(error) {
    switch (error?.code) {
        case "permission-denied":
            return "Нет прав на это действие. Если вы владелец, опубликуйте правила Firestore (файл firestore.rules).";
        case "unavailable":
            return "Нет соединения с базой данных. Проверьте интернет и повторите.";
        case "limit-exists":
            return "На эту категорию лимит уже есть. Обновите страницу.";
        case "limit-count":
            return "Лимитов слишком много: не больше 100 на месяц.";
        case "not-found":
            return "Лимит уже удалён. Обновите страницу.";
        default:
            return "Не удалось сохранить. Попробуйте ещё раз.";
    }
}
