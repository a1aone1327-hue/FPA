/* ==============================
   #Описание
   ============================== */
/*
 * Проверка расчётов раздела «Главная» без браузера: sections/dashboard/dashboard.logic.js.
 * Запуск из корня проекта:  node dev-tools/test-dashboard.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import {
    PERIODS, budgetOverruns, budgetStreak, buildBudgetResult, buildSeries, formatCompact, getInsightForNewUser, getTxRange,
    nextExpense, periodKey, pickMainGoal, planFact, totalBalance, upcomingItems
} from "../js/sections/dashboard/dashboard.logic.js";
import { createEmptyBudget } from "../js/services/budgets.model.js";
import { initialState } from "../js/services/credits.model.js";
import { setPendingAction, takePendingAction } from "../js/core/pending-action.js";

/* ==============================
   #Проверки
   ============================== */
let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

const TODAY = "2026-10-10";
const tx = (extra) => ({ id: Math.random().toString(36).slice(2), type: "expense", amountMinor: 10_000, date: "2026-10-05", accountId: "a1", categoryId: "food", ...extra });

check("период данных: двенадцать месяцев до конца текущего, через границу года", () => {
    assert.deepEqual(getTxRange("2026-10-10"), { from: "2025-11-01", to: "2026-10-31" });
    assert.deepEqual(getTxRange("2026-02-15"), { from: "2025-03-01", to: "2026-02-28" });
    assert.deepEqual(getTxRange("2028-02-03"), { from: "2027-03-01", to: "2028-02-29" }, "високосный год");
    assert.equal(periodKey({ year: 2026, month: 3 }), "2026-03");
    assert.deepEqual(PERIODS.map((period) => period.id), ["month", "half", "year"]);
});

check("график «Месяц»: столько корзин, сколько дней в месяце; суммы по дням; чужие операции не входят", () => {
    const list = [
        tx({ date: "2026-10-01", type: "income", amountMinor: 500_000 }),
        tx({ date: "2026-10-01", amountMinor: 20_000 }),
        tx({ date: "2026-10-01", amountMinor: 5_000 }),
        tx({ date: "2026-10-31", amountMinor: 7_000 }),
        tx({ date: "2026-09-30", amountMinor: 999 }),          // прошлый месяц
        tx({ date: "2026-10-02", type: "transfer", amountMinor: 888 }),
        tx({ date: "2026-10-02", type: "goal_in", amountMinor: 777 }),
        tx({ date: "2026-10-02", type: "debt_out", amountMinor: 666 })
    ];
    const series = buildSeries(list, TODAY, "month");
    assert.equal(series.buckets.length, 31);
    assert.deepEqual([series.buckets[0].income, series.buckets[0].expense], [500_000, 25_000]);
    assert.equal(series.buckets[30].expense, 7_000);
    assert.equal(series.buckets[1].expense + series.buckets[1].income, 0, "переводы, цели и долги не считаются");
    assert.equal(series.totalIncome, 500_000);
    assert.equal(series.totalExpense, 32_000);
    assert.equal(series.max, 500_000);
    assert.equal(buildSeries([], "2028-02-10", "month").buckets.length, 29);
});

check("график «6 месяцев» и «Год»: месяцы по порядку, подписи, через границу года", () => {
    const list = [
        tx({ date: "2026-10-15", amountMinor: 100 }),
        tx({ date: "2026-05-01", amountMinor: 200 }),
        tx({ date: "2026-04-30", amountMinor: 300 }),           // апрель — вне шести месяцев (май–окт)
        tx({ date: "2025-11-20", amountMinor: 400, type: "income" }),
        tx({ date: "2025-10-31", amountMinor: 500 })            // вне года
    ];
    const half = buildSeries(list, TODAY, "half");
    assert.deepEqual(half.buckets.map((bucket) => bucket.label), ["май", "июн", "июл", "авг", "сен", "окт"]);
    assert.equal(half.buckets[0].expense, 200);
    assert.equal(half.buckets[5].expense, 100);
    assert.equal(half.totalExpense, 300);

    const year = buildSeries(list, TODAY, "year");
    assert.equal(year.buckets.length, 12);
    assert.deepEqual([year.buckets[0].key, year.buckets[0].label, year.buckets[11].key], ["2025-11", "ноя", "2026-10"]);
    assert.equal(year.buckets[0].income, 400);
    assert.equal(year.totalExpense, 100 + 200 + 300);
    assert.equal(year.totalIncome, 400);
});

check("короткие суммы для оси: рубли, тысячи, миллионы", () => {
    assert.equal(formatCompact(0), "0");
    assert.equal(formatCompact(80_000), "800");
    assert.equal(formatCompact(3_500_000), "35 тыс.");
    assert.equal(formatCompact(123_000), "1,2 тыс.");
    assert.equal(formatCompact(120_000_000), "1,2 млн");
    assert.equal(formatCompact(100_000_000), "1 млн");
    assert.equal(formatCompact(-3_500_000), "35 тыс.");
});

check("общий баланс: только действующие аккаунты в валюте профиля", () => {
    const accounts = [
        { id: "a", balanceMinor: 1_000_000, currency: "RUB", archived: false },
        { id: "b", balanceMinor: 250_000, currency: "RUB", archived: false },
        { id: "c", balanceMinor: 9_000_000, currency: "RUB", archived: true },
        { id: "d", balanceMinor: 777, currency: "USD", archived: false }
    ];
    assert.deepEqual(totalBalance(accounts, "RUB"), { balanceMinor: 1_250_000, count: 2 });
    assert.deepEqual(totalBalance([], "RUB"), { balanceMinor: 0, count: 0 });
    assert.equal(totalBalance([{ id: "a", balanceMinor: -5_000, currency: "RUB", archived: false }], "RUB").balanceMinor, -5_000, "отрицательный остаток считается");
});

check("главная цель: ближайший срок (просроченная первой), без сроков — больший прогресс; достигнутые и архивные не берутся", () => {
    const goal = (id, extra) => ({ id, name: id, targetMinor: 1_000_000, savedMinor: 0, status: "active", archived: false, deadline: null, ...extra });
    assert.equal(pickMainGoal([], TODAY), null);
    assert.equal(pickMainGoal([goal("a", { status: "achieved", savedMinor: 1_000_000 }), goal("b", { archived: true })], TODAY), null);

    const picked = pickMainGoal([goal("late", { deadline: "2027-06-01" }), goal("soon", { deadline: "2026-12-01", savedMinor: 100_000 }), goal("none", { savedMinor: 900_000 })], TODAY);
    assert.equal(picked.goal.id, "soon");
    assert.equal(picked.progress.percent, 10);
    assert.ok(picked.perMonthMinor > 0);

    assert.equal(pickMainGoal([goal("over", { deadline: "2026-09-01" }), goal("soon", { deadline: "2026-12-01" })], TODAY).goal.id, "over");
    const noDeadline = pickMainGoal([goal("a", { savedMinor: 100_000 }), goal("b", { savedMinor: 600_000 })], TODAY);
    assert.equal(noDeadline.goal.id, "b");
    assert.equal(noDeadline.perMonthMinor, null, "без срока норма в месяц не считается");
});

const rule = (extra) => ({
    id: "r1", name: "Аренда", type: "expense", amountMinor: 3_500_000, currency: "RUB", unit: "month", every: 1, startDate: "2026-08-12",
    endDate: null, nextDate: "2026-10-12", status: "active", archived: false, ...extra
});
const creditTerms = { principalMinor: 100_000_000, rateBp: 1200, termMonths: 12, paymentType: "annuity", firstPaymentDate: "2026-10-20" };
const credit = (extra = {}) => ({ id: "k1", name: "Автокредит", currency: "RUB", archived: false, ...creditTerms, ...initialState(creditTerms), ...extra });

check("ближайшие платежи: автоплатежи и кредиты вместе, по дате; пауза, архив и закрытые не входят; горизонт и лимит", () => {
    const items = upcomingItems({
        autopays: [rule(), rule({ id: "p", name: "Пауза", status: "paused" }), rule({ id: "i", name: "Зарплата", type: "income", amountMinor: 8_000_000, nextDate: "2026-10-15", startDate: "2026-10-15" })],
        credits: [credit(), credit({ id: "k2", name: "Закрытый", status: "closed" }), credit({ id: "k3", name: "Архивный", archived: true })],
        today: TODAY, days: 14
    });
    assert.deepEqual(items.map((item) => `${item.date} ${item.title} ${item.source}`), [
        "2026-10-12 Аренда autopay", "2026-10-15 Зарплата autopay", "2026-10-20 Автокредит credit"
    ]);
    assert.equal(items[2].amountMinor, 8_884_879, "сумма кредита — платёж по графику");
    assert.equal(items.find((item) => item.title === "Зарплата").type, "income");
    assert.equal(upcomingItems({ autopays: [rule()], credits: [credit()], today: TODAY, days: 14, limit: 1 }).length, 1);
    assert.equal(upcomingItems({ autopays: [], credits: [credit()], today: TODAY, days: 5 }).length, 0, "кредит вне горизонта");
});

check("просроченный платёж по кредиту идёт первым и помечен", () => {
    const overdue = credit({ firstPaymentDate: "2026-10-01" });
    const items = upcomingItems({ autopays: [rule()], credits: [overdue], today: TODAY, days: 14 });
    assert.equal(items[0].source, "credit");
    assert.equal(items[0].overdue, true);
    assert.equal(items[1].overdue, false);
});

check("ближайший расход: доходы пропускаются, горизонт по умолчанию — 90 дней", () => {
    const income = rule({ id: "i", name: "Зарплата", type: "income", nextDate: "2026-10-11", startDate: "2026-10-11" });
    assert.equal(nextExpense({ autopays: [income, rule()], credits: [], today: TODAY }).title, "Аренда");
    assert.equal(nextExpense({ autopays: [income], credits: [], today: TODAY }), null);
    assert.equal(nextExpense({ autopays: [], credits: [], today: TODAY }), null);
    assert.equal(nextExpense({ autopays: [rule({ unit: "year", startDate: "2027-03-01", nextDate: "2027-03-01" })], credits: [], today: TODAY }), null, "дальше 90 дней");
});

/* --- бюджет --- */
const categories = new Map([
    ["food", { id: "food", name: "Еда", type: "expense" }],
    ["cafe", { id: "cafe", name: "Кафе", type: "expense", parentId: "food" }],
    ["fun", { id: "fun", name: "Досуг", type: "expense" }],
    ["rest", { id: "rest", name: "Прочее", type: "expense" }]
]);
const budgetOf = (extra = {}) => ({
    ...createEmptyBudget("2026-10"),
    limits: [{ categoryId: "food", kind: "amount", amountMinor: 100_000 }, { categoryId: "fun", kind: "amount", amountMinor: 50_000 }],
    ...extra
});

check("бюджет: результат как в разделе «Бюджет», в том числе перенос остатка прошлого месяца", () => {
    const budget = budgetOf({ rollover: true });
    const previous = { budget: budgetOf(), txList: [tx({ date: "2026-09-10", categoryId: "food", amountMinor: 30_000 })] };
    const list = [tx({ categoryId: "food", amountMinor: 60_000 })];
    const result = buildBudgetResult({ budget, txList: list, categoriesById: categories, previous });
    const food = result.rows.find((row) => row.limit.categoryId === "food");
    assert.equal(food.carry, 70_000, "в сентябре осталось 100 000 − 30 000");
    assert.equal(food.limitMinor, 170_000);
    assert.equal(food.remaining, 110_000);
    assert.equal(buildBudgetResult({ budget: budgetOf(), txList: list, categoriesById: categories, previous }).rows.find((row) => row.limit.categoryId === "food").carry, 0, "без переноса");
});

check("превышения: категории по величине превышения, общий лимит отдельно; нет превышений — пусто", () => {
    const budget = budgetOf({ totalLimitMinor: 120_000 });
    const list = [tx({ categoryId: "food", amountMinor: 130_000 }), tx({ categoryId: "fun", amountMinor: 90_000 })];
    const result = buildBudgetResult({ budget, txList: list, categoriesById: categories });
    const over = budgetOverruns(result);
    assert.deepEqual(over.rows.map((row) => [row.category.id, row.over]), [["fun", 40_000], ["food", 30_000]], "первым — самое большое превышение");
    assert.deepEqual(over.total, { over: 220_000 - 120_000 });
    const fine = budgetOverruns(buildBudgetResult({ budget: budgetOf(), txList: [tx({ amountMinor: 10_000 })], categoriesById: categories }));
    assert.deepEqual(fine, { rows: [], total: null });
    assert.equal(budgetOverruns(result, 1).rows.length, 1, "ограничение количества");
});

check("серия дней без нарушения: с последнего дня, когда тратили в уже превышенной категории", () => {
    const list = [
        tx({ date: "2026-10-01", categoryId: "food", amountMinor: 60_000 }),
        tx({ date: "2026-10-03", categoryId: "food", amountMinor: 50_000 }),     // 110 000 > 100 000: этот день — нарушение
        tx({ date: "2026-10-05", categoryId: "rest", amountMinor: 5_000 }),      // категории без лимита: не нарушение
        tx({ date: "2026-10-07", categoryId: "fun", amountMinor: 20_000 })       // в рамках
    ];
    const streak = budgetStreak({ budget: budgetOf(), txList: list, categoriesById: categories, today: TODAY });
    assert.deepEqual(streak, { days: 7, violatedOn: "2026-10-03" });
});

check("серия: нарушение сегодня — ноль; подкатегория считается в основную; без нарушений — дней с начала месяца; без лимитов — null", () => {
    const today = budgetStreak({
        budget: budgetOf(), categoriesById: categories, today: TODAY,
        txList: [tx({ date: "2026-10-10", categoryId: "food", amountMinor: 120_000 })]
    });
    assert.deepEqual(today, { days: 0, violatedOn: "2026-10-10" });

    const viaChild = budgetStreak({
        budget: budgetOf(), categoriesById: categories, today: TODAY,
        txList: [tx({ date: "2026-10-04", categoryId: "food", amountMinor: 100_000 }), tx({ date: "2026-10-06", categoryId: "cafe", amountMinor: 1_000 })]
    });
    assert.equal(viaChild.violatedOn, "2026-10-06", "кафе — подкатегория еды, лимит еды уже превышен");

    const clean = budgetStreak({ budget: budgetOf(), categoriesById: categories, today: TODAY, txList: [tx({ date: "2026-10-02", categoryId: "food", amountMinor: 10_000 })] });
    assert.deepEqual(clean, { days: 10, violatedOn: null });
    assert.equal(budgetStreak({ budget: createEmptyBudget("2026-10"), categoriesById: categories, today: TODAY, txList: [] }), null);
});

check("серия: когда превышен общий лимит, нарушение — любая трата дня", () => {
    const budget = budgetOf({ limits: [], totalLimitMinor: 50_000 });
    const list = [
        tx({ date: "2026-10-02", categoryId: "rest", amountMinor: 60_000 }),
        tx({ date: "2026-10-04", categoryId: "rest", amountMinor: 100 })
    ];
    assert.deepEqual(budgetStreak({ budget, txList: list, categoriesById: categories, today: TODAY }), { days: 6, violatedOn: "2026-10-04" });
});

check("серия считает только текущий месяц и не заглядывает в будущее", () => {
    const list = [
        tx({ date: "2026-09-29", categoryId: "food", amountMinor: 900_000 }),    // прошлый месяц
        tx({ date: "2026-10-20", categoryId: "food", amountMinor: 900_000 })     // будущее
    ];
    assert.deepEqual(budgetStreak({ budget: budgetOf(), txList: list, categoriesById: categories, today: TODAY }), { days: 10, violatedOn: null });
});

check("план/факт: нет плана, в норме, близко, превышен, по прогнозу выйдем за план", () => {
    const run = (spent, budgetExtra, today = TODAY) => {
        const budget = budgetOf(budgetExtra);
        const result = buildBudgetResult({ budget, txList: [tx({ date: "2026-10-02", categoryId: "rest", amountMinor: spent })], categoriesById: categories });
        return planFact({ result, budget, today });
    };
    const none = planFact({ result: buildBudgetResult({ budget: createEmptyBudget("2026-10"), txList: [tx({ amountMinor: 5_000 })], categoriesById: categories }), budget: createEmptyBudget("2026-10"), today: TODAY });
    assert.equal(none.state, "none");
    assert.equal(none.planned, null);
    assert.equal(none.spent, 5_000);
    assert.ok(none.forecast > 0);

    assert.equal(run(10_000, { totalLimitMinor: 300_000 }).state, "ok");
    assert.equal(run(250_000, { totalLimitMinor: 300_000 }).state, "warn");
    assert.equal(run(350_000, { totalLimitMinor: 300_000 }).state, "over");
    const risky = run(100_000, { totalLimitMinor: 300_000 }, "2026-10-10");   // 10 000/день × 31 = 310 000 > 300 000
    assert.equal(risky.state, "forecast-over");
    assert.equal(risky.forecast, 310_000);
    assert.equal(run(100_000, { totalLimitMinor: 300_000 }).ratio, 100_000 / 300_000);
    assert.equal(run(100_000, { totalLimitMinor: 300_000 }, "2026-10-02").forecast, null, "первые два дня прогноза нет");
});

check("подсказка новичку: аккаунт → операция → бюджет", () => {
    const account = { id: "a", archived: false };
    const empty = createEmptyBudget("2026-10");
    assert.equal(getInsightForNewUser({ accounts: [], txList: [], budget: empty }), "account");
    assert.equal(getInsightForNewUser({ accounts: [{ ...account, archived: true }], txList: [], budget: empty }), "account", "архивные не в счёт");
    assert.equal(getInsightForNewUser({ accounts: [account], txList: [], budget: empty }), "transaction");
    assert.equal(getInsightForNewUser({ accounts: [account], txList: [tx({})], budget: empty }), "budget");
    assert.equal(getInsightForNewUser({ accounts: [account], txList: [tx({})], budget: budgetOf() }), null);
});

check("отложенное действие: забирается один раз и только своим разделом; просроченное и чужое не отдаётся", () => {
    assert.equal(takePendingAction("goal-move"), null, "ничего не записано");
    setPendingAction("goal-move", { goalId: "g1" });
    assert.equal(takePendingAction("add-transaction"), null, "чужое действие не забирает");
    assert.deepEqual(takePendingAction("goal-move"), { payload: { goalId: "g1" } });
    assert.equal(takePendingAction("goal-move"), null, "второй раз — пусто");
    setPendingAction("add-transaction");
    assert.deepEqual(takePendingAction("add-transaction"), { payload: null });
    setPendingAction("add-transaction");
    assert.equal(takePendingAction("add-transaction", Date.now() + 6000), null, "через несколько секунд действие устаревает");
    assert.equal(takePendingAction("add-transaction"), null, "и удаляется");
});

console.log(`\nГотово: ${passed} проверок прошли.`);
