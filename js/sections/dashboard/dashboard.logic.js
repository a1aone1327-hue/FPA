/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Главная»: расчёты без DOM и Firebase. «Главная» своих данных не хранит: всё, что здесь считается,
 * берётся из операций, бюджета, целей, автоплатежей, кредитов и аккаунтов.
 * Проверяются в dev-tools/test-dashboard.mjs.
 *
 * Экспортирует: PERIODS, getTxRange, periodKey, buildSeries, formatCompact, totalBalance, pickMainGoal, upcomingItems,
 * nextExpense, buildBudgetResult, budgetOverruns, budgetStreak, planFact, getInsightForNewUser.
 */

/* ==============================
   #Импорты
   ============================== */
import { addDays, daysBetween, monthRange, shiftMonth } from "../../utils/dates.js";

// formatCompact живёт в utils/money.js (им пользуются и общие графики); здесь реэкспорт для удобства.
export { formatCompact } from "../../utils/money.js";
import { getActiveAccounts, getTotalBalance } from "../../services/accounts.model.js";
import { budgetPeriodKey, computeBudgetWithCarry, isBudgetEmpty, projectMonthEnd } from "../../services/budgets.model.js";
import { buildSchedule, nextPaymentDate } from "../../services/credits.model.js";
import { getProgress, requiredPerMonth } from "../../services/goals.model.js";
import { upcomingPayments } from "../../services/autopays.model.js";

/* ==============================
   #Константы
   ============================== */
export const PERIODS = Object.freeze([
    { id: "month", title: "Месяц" },
    { id: "half", title: "6 месяцев" },
    { id: "year", title: "Год" }
]);

const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const pad = (number) => String(number).padStart(2, "0");

/* ==============================
   #Период данных
   ============================== */
/** «ГГГГ-ММ» месяца для бюджета. */
export const periodKey = budgetPeriodKey;

/** Месяц из сегодняшней даты. */
const monthOf = (today) => ({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) });

/**
 * Какие операции нужны «Главной»: двенадцать месяцев до текущего включительно (график «Год»,
 * прошлый месяц для переноса бюджета и текущий месяц для остального). Один запрос на всё.
 */
export function getTxRange(today) {
    const current = monthOf(today);
    const start = shiftMonth(current, -11);
    return { from: monthRange(start.year, start.month).from, to: monthRange(current.year, current.month).to };
}

/* ==============================
   #График «Доходы / Расходы»
   ============================== */
const isIncome = (tx) => tx.type === "income";
const isExpense = (tx) => tx.type === "expense";

/**
 * Ряды для графика: { buckets: [{ key, label, income, expense }], totalIncome, totalExpense, max }.
 * «month» — по дням текущего месяца, «half» — последние 6 месяцев, «year» — последние 12.
 * Считаются только доходы и расходы (переводы, взносы в цели и операции по долгам не входят).
 */
export function buildSeries(txList, today, period) {
    const current = monthOf(today);
    let buckets;
    let keyOf;

    if (period === "month") {
        const days = new Date(current.year, current.month, 0).getDate();
        buckets = Array.from({ length: days }, (_, index) => ({ key: `${periodKey(current)}-${pad(index + 1)}`, label: String(index + 1), income: 0, expense: 0 }));
        keyOf = (tx) => tx.date;
    } else {
        const count = period === "year" ? 12 : 6;
        buckets = Array.from({ length: count }, (_, index) => {
            const shifted = shiftMonth(current, index - (count - 1));
            return { key: periodKey(shifted), label: MONTHS_SHORT[shifted.month - 1], income: 0, expense: 0 };
        });
        keyOf = (tx) => tx.date.slice(0, 7);
    }

    const byKey = new Map(buckets.map((bucket) => [bucket.key, bucket]));
    for (const tx of txList) {
        const bucket = byKey.get(keyOf(tx));
        if (!bucket) continue;
        if (isIncome(tx)) bucket.income += tx.amountMinor;
        else if (isExpense(tx)) bucket.expense += tx.amountMinor;
    }
    return {
        buckets,
        totalIncome: buckets.reduce((sum, bucket) => sum + bucket.income, 0),
        totalExpense: buckets.reduce((sum, bucket) => sum + bucket.expense, 0),
        max: Math.max(0, ...buckets.map((bucket) => Math.max(bucket.income, bucket.expense)))
    };
}

/* ==============================
   #Остатки, цель, платежи
   ============================== */
/** Общий баланс: сумма остатков действующих аккаунтов в валюте профиля (считает accounts.model) и число таких аккаунтов. */
export function totalBalance(accounts, currency) {
    const usable = getActiveAccounts(accounts).filter((account) => account.currency === currency);
    return { balanceMinor: getTotalBalance(accounts, currency), count: usable.length };
}

/**
 * Главная цель: среди действующих недостигнутых целей — с ближайшим сроком (просроченная идёт первой);
 * если сроков ни у кого нет — с наибольшим прогрессом. { goal, progress, perMonthMinor } или null.
 */
export function pickMainGoal(goals, today) {
    const open = goals.filter((goal) => !goal.archived && goal.status !== "achieved");
    if (!open.length) return null;
    const withDeadline = open.filter((goal) => goal.deadline).sort((a, b) => a.deadline.localeCompare(b.deadline));
    const goal = withDeadline[0] ?? [...open].sort((a, b) => getProgress(b).ratio - getProgress(a).ratio)[0];
    return { goal, progress: getProgress(goal), perMonthMinor: requiredPerMonth(goal, today) };
}

/**
 * Ближайшие платежи и поступления: автоплатежи (расход и доход) и платежи по действующим кредитам.
 * [{ date, title, amountMinor, type: "expense" | "income", source: "autopay" | "credit", overdue }], по дате.
 * days — горизонт; платёж по кредиту с прошедшей датой (просрочка) идёт первым и помечен overdue.
 */
export function upcomingItems({ autopays, credits, today, days = 14, limit = 10 }) {
    const to = addDays(today, days);
    const items = upcomingPayments(autopays, today, { days, limit: 100 }).map(({ date, rule }) => ({
        date, title: rule.name, amountMinor: rule.amountMinor, type: rule.type, source: "autopay", overdue: false
    }));
    for (const credit of credits) {
        if (credit.status !== "active" || credit.archived) continue;
        const date = nextPaymentDate(credit);
        if (!date || date > to) continue;
        items.push({ date, title: credit.name, amountMinor: buildSchedule(credit)[0].paymentMinor, type: "expense", source: "credit", overdue: date < today });
    }
    return items.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, "ru")).slice(0, limit);
}

/** Ближайший исходящий платёж (расход по автоплатежу или платёж по кредиту) в горизонте days или null. */
export function nextExpense(params) {
    return upcomingItems({ ...params, days: params.days ?? 90, limit: 200 }).find((item) => item.type === "expense") ?? null;
}

/* ==============================
   #Бюджет
   ============================== */
/** Результат бюджета месяца как в разделе «Бюджет» (с переносом остатка). См. computeBudgetWithCarry в budgets.model.js. */
export const buildBudgetResult = computeBudgetWithCarry;

/**
 * Превышения: строки бюджета со статусом «превышен» (самые большие превышения первыми) и общий лимит.
 * { rows: [{ category, over }], total: { over } | null } — over — на сколько потрачено больше лимита.
 */
export function budgetOverruns(result, limit = 3) {
    const rows = result.rows
        .filter((row) => row.status === "over")
        .map((row) => ({ category: row.category, over: row.spent - row.limitMinor }))
        .sort((a, b) => b.over - a.over)
        .slice(0, limit);
    const total = result.totalStatus === "over" ? { over: result.expenseTotal - result.plannedTotal } : null;
    return { rows, total };
}

/**
 * Серия дней без нарушения бюджета в текущем месяце. Нарушение — день, в который потрачено в категории с уже
 * превышенным лимитом (или вообще что-то потрачено, когда превышен общий лимит месяца). Серия — сколько дней
 * прошло с последнего нарушения; если нарушений не было — сколько дней прошло с начала месяца (включая сегодня).
 * Без настроенных лимитов серии нет (null).
 * { days, violatedOn: «ГГГГ-ММ-ДД» | null }.
 */
export function budgetStreak({ budget, txList, categoriesById, previous = null, today }) {
    if (!budget.limits.length && budget.totalLimitMinor == null) return null;
    const dayOfMonth = Number(today.slice(8, 10));
    const monthPrefix = today.slice(0, 7);
    const monthTx = txList.filter((tx) => tx.date.startsWith(monthPrefix) && tx.date <= today);
    let lastViolation = null;

    for (let day = 1; day <= dayOfMonth; day += 1) {
        const date = `${monthPrefix}-${pad(day)}`;
        const dayExpenses = monthTx.filter((tx) => isExpense(tx) && tx.date === date);
        if (!dayExpenses.length) continue;
        const result = buildBudgetResult({ budget, txList: monthTx.filter((tx) => tx.date <= date), categoriesById, previous });
        const overIds = new Set(result.rows.filter((row) => row.status === "over").map((row) => row.limit.categoryId));
        const totalOver = result.totalStatus === "over";
        const violated = totalOver || dayExpenses.some((tx) => overIds.has(tx.categoryId) || overIds.has(categoriesById.get(tx.categoryId)?.parentId));
        if (violated) lastViolation = date;
    }
    return { days: lastViolation ? daysBetween(lastViolation, today) : dayOfMonth, violatedOn: lastViolation };
}

/**
 * План/факт месяца: { spent, planned, forecast, ratio, state }. planned — общий лимит (или сумма лимитов), может быть null;
 * forecast — прогноз расходов на конец месяца при текущем темпе (null в первые два дня месяца);
 * ratio — доля потрачено/запланировано (может быть больше 1); state: «none» (плана нет), «ok», «warn» (потрачено от
 * порога предупреждения), «over» (потрачено больше плана), «forecast-over» (потрачено в рамках, но по прогнозу выйдем за план).
 */
export function planFact({ result, budget, today }) {
    const month = monthOf(today);
    const spent = result.expenseTotal;
    const planned = result.plannedTotal;
    const forecast = projectMonthEnd(spent, today, month.year, month.month);
    if (planned == null || planned <= 0) return { spent, planned: null, forecast, ratio: null, state: "none" };

    const ratio = spent / planned;
    let state = result.totalStatus ?? "ok";
    if (state === "ok" && forecast != null && forecast > planned) state = "forecast-over";
    return { spent, planned, forecast, ratio, state, warnPercent: budget.warnPercent };
}

/* ==============================
   #Подсказка новичку
   ============================== */
/**
 * Что посоветовать, когда данных ещё мало: «account» (нет ни одного аккаунта), «transaction» (аккаунт есть, операций нет),
 * «budget» (операции есть, бюджета нет) или null, когда всё начато.
 */
export function getInsightForNewUser({ accounts, txList, budget }) {
    if (!accounts.some((account) => !account.archived)) return "account";
    if (!txList.length) return "transaction";
    if (isBudgetEmpty(budget)) return "budget";
    return null;
}
