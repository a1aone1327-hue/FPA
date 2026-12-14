/* ==============================
   #Описание
   ============================== */
/*
 * Проверка расчётов бюджета без браузера: services/budgets.model.js и проценты в utils/money.js.
 * Запуск из корня проекта:  node dev-tools/test-budget.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import { formatPercent, parsePercent } from "../js/utils/money.js";
import {
    DEFAULT_WARN_PERCENT, computeBudget, computeCarry, copyBudgetData, createEmptyBudget, isBudgetEmpty,
    normalizeBudget, projectMonthEnd, resolveLimit, statusOf, validateLimit, validateSettings
} from "../js/services/budgets.model.js";
import { createDefaultBaseCategories, mergeCategories } from "../js/services/categories.model.js";

/* ==============================
   #Проверки
   ============================== */
let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

const categories = mergeCategories({ base: createDefaultBaseCategories(), user: [], hiddenIds: [] });
const categoriesById = new Map(categories.map((c) => [c.id, c]));
const expense = (id, amountMinor, categoryId, extra = {}) => ({ id, type: "expense", amountMinor, categoryId, date: "2026-10-05", ...extra });
const income = (id, amountMinor) => ({ id, type: "income", amountMinor, categoryId: "base-income-salary", date: "2026-10-01" });

check("проценты: разбор и вывод", () => {
    assert.deepEqual(parsePercent("12,5"), { ok: true, value: 12.5 });
    assert.deepEqual(parsePercent("30 %"), { ok: true, value: 30 });
    assert.deepEqual(parsePercent("0.01"), { ok: true, value: 0.01 });
    for (const text of ["", "0", "100,01", "abc", "1,234", "-5"]) assert.equal(parsePercent(text).ok, false, text);
    assert.equal(formatPercent(12.5), "12,5\u00a0%");
    assert.equal(formatPercent(30), "30\u00a0%");
});
check("пустой бюджет и данные из базы с пропусками", () => {
    const empty = createEmptyBudget("2026-10");
    assert.equal(isBudgetEmpty(empty), true);
    assert.equal(empty.warnPercent, DEFAULT_WARN_PERCENT);
    assert.deepEqual(normalizeBudget(null, "2026-10"), empty);
    const partial = normalizeBudget({ limits: [{ categoryId: "a", kind: "fixed", amountMinor: 5 }], warnPercent: 70, rollover: 1, totalLimitMinor: "мусор" }, "2026-10");
    assert.equal(partial.totalLimitMinor, null);
    assert.equal(partial.rollover, true);
    assert.equal(partial.warnPercent, 70);
    assert.equal(isBudgetEmpty(partial), false);
});
check("сумма лимита: фиксированная и процент с округлением", () => {
    assert.equal(resolveLimit({ kind: "fixed", amountMinor: 5000 }, 999), 5000);
    assert.equal(resolveLimit({ kind: "percent", percent: 10 }, 300000), 30000);
    assert.equal(resolveLimit({ kind: "percent", percent: 12.5 }, 333), 42, "41,625 → 42");
    assert.equal(resolveLimit({ kind: "percent", percent: 100 }, 0), 0);
});
check("статусы: границы порога и превышения", () => {
    assert.equal(statusOf(799, 1000), "ok");
    assert.equal(statusOf(800, 1000), "warn");
    assert.equal(statusOf(1000, 1000), "warn", "ровно в лимит — ещё не превышение");
    assert.equal(statusOf(1001, 1000), "over");
    assert.equal(statusOf(0, 0), "ok");
    assert.equal(statusOf(1, 0), "over");
    assert.equal(statusOf(500, 1000, 50), "warn", "свой порог");
    assert.equal(statusOf(499, 1000, 50), "ok");
});

const budget = {
    ...createEmptyBudget("2026-10"),
    limits: [
        { categoryId: "base-expense-food", kind: "fixed", amountMinor: 50000 },
        { categoryId: "base-expense-transport", kind: "fixed", amountMinor: 30000 },
        { categoryId: "base-expense-transport-taxi", kind: "fixed", amountMinor: 10000 },
        { categoryId: "base-expense-cafe", kind: "percent", percent: 10 }
    ]
};
const txList = [
    income("i1", 300000),
    expense("e1", 40000, "base-expense-food"),
    expense("e2", 12000, "base-expense-transport-taxi"),
    expense("e3", 8000, "base-expense-transport-fuel"),
    expense("e4", 5000, "base-expense-health"),
    expense("e5", 700, "нет-такой"),
    { id: "t1", type: "transfer", amountMinor: 99999, fromAccountId: "a", toAccountId: "b", date: "2026-10-05" }
];

check("расчёт: расходы основной категории включают подкатегории", () => {
    const result = computeBudget({ budget, txList, categoriesById });
    const row = (id) => result.rows.find((r) => r.limit.categoryId === id);
    assert.equal(row("base-expense-transport").spent, 20000);
    assert.equal(row("base-expense-transport-taxi").spent, 12000, "у подкатегории — только свои");
    assert.equal(row("base-expense-food").spent, 40000);
    assert.equal(row("base-expense-cafe").spent, 0);
});
check("расчёт: процент считается от фактического дохода, пока ожидаемый не задан", () => {
    const result = computeBudget({ budget, txList, categoriesById });
    assert.equal(result.incomeBasis, 300000);
    assert.equal(result.rows.find((r) => r.limit.categoryId === "base-expense-cafe").limitMinor, 30000);
    const planned = computeBudget({ budget: { ...budget, plannedIncomeMinor: 500000 }, txList, categoriesById });
    assert.equal(planned.incomeBasis, 500000);
    assert.equal(planned.rows.find((r) => r.limit.categoryId === "base-expense-cafe").limitMinor, 50000);
});
check("расчёт: статусы и порядок (тревожные первыми)", () => {
    const result = computeBudget({ budget, txList, categoriesById });
    assert.deepEqual(result.rows.map((r) => [r.limit.categoryId.replace("base-expense-", ""), r.status]), [
        ["transport-taxi", "over"], ["food", "warn"], ["transport", "ok"], ["cafe", "ok"]
    ]);
    const taxi = result.rows[0];
    assert.equal(taxi.remaining, -2000);
});
check("расчёт: итоги без двойного счёта и без переводов", () => {
    const result = computeBudget({ budget, txList, categoriesById });
    assert.equal(result.income, 300000);
    assert.equal(result.expenseTotal, 40000 + 12000 + 8000 + 5000 + 700, "переводы не в расходах");
    assert.equal(result.sumLimits, 50000 + 30000 + 30000, "лимит такси входит в лимит транспорта");
    assert.equal(result.plannedTotal, 110000);
    assert.equal(result.remainingTotal, 110000 - 65700);
    assert.equal(result.totalStatus, "ok");
    assert.equal(result.unallocated, null, "без общего лимита распределять нечего");
});
check("общий лимит и резерв", () => {
    const result = computeBudget({ budget: { ...budget, totalLimitMinor: 150000, reserveMinor: 20000 }, txList, categoriesById });
    assert.equal(result.plannedTotal, 150000);
    assert.equal(result.unallocated, 150000 - 20000 - 110000);
    const tight = computeBudget({ budget: { ...budget, totalLimitMinor: 100000, reserveMinor: 20000 }, txList, categoriesById });
    assert.ok(tight.unallocated < 0, "лимиты не помещаются в общий лимит за вычетом резерва");
    const small = computeBudget({ budget: { ...budget, totalLimitMinor: 60000 }, txList, categoriesById });
    assert.equal(small.totalStatus, "over");
});
check("расходы без лимита: по основным категориям, «Без категории»", () => {
    const result = computeBudget({ budget, txList, categoriesById });
    assert.deepEqual(result.uncovered.map((u) => [u.id, u.amount]), [["base-expense-health", 5000], ["none", 700]]);
    assert.equal(result.uncoveredTotal, 5700);
    const covered = computeBudget({ budget, txList: [expense("x", 100, "base-expense-transport-fuel")], categoriesById });
    assert.equal(covered.uncovered.length, 0, "подкатегория под лимитом основной — не «без лимита»");
});
check("пустой бюджет: ничего не запланировано", () => {
    const result = computeBudget({ budget: createEmptyBudget("2026-10"), txList, categoriesById });
    assert.equal(result.plannedTotal, null);
    assert.equal(result.remainingTotal, null);
    assert.equal(result.totalStatus, null);
    assert.equal(result.rows.length, 0);
    assert.equal(result.uncoveredTotal, 65700);
});
check("перенос остатка: что не потрачено из основного лимита, один шаг назад", () => {
    const previous = computeBudget({
        budget: { ...budget, limits: [{ categoryId: "base-expense-food", kind: "fixed", amountMinor: 50000 }, { categoryId: "base-expense-cafe", kind: "fixed", amountMinor: 1000 }] },
        txList: [expense("p1", 30000, "base-expense-food"), expense("p2", 2500, "base-expense-cafe")],
        categoriesById,
        carryByCategory: new Map([["base-expense-food", 99999]])
    });
    const carry = computeCarry(previous);
    assert.equal(carry.get("base-expense-food"), 20000, "прошлый перенос в основной лимит не входит");
    assert.equal(carry.has("base-expense-cafe"), false, "перерасход не переносится");
    const current = computeBudget({ budget: { ...budget, rollover: true }, txList, categoriesById, carryByCategory: carry });
    const food = current.rows.find((r) => r.limit.categoryId === "base-expense-food");
    assert.deepEqual([food.base, food.carry, food.limitMinor, food.remaining], [50000, 20000, 70000, 30000]);
    assert.equal(food.status, "ok", "с переносом лимит больше — статус мягче");
});
check("прогноз на конец месяца: только текущий месяц и не раньше третьего числа", () => {
    assert.equal(projectMonthEnd(100000, "2026-10-10", 2026, 10), 310000);
    assert.equal(projectMonthEnd(100000, "2026-10-02", 2026, 10), null);
    assert.equal(projectMonthEnd(100000, "2026-10-10", 2026, 9), null);
    assert.equal(projectMonthEnd(100000, "2026-10-10", 2025, 10), null);
    assert.equal(projectMonthEnd(0, "2026-10-10", 2026, 10), 0);
    assert.equal(projectMonthEnd(100000, "2026-02-14", 2026, 2), 200000, "февраль: 28 дней");
});

const ctx = { limits: budget.limits, categoriesById };
const goodFixed = { categoryId: "base-expense-health", kind: "fixed", amountMinor: 1000 };
check("проверка лимита: категория", () => {
    assert.deepEqual(validateLimit(goodFixed, ctx), {});
    assert.ok(validateLimit({ ...goodFixed, categoryId: "" }, ctx).categoryId);
    assert.ok(validateLimit({ ...goodFixed, categoryId: "base-income-salary" }, ctx).categoryId, "только расходы");
    assert.ok(validateLimit({ ...goodFixed, categoryId: "base-expense-food" }, ctx).categoryId, "повтор");
    assert.deepEqual(validateLimit({ ...goodFixed, categoryId: "base-expense-food" }, { ...ctx, editingCategoryId: "base-expense-food" }), {}, "правка своего");
    const many = Array.from({ length: 100 }, (_, i) => ({ categoryId: `c${i}`, kind: "fixed", amountMinor: 1 }));
    assert.ok(validateLimit(goodFixed, { ...ctx, limits: many }).categoryId, "не больше 100");
});
check("проверка лимита: сумма и процент", () => {
    assert.ok(validateLimit({ ...goodFixed, amountMinor: 0 }, ctx).amount);
    assert.ok(validateLimit({ ...goodFixed, amountMinor: 1.5 }, ctx).amount);
    assert.deepEqual(validateLimit({ categoryId: "base-expense-health", kind: "percent", percent: 12.5 }, ctx), {});
    assert.deepEqual(validateLimit({ categoryId: "base-expense-health", kind: "percent", percent: 0.01 }, ctx), {});
    for (const percent of [0, -1, 100.01, 12.255, NaN, "10"]) assert.ok(validateLimit({ categoryId: "base-expense-health", kind: "percent", percent }, ctx).amount, String(percent));
    assert.ok(validateLimit({ ...goodFixed, kind: "другой" }, ctx).kind);
});
check("проверка настроек", () => {
    const ok = { totalLimitMinor: 100000, reserveMinor: 10000, plannedIncomeMinor: 300000, warnPercent: 80 };
    assert.deepEqual(validateSettings(ok), {});
    assert.deepEqual(validateSettings({ totalLimitMinor: null, reserveMinor: null, plannedIncomeMinor: null, warnPercent: 80 }), {});
    assert.ok(validateSettings({ ...ok, reserveMinor: 200000 }).reserve, "резерв больше общего лимита");
    assert.ok(validateSettings({ ...ok, totalLimitMinor: null }).reserve, "резерв без общего лимита");
    assert.ok(validateSettings({ ...ok, totalLimitMinor: -1 }).totalLimit);
    assert.ok(validateSettings({ ...ok, warnPercent: 100 }).warnPercent);
    assert.ok(validateSettings({ ...ok, warnPercent: 0 }).warnPercent);
    assert.ok(validateSettings({ ...ok, warnPercent: 80.5 }).warnPercent);
});
check("копирование: глубокая копия данных без метаданных", () => {
    const source = { ...budget, period: "2026-09", totalLimitMinor: 123, rollover: true, warnPercent: 70 };
    const copy = copyBudgetData(source);
    assert.ok(!("period" in copy));
    assert.deepEqual(copy.limits, source.limits);
    copy.limits[0].amountMinor = 1;
    assert.equal(source.limits[0].amountMinor, 50000, "исходный не изменился");
    assert.equal(copy.rollover, true);
    assert.equal(copy.warnPercent, 70);
});

console.log(`\nПройдено проверок: ${passed}`);
