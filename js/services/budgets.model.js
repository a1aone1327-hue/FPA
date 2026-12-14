/* ==============================
   #Описание
   ============================== */
/*
 * Бюджет: правила и расчёты без DOM и Firebase. Нужны разделу «Бюджет» и всем,
 * кто показывает состояние бюджета (главная, уведомления, аналитика).
 *
 * Бюджет хранится по месяцам: users/{uid}/budgets/{ГГГГ-ММ}:
 *   limits              — лимиты по категориям расходов: [{ categoryId, kind, amountMinor | percent }]
 *                         kind: "fixed" (сумма) или "percent" (процент от дохода)
 *   totalLimitMinor     — общий лимит расходов на месяц (или null)
 *   reserveMinor        — резерв на непредвиденное (или null), входит в общий лимит
 *   plannedIncomeMinor  — ожидаемый доход (или null): от него считаются процентные лимиты;
 *                         если не задан, берётся фактический доход месяца
 *   rollover            — переносить ли неизрасходованный остаток прошлого месяца
 *   warnPercent         — порог «близко к лимиту», проценты от лимита
 *
 * Лимит основной категории считает и расходы её подкатегорий. Лимит подкатегории — только её собственные.
 * Перенос остатка — на один месяц назад: берётся то, что не потрачено из основного лимита прошлого месяца.
 *
 * Экспортирует: DEFAULT_WARN_PERCENT, MAX_LIMITS, STATUS_LABELS, createEmptyBudget, normalizeBudget,
 * resolveLimit, statusOf, computeBudget, computeCarry, projectMonthEnd,
 * validateLimit, validateSettings, copyBudgetData.
 */

/* ==============================
   #Импорты
   ============================== */
import { MAX_MINOR } from "../utils/money.js";

/* ==============================
   #Константы
   ============================== */
export const DEFAULT_WARN_PERCENT = 80;
export const MAX_LIMITS = 100;

export const STATUS_LABELS = Object.freeze({
    ok: "В норме",
    warn: "Близко к лимиту",
    over: "Превышен"
});

const STATUS_RANK = { over: 0, warn: 1, ok: 2 };

/* ==============================
   #Заготовки
   ============================== */
export function createEmptyBudget(period) {
    return {
        period,
        totalLimitMinor: null,
        reserveMinor: null,
        plannedIncomeMinor: null,
        rollover: false,
        warnPercent: DEFAULT_WARN_PERCENT,
        limits: []
    };
}

/** Данные из базы → бюджет с заполненными пустыми полями (документа может ещё не быть). */
export function normalizeBudget(raw, period) {
    const base = createEmptyBudget(period);
    if (!raw) return base;
    return {
        ...base,
        totalLimitMinor: Number.isInteger(raw.totalLimitMinor) ? raw.totalLimitMinor : null,
        reserveMinor: Number.isInteger(raw.reserveMinor) ? raw.reserveMinor : null,
        plannedIncomeMinor: Number.isInteger(raw.plannedIncomeMinor) ? raw.plannedIncomeMinor : null,
        rollover: Boolean(raw.rollover),
        warnPercent: Number.isInteger(raw.warnPercent) ? raw.warnPercent : DEFAULT_WARN_PERCENT,
        limits: Array.isArray(raw.limits) ? raw.limits.map((limit) => ({ ...limit })) : []
    };
}

/** Есть ли в бюджете хоть что-то настроенное. */
export function isBudgetEmpty(budget) {
    return !budget.limits.length && budget.totalLimitMinor == null && budget.reserveMinor == null && budget.plannedIncomeMinor == null;
}

/* ==============================
   #Лимиты и статусы
   ============================== */
/** Сумма лимита в минимальных единицах. incomeBasis — доход, от которого считаются проценты. */
export function resolveLimit(limit, incomeBasis) {
    if (limit.kind === "percent") return Math.round((incomeBasis * limit.percent) / 100);
    return limit.amountMinor;
}

/** "ok" | "warn" | "over": превышен — когда потрачено больше лимита; близко — от порога warnPercent. */
export function statusOf(spent, limit, warnPercent = DEFAULT_WARN_PERCENT) {
    if (limit <= 0) return spent > 0 ? "over" : "ok";
    if (spent > limit) return "over";
    if (spent * 100 >= limit * warnPercent) return "warn";
    return "ok";
}

/* ==============================
   #Расчёт месяца
   ============================== */
/** Map «id категории → расходы». Расход засчитывается своей категории и её основной (если подкатегория). */
function sumExpensesByCategory(expenses, categoriesById) {
    const sums = new Map();
    const add = (id, amount) => sums.set(id, (sums.get(id) ?? 0) + amount);
    for (const tx of expenses) {
        add(tx.categoryId, tx.amountMinor);
        const parentId = categoriesById.get(tx.categoryId)?.parentId;
        if (parentId) add(parentId, tx.amountMinor);
    }
    return sums;
}

/**
 * Состояние бюджета за месяц.
 *   budget — нормализованный бюджет; txList — операции месяца; categoriesById — Map;
 *   carryByCategory — Map «id категории → перенос из прошлого месяца».
 * Возвращает: income, expenseTotal, incomeBasis, rows (по лимитам, самые тревожные первыми),
 * plannedTotal, remainingTotal, totalStatus, reserve, unallocated, uncovered, uncoveredTotal.
 */
export function computeBudget({ budget, txList, categoriesById, carryByCategory = new Map() }) {
    const expenses = txList.filter((tx) => tx.type === "expense");
    const income = txList.filter((tx) => tx.type === "income").reduce((sum, tx) => sum + tx.amountMinor, 0);
    const expenseTotal = expenses.reduce((sum, tx) => sum + tx.amountMinor, 0);
    const incomeBasis = budget.plannedIncomeMinor ?? income;
    const spentBy = sumExpensesByCategory(expenses, categoriesById);
    const limitedIds = new Set(budget.limits.map((limit) => limit.categoryId));

    const rows = budget.limits.map((limit) => {
        const base = resolveLimit(limit, incomeBasis);
        const carry = carryByCategory.get(limit.categoryId) ?? 0;
        const limitMinor = base + carry;
        const spent = spentBy.get(limit.categoryId) ?? 0;
        return {
            limit,
            category: categoriesById.get(limit.categoryId) ?? null,
            base,
            carry,
            limitMinor,
            spent,
            remaining: limitMinor - spent,
            ratio: limitMinor > 0 ? spent / limitMinor : (spent > 0 ? Infinity : 0),
            status: statusOf(spent, limitMinor, budget.warnPercent)
        };
    }).sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.ratio - a.ratio);

    // Сумма лимитов без двойного счёта: лимит подкатегории не добавляем, если лимит есть и у основной.
    const sumLimits = rows
        .filter((row) => !(row.category?.parentId && limitedIds.has(row.category.parentId)))
        .reduce((sum, row) => sum + row.limitMinor, 0);

    const plannedTotal = budget.totalLimitMinor ?? (rows.length ? sumLimits : null);
    const reserve = budget.reserveMinor ?? 0;

    // Расходы, на которые лимита нет ни у их категории, ни у основной: сгруппированы по основной категории.
    const uncoveredMap = new Map();
    for (const tx of expenses) {
        const category = categoriesById.get(tx.categoryId) ?? null;
        if (limitedIds.has(tx.categoryId) || (category?.parentId && limitedIds.has(category.parentId))) continue;
        const parent = category?.parentId ? categoriesById.get(category.parentId) ?? category : category;
        const key = parent?.id ?? "none";
        const entry = uncoveredMap.get(key) ?? { id: key, category: parent, amount: 0 };
        entry.amount += tx.amountMinor;
        uncoveredMap.set(key, entry);
    }
    const uncovered = [...uncoveredMap.values()].sort((a, b) => b.amount - a.amount);

    return {
        income,
        expenseTotal,
        incomeBasis,
        rows,
        sumLimits,
        plannedTotal,
        remainingTotal: plannedTotal == null ? null : plannedTotal - expenseTotal,
        totalStatus: plannedTotal == null ? null : statusOf(expenseTotal, plannedTotal, budget.warnPercent),
        reserve,
        unallocated: budget.totalLimitMinor == null ? null : budget.totalLimitMinor - reserve - sumLimits,
        uncovered,
        uncoveredTotal: uncovered.reduce((sum, entry) => sum + entry.amount, 0)
    };
}

/** Перенос в следующий месяц: сколько осталось неизрасходованным от основного лимита (без прошлого переноса). */
export function computeCarry(previousResult) {
    const carry = new Map();
    for (const row of previousResult.rows) {
        const rest = row.base - row.spent;
        if (rest > 0) carry.set(row.limit.categoryId, rest);
    }
    return carry;
}

/**
 * Прогноз расходов на конец месяца при текущем темпе. Только для текущего месяца и не раньше
 * третьего числа (раньше темп ничего не говорит). Иначе null.
 */
export function projectMonthEnd(spent, today, year, month) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today));
    if (!match || Number(match[1]) !== year || Number(match[2]) !== month) return null;
    const day = Number(match[3]);
    if (day < 3) return null;
    const daysInMonth = new Date(year, month, 0).getDate();
    return Math.round((spent / day) * daysInMonth);
}

/* ==============================
   #Проверка
   ============================== */
/**
 * draft: { categoryId, kind, amountMinor | percent }. limits — текущие лимиты бюджета,
 * categoriesById — Map, editingCategoryId — категория редактируемого лимита.
 */
export function validateLimit(draft, { limits, categoriesById, editingCategoryId = null }) {
    const errors = {};
    const category = categoriesById.get(draft.categoryId);

    if (!category) errors.categoryId = "Выберите категорию.";
    else if (category.type !== "expense") errors.categoryId = "Лимиты ставятся только на расходы.";
    else if (draft.categoryId !== editingCategoryId && limits.some((limit) => limit.categoryId === draft.categoryId)) {
        errors.categoryId = "На эту категорию лимит уже есть.";
    } else if (draft.categoryId !== editingCategoryId && limits.length >= MAX_LIMITS) {
        errors.categoryId = `Лимитов может быть не больше ${MAX_LIMITS}.`;
    }

    if (draft.kind === "fixed") {
        if (!Number.isInteger(draft.amountMinor) || draft.amountMinor <= 0 || draft.amountMinor > MAX_MINOR) errors.amount = "Введите сумму больше нуля.";
    } else if (draft.kind === "percent") {
        const percent = draft.percent;
        // До двух знаков после запятой: 12,5 и 12,25 можно, 12,255 нельзя.
        const validPercent = Number.isFinite(percent) && percent > 0 && percent <= 100 && Math.abs(percent * 100 - Math.round(percent * 100)) < 1e-9;
        if (!validPercent) {
            errors.amount = "Процент — от 0,01 до 100.";
        }
    } else {
        errors.kind = "Выберите вид лимита.";
    }
    return errors;
}

/** Настройки: все суммы — целые не меньше нуля или null; резерв не больше общего лимита; порог от 1 до 99. */
export function validateSettings(draft) {
    const errors = {};
    const money = (value) => value == null || (Number.isInteger(value) && value >= 0 && value <= MAX_MINOR);
    if (!money(draft.totalLimitMinor)) errors.totalLimit = "Сумма записана неверно.";
    if (!money(draft.reserveMinor)) errors.reserve = "Сумма записана неверно.";
    if (!money(draft.plannedIncomeMinor)) errors.plannedIncome = "Сумма записана неверно.";
    if (!errors.reserve && draft.reserveMinor != null && draft.reserveMinor > 0) {
        if (draft.totalLimitMinor == null) errors.reserve = "Резерв входит в общий лимит: сначала задайте общий лимит.";
        else if (draft.reserveMinor > draft.totalLimitMinor) errors.reserve = "Резерв не может быть больше общего лимита.";
    }
    if (!Number.isInteger(draft.warnPercent) || draft.warnPercent < 1 || draft.warnPercent > 99) errors.warnPercent = "Порог — целое число от 1 до 99.";
    return errors;
}

/** Что берётся из прошлого месяца при копировании: всё, кроме метаданных. */
export function copyBudgetData(previous) {
    return {
        totalLimitMinor: previous.totalLimitMinor,
        reserveMinor: previous.reserveMinor,
        plannedIncomeMinor: previous.plannedIncomeMinor,
        rollover: previous.rollover,
        warnPercent: previous.warnPercent,
        limits: previous.limits.map((limit) => ({ ...limit }))
    };
}

/* ==============================
   #Общие помощники для разделов
   ============================== */
/** Ключ месяца бюджета «ГГГГ-ММ» из { year, month }. */
export function budgetPeriodKey({ year, month }) {
    return `${year}-${String(month).padStart(2, "0")}`;
}

/**
 * Результат бюджета месяца так же, как в разделе «Бюджет»: с переносом остатка прошлого месяца, если он включён.
 * previous — { budget, txList } прошлого месяца или null. Им пользуются «Бюджет», «Главная» и «Аналитика»,
 * чтобы цифры везде совпадали.
 */
export function computeBudgetWithCarry({ budget, txList, categoriesById, previous = null }) {
    let carryByCategory = new Map();
    if (budget.rollover && previous) carryByCategory = computeCarry(computeBudget({ budget: previous.budget, txList: previous.txList, categoriesById }));
    return computeBudget({ budget, txList, categoriesById, carryByCategory });
}
