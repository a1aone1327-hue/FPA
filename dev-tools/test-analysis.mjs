/* ==============================
   #Описание
   ============================== */
/*
 * Проверка расчётов раздела «Аналитика» без браузера: sections/analysis/analysis.logic.js.
 * Главное: цифры совпадают с «Операциями» (summarize) и с «Бюджетом» (computeBudget).
 * Запуск из корня проекта:  node dev-tools/test-analysis.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import {
    ALL_TIME_FROM, KINDS, buildDeviations, buildDynamics, buildStructure, canShiftForward, compareValues, comparisonPeriods,
    dataRange, donutSlices, effectivePeriod, statsRange, periodLabel, periodTotals, resolvePeriod, shiftAnchor, singleMonthOf, topExpenses,
    weekdayIndex, weekdayTotals
} from "../js/sections/analysis/analysis.logic.js";
import { summarize } from "../js/services/transactions.model.js";
import { computeBudget, createEmptyBudget } from "../js/services/budgets.model.js";

/* ==============================
   #Проверки
   ============================== */
let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

const TODAY = "2026-10-15";
let counter = 0;
const tx = (extra) => ({ id: `t${++counter}`, type: "expense", amountMinor: 10_000, date: "2026-10-05", accountId: "a1", categoryId: "food", ...extra });
const categories = new Map([
    ["food", { id: "food", name: "Продукты", icon: "🛒", color: "#3a7", type: "expense" }],
    ["cafe", { id: "cafe", name: "Кафе", icon: "🍽️", color: "#c52", type: "expense", parentId: "food" }],
    ["fun", { id: "fun", name: "Досуг", icon: "🎬", color: "#82d", type: "expense" }],
    ["salary", { id: "salary", name: "Зарплата", icon: "💼", color: "#27a", type: "income" }]
]);
const select = (kind, anchor = TODAY, custom = null) => resolvePeriod({ kind, anchor, custom }, TODAY);

check("периоды: день, неделя с понедельника, месяц, год, всё время, свой период", () => {
    assert.deepEqual(select("day"), { kind: "day", from: "2026-10-15", to: "2026-10-15" });
    assert.deepEqual(select("week"), { kind: "week", from: "2026-10-12", to: "2026-10-18" }, "15 октября 2026 — четверг, неделя пн–вс");
    assert.deepEqual(select("week", "2026-10-18"), { kind: "week", from: "2026-10-12", to: "2026-10-18" }, "воскресенье — в той же неделе");
    assert.deepEqual(select("week", "2026-10-12"), { kind: "week", from: "2026-10-12", to: "2026-10-18" });
    assert.deepEqual(select("month"), { kind: "month", from: "2026-10-01", to: "2026-10-31" });
    assert.deepEqual(select("month", "2028-02-10"), { kind: "month", from: "2028-02-01", to: "2028-02-29" });
    assert.deepEqual(select("year"), { kind: "year", from: "2026-01-01", to: "2026-12-31" });
    assert.deepEqual(select("all"), { kind: "all", from: ALL_TIME_FROM, to: TODAY });
    assert.deepEqual(select("custom", TODAY, { from: "2026-09-10", to: "2026-10-02" }), { kind: "custom", from: "2026-09-10", to: "2026-10-02" });
    assert.deepEqual(KINDS.map((kind) => kind.id), ["day", "week", "month", "year", "all", "custom"]);
});

check("свой период с неверными датами заменяется месяцем, а не ломает раздел", () => {
    assert.deepEqual(select("custom", TODAY, { from: "2026-10-10", to: "2026-10-01" }), { kind: "custom", from: "2026-10-01", to: "2026-10-31" });
    assert.deepEqual(select("custom", TODAY, { from: "", to: "2026-10-01" }).from, "2026-10-01");
    assert.deepEqual(select("custom", TODAY, null).to, "2026-10-31");
    assert.equal(select("неизвестный").kind, "month");
});

check("листание: день, неделя, месяц (через границу года), год; «всё время» и свой период не листаются", () => {
    assert.equal(shiftAnchor("day", "2026-03-01", -1), "2026-02-28");
    assert.equal(shiftAnchor("week", "2026-10-15", -1), "2026-10-08");
    assert.equal(shiftAnchor("month", "2026-01-31", -1), "2025-12-01");
    assert.equal(shiftAnchor("month", "2026-12-15", 1), "2027-01-01");
    assert.equal(shiftAnchor("month", "2026-03-31", -1), "2026-02-01", "31 марта − месяц не уходит в март");
    assert.equal(shiftAnchor("year", "2026-10-15", -1), "2025-10-15");
    assert.equal(shiftAnchor("year", "2028-02-29", 1), "2029-02-28");
    assert.equal(shiftAnchor("all", "2026-10-15", 1), "2026-10-15");
    assert.equal(shiftAnchor("custom", "2026-10-15", -1), "2026-10-15");
});

check("вперёд листать можно, пока период не дошёл до сегодняшнего дня", () => {
    assert.equal(canShiftForward(select("month"), TODAY), false, "текущий месяц уже содержит сегодня");
    assert.equal(canShiftForward(select("month", "2026-09-10"), TODAY), true);
    assert.equal(canShiftForward(select("day", "2026-10-14"), TODAY), true);
    assert.equal(canShiftForward(select("day"), TODAY), false);
    assert.equal(canShiftForward(select("year", "2025-06-01"), TODAY), true);
    assert.equal(canShiftForward(select("all"), TODAY), false);
    assert.equal(canShiftForward(select("custom", TODAY, { from: "2026-01-01", to: "2026-02-01" }), TODAY), false, "свой период не листается");
});

check("подписи периодов", () => {
    assert.equal(periodLabel(select("month")), "Октябрь 2026");
    assert.equal(periodLabel(select("year")), "2026 год");
    assert.equal(periodLabel(select("all")), "Всё время");
    assert.equal(periodLabel(select("day")), "15 окт. 2026");
    assert.equal(periodLabel(select("week")), "12–18 окт. 2026");
    assert.equal(periodLabel(select("week", "2026-10-29")), "26 окт. – 1 нояб. 2026", "неделя через границу месяца");
    assert.equal(periodLabel(select("week", "2026-12-31")), "28 дек. 2026 – 3 янв. 2027", "неделя через границу года");
    assert.equal(periodLabel(select("custom", TODAY, { from: "2026-09-10", to: "2026-10-02" })), "10 сен. – 2 окт. 2026");
});

check("сравнения: прошлый месяц и тот же месяц год назад; для года — только прошлый год; «всё время» не сравнивается", () => {
    assert.deepEqual(comparisonPeriods(select("month")), {
        previous: { from: "2026-09-01", to: "2026-09-30" }, yearAgo: { from: "2025-10-01", to: "2025-10-31" }
    });
    assert.deepEqual(comparisonPeriods(select("month", "2026-03-10")).previous, { from: "2026-02-01", to: "2026-02-28" });
    assert.deepEqual(comparisonPeriods(select("month", "2026-01-10")).previous, { from: "2025-12-01", to: "2025-12-31" });
    assert.deepEqual(comparisonPeriods(select("year")), { previous: { from: "2025-01-01", to: "2025-12-31" }, yearAgo: null });
    assert.deepEqual(comparisonPeriods(select("all")), { previous: null, yearAgo: null });
    assert.deepEqual(comparisonPeriods(select("day")), { previous: { from: "2026-10-14", to: "2026-10-14" }, yearAgo: { from: "2025-10-15", to: "2025-10-15" } });
    assert.deepEqual(comparisonPeriods(select("week")).previous, { from: "2026-10-05", to: "2026-10-11" });
    assert.deepEqual(comparisonPeriods(select("custom", TODAY, { from: "2026-10-10", to: "2026-10-14" })).previous, { from: "2026-10-05", to: "2026-10-09" }, "такой же длины сразу перед периодом");
    assert.deepEqual(comparisonPeriods(select("day", "2028-02-29")).yearAgo, { from: "2027-02-28", to: "2027-02-28" }, "29 февраля год назад — 28-е");
});

check("диапазон загрузки охватывает период и сравнения", () => {
    const period = select("month");
    assert.deepEqual(dataRange(period, comparisonPeriods(period)), { from: "2025-10-01", to: "2026-10-31" });
    const year = select("year");
    assert.deepEqual(dataRange(year, comparisonPeriods(year)), { from: "2025-01-01", to: "2026-12-31" });
    const all = select("all");
    assert.deepEqual(dataRange(all, comparisonPeriods(all)), { from: ALL_TIME_FROM, to: TODAY });
});

check("«всё время» начинается с первой операции; без операций — с сегодняшнего дня", () => {
    const all = select("all");
    const list = [tx({ date: "2025-03-04" }), tx({ date: "2026-01-01" }), tx({ date: "2024-12-31", type: "transfer" })];
    assert.equal(effectivePeriod(all, list).from, "2025-03-04", "переводы не считаются");
    assert.equal(effectivePeriod(all, []).from, TODAY);
    assert.deepEqual(effectivePeriod(select("month"), list), select("month"), "остальные периоды без изменений");
});

check("итоги периода совпадают с «Операциями» (summarize): только доходы и расходы, переводы, цели и долги не входят", () => {
    const list = [
        tx({ type: "income", amountMinor: 500_000, categoryId: "salary" }),
        tx({ amountMinor: 20_000 }), tx({ amountMinor: 5_000, categoryId: "cafe" }),
        tx({ type: "transfer", amountMinor: 999 }), tx({ type: "goal_in", amountMinor: 888 }), tx({ type: "debt_out", amountMinor: 777 }),
        tx({ date: "2026-09-30", amountMinor: 123 })
    ];
    const totals = periodTotals(list, "2026-10-01", "2026-10-31");
    const reference = summarize(list.filter((item) => item.date >= "2026-10-01" && item.date <= "2026-10-31"));
    assert.equal(totals.income, reference.income);
    assert.equal(totals.expense, reference.expense);
    assert.equal(totals.net, reference.net);
    assert.deepEqual([totals.income, totals.expense, totals.net, totals.count], [500_000, 25_000, 475_000, 3]);
    assert.equal(totals.savingsRate, 95, "475 000 из 500 000");
    assert.equal(periodTotals([tx({})], "2026-10-01", "2026-10-31").savingsRate, null, "без дохода нормы сбережений нет");
    assert.equal(periodTotals(list, "2026-10-05", "2026-10-05").count, 3, "границы включаются");
});

check("изменение к прошлому: разница и процент; без прошлого значения процента нет", () => {
    assert.deepEqual(compareValues(120, 100), { delta: 20, percent: 20 });
    assert.deepEqual(compareValues(80, 100), { delta: -20, percent: -20 });
    assert.deepEqual(compareValues(50, 0), { delta: 50, percent: null });
    assert.equal(compareValues(50, null), null, "нет периода сравнения");
    assert.deepEqual(compareValues(0, 0), { delta: 0, percent: null });
});

check("структура расходов: подкатегории входят в родителя, доли, разбивка внутри, сумма равна расходам периода", () => {
    const list = [
        tx({ categoryId: "food", amountMinor: 60_000 }),
        tx({ categoryId: "cafe", amountMinor: 20_000 }),
        tx({ categoryId: "fun", amountMinor: 20_000 }),
        tx({ categoryId: "salary", type: "income", amountMinor: 999_999 }),
        tx({ categoryId: "fun", amountMinor: 5_000, date: "2026-09-01" })
    ];
    const structure = buildStructure(list, { from: "2026-10-01", to: "2026-10-31" }, "expense", categories);
    assert.equal(structure.total, 100_000);
    assert.equal(structure.total, periodTotals(list, "2026-10-01", "2026-10-31").expense, "равно расходам периода");
    assert.deepEqual(structure.rows.map((row) => [row.id, row.amount, row.share]), [["food", 80_000, 80], ["fun", 20_000, 20]]);
    assert.deepEqual(structure.rows[0].children.map((child) => [child.name, child.amount, child.share]), [["Без подкатегории", 60_000, 75], ["Кафе", 20_000, 25]]);
    assert.deepEqual(structure.rows[1].children, [], "без подкатегорий разбивки нет");
    assert.equal(structure.rows.reduce((sum, row) => sum + row.amount, 0), structure.total);
});

check("структура доходов и неизвестная категория", () => {
    const list = [tx({ type: "income", categoryId: "salary", amountMinor: 300_000 }), tx({ amountMinor: 10_000, categoryId: "нет-такой" }), tx({ amountMinor: 5_000, categoryId: "fun" })];
    const income = buildStructure(list, { from: "2026-10-01", to: "2026-10-31" }, "income", categories);
    assert.deepEqual(income.rows.map((row) => row.id), ["salary"]);
    const expense = buildStructure(list, { from: "2026-10-01", to: "2026-10-31" }, "expense", categories);
    assert.deepEqual(expense.rows.map((row) => [row.id, row.name]), [["_none", "Без категории"], ["fun", "Досуг"]]);
    assert.equal(buildStructure([], { from: "2026-10-01", to: "2026-10-31" }, "expense", categories).total, 0);
});

check("структура сравнивается с прошлым периодом по категориям", () => {
    const current = [tx({ categoryId: "food", amountMinor: 150_000 }), tx({ categoryId: "fun", amountMinor: 20_000 }), tx({ categoryId: "cafe", amountMinor: 30_000 })];
    const before = [tx({ categoryId: "food", amountMinor: 100_000, date: "2026-09-10" }), tx({ categoryId: "salary", type: "income", amountMinor: 1, date: "2026-09-10" })];
    const structure = buildStructure(current, { from: "2026-10-01", to: "2026-10-31" }, "expense", categories, { list: before, from: "2026-09-01", to: "2026-09-30" });
    const food = structure.rows.find((row) => row.id === "food");
    assert.deepEqual([food.amount, food.previous, food.deltaPercent], [180_000, 100_000, 80]);
    const fun = structure.rows.find((row) => row.id === "fun");
    assert.deepEqual([fun.previous, fun.deltaPercent], [0, null], "в прошлом периоде трат не было — процента нет");
    assert.equal(buildStructure(current, { from: "2026-10-01", to: "2026-10-31" }, "expense", categories).rows[0].previous, null, "без сравнения");
});

check("кольцевая диаграмма: крупнейшие категории и «Остальное»; доли в сумме дают единицу", () => {
    const rows = [100, 80, 60, 40, 30, 20, 10, 5, 5].map((amount, index) => ({ id: `c${index}`, name: `К${index}`, color: "#abc", amount }));
    const total = rows.reduce((sum, row) => sum + row.amount, 0);
    const slices = donutSlices(rows, total, 6);
    assert.equal(slices.length, 7);
    assert.deepEqual([slices[6].id, slices[6].amount, slices[6].color], ["_rest", 20, null]);
    assert.ok(Math.abs(slices.reduce((sum, slice) => sum + slice.share, 0) - 1) < 1e-9);
    assert.equal(donutSlices(rows.slice(0, 3), 240, 6).length, 3, "хватает категорий — «Остальное» не нужно");
    assert.deepEqual(donutSlices([], 0), []);
});

check("динамика по дням: столько столбцов, сколько дней; суммы по дням совпадают с итогами периода", () => {
    const list = [tx({ date: "2026-10-01", amountMinor: 100 }), tx({ date: "2026-10-01", type: "income", amountMinor: 900 }), tx({ date: "2026-10-31", amountMinor: 50 }), tx({ date: "2026-10-09", type: "transfer", amountMinor: 7 })];
    const series = buildDynamics(list, "2026-10-01", "2026-10-31");
    assert.equal(series.granularity, "day");
    assert.equal(series.buckets.length, 31);
    assert.deepEqual([series.buckets[0].income, series.buckets[0].expense, series.buckets[30].expense], [900, 100, 50]);
    const totals = periodTotals(list, "2026-10-01", "2026-10-31");
    assert.equal(series.totalIncome, totals.income);
    assert.equal(series.totalExpense, totals.expense);
    assert.equal(series.max, 900);
});

check("динамика по неделям (до 120 дней): недели с понедельника, края обрезаются периодом, суммы сходятся", () => {
    const list = [tx({ date: "2026-08-03", amountMinor: 10 }), tx({ date: "2026-08-09", amountMinor: 20 }), tx({ date: "2026-08-10", amountMinor: 40 }), tx({ date: "2026-09-30", amountMinor: 80 })];
    const series = buildDynamics(list, "2026-08-05", "2026-09-30");   // начало — среда
    assert.equal(series.granularity, "week");
    assert.equal(series.buckets[0].from, "2026-08-05", "первая неделя обрезана началом периода");
    assert.equal(series.buckets[0].expense, 20, "операция 3 августа — вне периода, 9 августа — в первой неделе");
    assert.equal(series.buckets[1].expense, 40);
    assert.equal(series.buckets.at(-1).to, "2026-09-30");
    assert.equal(series.totalExpense, 20 + 40 + 80);
    assert.equal(series.totalExpense, periodTotals(list, "2026-08-05", "2026-09-30").expense);
});

check("динамика по месяцам (длинный период): подписи месяцев, год в подписи при периоде длиннее года, суммы сходятся", () => {
    const list = [tx({ date: "2025-11-15", amountMinor: 1 }), tx({ date: "2026-10-31", amountMinor: 2 }), tx({ date: "2026-02-01", amountMinor: 4, type: "income" })];
    const year = buildDynamics(list, "2025-11-01", "2026-10-31");
    assert.equal(year.granularity, "month");
    assert.equal(year.buckets.length, 12);
    assert.deepEqual([year.buckets[0].label, year.buckets[11].label], ["ноя", "окт"]);
    assert.equal(year.totalExpense, 3);
    assert.equal(year.totalIncome, 4);

    const long = buildDynamics(list, "2024-11-01", "2026-10-31");
    assert.equal(long.buckets.length, 24);
    assert.equal(long.buckets[0].label, "ноя 24");
    assert.equal(long.totalExpense, periodTotals(list, "2024-11-01", "2026-10-31").expense);
});

check("дни недели: понедельник — индекс 0; суммы и среднее на один такой день", () => {
    assert.equal(weekdayIndex("2026-10-12"), 0);
    assert.equal(weekdayIndex("2026-10-18"), 6);
    const list = [
        tx({ date: "2026-10-05", amountMinor: 100 }),   // пн
        tx({ date: "2026-10-12", amountMinor: 300 }),   // пн
        tx({ date: "2026-10-17", amountMinor: 70 }),    // сб
        tx({ date: "2026-10-14", type: "income", amountMinor: 9_999 })
    ];
    const days = weekdayTotals(list, "2026-10-01", "2026-10-31");
    assert.deepEqual(days.map((day) => day.label), ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]);
    assert.equal(days[0].expense, 400);
    assert.equal(days[0].days, 4, "понедельников в октябре 2026: 5, 12, 19, 26");
    assert.equal(days[0].average, 100);
    assert.equal(days[5].expense, 70);
    assert.equal(days[2].expense, 0, "доходы не считаются");
    assert.equal(days.reduce((sum, day) => sum + day.expense, 0), periodTotals(list, "2026-10-01", "2026-10-31").expense);
});

check("средние считаются до сегодняшнего дня: будущие дни текущего месяца не разбавляют среднее", () => {
    assert.deepEqual(statsRange(select("month"), TODAY), { from: "2026-10-01", to: "2026-10-15" });
    assert.deepEqual(statsRange(select("month", "2026-09-10"), TODAY), { from: "2026-09-01", to: "2026-09-30" }, "прошлый месяц — целиком");
    const list = [tx({ date: "2026-10-12", amountMinor: 300 })];
    const range = statsRange(select("month"), TODAY);
    const monday = weekdayTotals(list, range.from, range.to)[0];
    assert.deepEqual([monday.days, monday.average], [2, 150], "1 октября 2026 — четверг: до 15-го понедельников два (5 и 12), среднее 300 / 2");
    const full = weekdayTotals(list, "2026-10-01", "2026-10-31")[0];
    assert.deepEqual([full.days, full.average], [4, 75], "до конца месяца понедельников четыре: среднее занижено");
});

check("крупные траты: по убыванию суммы, новые первыми при равенстве, только расходы периода, с категорией", () => {
    const list = [
        tx({ id: "a", amountMinor: 500, date: "2026-10-02", categoryId: "fun" }), tx({ id: "b", amountMinor: 900, date: "2026-10-03" }),
        tx({ id: "c", amountMinor: 500, date: "2026-10-04" }), tx({ id: "d", amountMinor: 99_999, type: "income" }),
        tx({ id: "e", amountMinor: 99_999, date: "2026-09-01" }), tx({ id: "f", amountMinor: 1, categoryId: "нет" })
    ];
    const top = topExpenses(list, { from: "2026-10-01", to: "2026-10-31" }, categories, 4);
    assert.deepEqual(top.map((item) => item.tx.id), ["b", "c", "a", "f"]);
    assert.equal(top[0].category.name, "Продукты");
    assert.equal(top[3].category, null, "неизвестная категория");
    assert.equal(topExpenses(list, { from: "2026-10-01", to: "2026-10-31" }, categories, 2).length, 2);
});

check("отклонения план/факт совпадают с «Бюджетом»: те же суммы, процент превышения, порядок по превышению", () => {
    const budget = { ...createEmptyBudget("2026-10"), totalLimitMinor: 100_000, limits: [
        { categoryId: "food", kind: "amount", amountMinor: 50_000 }, { categoryId: "fun", kind: "amount", amountMinor: 40_000 }
    ] };
    const list = [tx({ categoryId: "food", amountMinor: 80_000 }), tx({ categoryId: "cafe", amountMinor: 10_000 }), tx({ categoryId: "fun", amountMinor: 10_000 })];
    const result = computeBudget({ budget, txList: list, categoriesById: categories });
    const deviations = buildDeviations(result);
    const food = deviations.rows.find((row) => row.category.id === "food");
    const reference = result.rows.find((row) => row.limit.categoryId === "food");
    assert.deepEqual([food.limit, food.spent, food.diff, food.status], [reference.limitMinor, reference.spent, reference.spent - reference.limitMinor, reference.status]);
    assert.deepEqual([food.spent, food.diff, food.percent], [90_000, 40_000, 80], "продукты с кафе: 90 000 при лимите 50 000 — превышение на 80 %");
    assert.deepEqual(deviations.rows.map((row) => row.category.id), ["food", "fun"], "сначала самое большое превышение");
    assert.equal(deviations.rows[1].diff, -30_000, "в рамках лимита — отрицательное отклонение");
    assert.deepEqual([deviations.total.limit, deviations.total.spent, deviations.total.diff, deviations.total.percent, deviations.total.status], [100_000, 100_000, 0, 0, result.totalStatus]);
    const noTotal = buildDeviations(computeBudget({ budget: { ...budget, totalLimitMinor: null }, txList: [], categoriesById: categories }));
    assert.equal(noTotal.total.limit, 90_000, "без общего лимита плановая сумма — сумма лимитов");
});

check("отклонения считаются для ровно одного календарного месяца", () => {
    assert.deepEqual(singleMonthOf(select("month")), { year: 2026, month: 10 });
    assert.deepEqual(singleMonthOf(select("custom", TODAY, { from: "2026-02-01", to: "2026-02-28" })), { year: 2026, month: 2 });
    assert.equal(singleMonthOf(select("custom", TODAY, { from: "2026-02-01", to: "2026-02-27" })), null);
    assert.equal(singleMonthOf(select("week")), null);
    assert.equal(singleMonthOf(select("year")), null);
    assert.equal(singleMonthOf(select("day")), null);
});

console.log(`\nГотово: ${passed} проверок прошли.`);
