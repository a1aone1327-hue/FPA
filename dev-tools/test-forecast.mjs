/* ==============================
   #Описание
   ============================== */
/*
 * Проверка расчётов прогноза без браузера: services/forecast.model.js и components/line-chart.js (шкала оси).
 * Эталоны посчитаны вручную. Запуск из корня проекта:  node dev-tools/test-forecast.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import {
    HISTORY_MONTHS, averageMonthly, categoryAverages, compareScenario, fixedEvents, historyRange, isOrdinary, runForecast, simulate, validateScenario
} from "../js/services/forecast.model.js";
import { initialState, scheduleWithDates } from "../js/services/credits.model.js";
import { niceScale } from "../js/components/line-chart.js";

/* ==============================
   #Проверки
   ============================== */
let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

const TODAY = "2026-10-15";   // четверг; горизонт на 3 месяца — до 31 января 2027
let counter = 0;
const tx = (extra) => ({ id: `t${++counter}`, type: "expense", amountMinor: 10_000, date: "2026-09-10", accountId: "a1", categoryId: "food", ...extra });
const rule = (extra) => ({
    id: "r1", name: "Аренда", type: "expense", amountMinor: 1_000_000, currency: "RUB", unit: "month", every: 1, startDate: "2026-09-05",
    endDate: null, nextDate: "2026-11-05", status: "active", archived: false, ...extra
});
const creditTerms = { principalMinor: 120_000_000, rateBp: 1200, termMonths: 12, paymentType: "annuity", firstPaymentDate: "2026-10-20" };
const credit = (extra = {}, terms = creditTerms) => ({ id: "k1", name: "Автокредит", currency: "RUB", archived: false, ...terms, ...initialState(terms), ...extra });
const NO_VARIABLE = { expenseMinor: 0, incomeMinor: 0 };

check("история — три полных месяца перед текущим, через границу года", () => {
    assert.equal(HISTORY_MONTHS, 3);
    assert.deepEqual(historyRange("2026-10-15"), { from: "2026-07-01", to: "2026-09-30" });
    assert.deepEqual(historyRange("2027-01-10"), { from: "2026-10-01", to: "2026-12-31" });
    assert.deepEqual(historyRange("2026-03-01"), { from: "2025-12-01", to: "2026-02-28" });
});

check("обычная операция: доход или расход без автоплатежа и кредита", () => {
    assert.equal(isOrdinary(tx({})), true);
    assert.equal(isOrdinary(tx({ type: "income" })), true);
    assert.equal(isOrdinary(tx({ autopayId: "r1" })), false);
    assert.equal(isOrdinary(tx({ creditId: "k1" })), false);
    assert.equal(isOrdinary(tx({ type: "transfer" })), false);
    assert.equal(isOrdinary(tx({ type: "debt_out" })), false);
});

check("средний темп: делится на три месяца; операции автоплатежей и кредитов, переводы и чужие месяцы не входят", () => {
    const list = [
        tx({ date: "2026-07-10", amountMinor: 3_000_000 }), tx({ date: "2026-08-10", amountMinor: 6_000_000 }), tx({ date: "2026-09-10", amountMinor: 9_000_000 }),
        tx({ date: "2026-09-12", type: "income", amountMinor: 30_000_000 }),
        tx({ date: "2026-08-05", amountMinor: 1_000_000, autopayId: "r1" }), tx({ date: "2026-08-20", amountMinor: 2_000_000, creditId: "k1" }),
        tx({ date: "2026-08-21", type: "transfer", amountMinor: 999_999 }),
        tx({ date: "2026-10-01", amountMinor: 50_000_000 }),           // текущий месяц не входит
        tx({ date: "2026-06-30", amountMinor: 50_000_000 })            // раньше трёх месяцев не входит
    ];
    assert.deepEqual(averageMonthly(list, TODAY), { expenseMinor: 6_000_000, incomeMinor: 10_000_000, months: 3 });
});

check("средний темп при короткой истории: делится на число месяцев с первой операции; нет истории — нули", () => {
    const fromAugust = [tx({ date: "2026-08-10", amountMinor: 6_000_000 }), tx({ date: "2026-09-10", amountMinor: 9_000_000 })];
    assert.deepEqual(averageMonthly(fromAugust, TODAY), { expenseMinor: 7_500_000, incomeMinor: 0, months: 2 });
    const septemberOnly = [tx({ date: "2026-09-10", amountMinor: 9_000_000 })];
    assert.equal(averageMonthly(septemberOnly, TODAY).months, 1);
    assert.equal(averageMonthly(septemberOnly, TODAY).expenseMinor, 9_000_000);
    assert.deepEqual(averageMonthly([], TODAY), { expenseMinor: 0, incomeMinor: 0, months: 0 });
    assert.deepEqual(averageMonthly([tx({ date: "2026-10-05" })], TODAY), { expenseMinor: 0, incomeMinor: 0, months: 0 }, "только текущий месяц — истории нет");
});

check("средние по категориям: подкатегории в родителя, по убыванию, без операций автоплатежей", () => {
    const categories = new Map([
        ["food", { id: "food", name: "Продукты", icon: "🛒" }],
        ["cafe", { id: "cafe", name: "Кафе", icon: "🍽️", parentId: "food" }],
        ["fun", { id: "fun", name: "Досуг", icon: "🎬" }]
    ]);
    const list = [
        tx({ date: "2026-08-10", categoryId: "food", amountMinor: 3_000_000 }), tx({ date: "2026-09-10", categoryId: "cafe", amountMinor: 3_000_000 }),
        tx({ date: "2026-07-10", categoryId: "fun", amountMinor: 1_500_000 }), tx({ date: "2026-07-11", categoryId: "fun", amountMinor: 9_000_000, autopayId: "r1" }),
        tx({ date: "2026-07-12", categoryId: "нет", amountMinor: 300_000 })
    ];
    const result = categoryAverages(list, TODAY, categories);
    assert.deepEqual(result.map((item) => [item.id, item.avgMinor]), [["food", 2_000_000], ["fun", 500_000], ["_none", 100_000]]);
    assert.deepEqual(categoryAverages([], TODAY, categories), []);
});

check("точные события: автоплатежи с курсора, конец графика, пауза и архив не входят", () => {
    const events = fixedEvents({
        autopays: [
            rule(),
            rule({ id: "i", name: "Зарплата", type: "income", amountMinor: 5_000_000, startDate: "2026-10-01", nextDate: "2026-11-01" }),
            rule({ id: "p", name: "Пауза", status: "paused" }), rule({ id: "a", name: "Архив", archived: true }),
            rule({ id: "e", name: "Закончится", endDate: "2026-11-30" })
        ],
        credits: [], from: "2026-10-16", to: "2027-01-31"
    });
    assert.deepEqual(events.filter((event) => event.title === "Аренда").map((event) => [event.date, event.amountMinor]), [["2026-11-05", -1_000_000], ["2026-12-05", -1_000_000], ["2027-01-05", -1_000_000]]);
    assert.deepEqual(events.filter((event) => event.title === "Зарплата").map((event) => event.date), ["2026-11-01", "2026-12-01", "2027-01-01"]);
    assert.equal(events.filter((event) => event.title === "Зарплата")[0].amountMinor, 5_000_000, "доход — плюс");
    assert.deepEqual(events.filter((event) => event.title === "Закончится").map((event) => event.date), ["2026-11-05"], "после даты окончания платежей нет");
    assert.ok(!events.some((event) => ["Пауза", "Архив"].includes(event.title)));
    assert.deepEqual(events.map((event) => event.date), [...events.map((event) => event.date)].sort(), "по дате");
});

check("точные события: платежи по кредиту по графику; просроченный — на первый день; закрытый и архивный не входят", () => {
    const events = fixedEvents({ autopays: [], credits: [credit()], from: "2026-10-16", to: "2027-01-31" });
    const rows = scheduleWithDates(credit());
    assert.deepEqual(events.map((event) => event.date), ["2026-10-20", "2026-11-20", "2026-12-20", "2027-01-20"]);
    assert.deepEqual(events.map((event) => event.amountMinor), rows.slice(0, 4).map((row) => -row.paymentMinor));
    assert.ok(events.every((event) => event.kind === "credit"));

    const overdueTerms = { ...creditTerms, firstPaymentDate: "2026-10-01" };
    const overdue = fixedEvents({ autopays: [], credits: [credit({}, overdueTerms)], from: "2026-10-16", to: "2027-01-31" });
    assert.equal(overdue[0].date, "2026-10-16", "просроченный платёж № 1 — на первый день прогноза");
    assert.deepEqual(overdue.map((event) => event.date), ["2026-10-16", "2026-11-01", "2026-12-01", "2027-01-01"]);
    assert.equal(fixedEvents({ autopays: [], credits: [credit({ status: "closed", balanceMinor: 0 }), credit({ archived: true })], from: "2026-10-16", to: "2027-01-31" }).length, 0);
});

check("симуляция без фона: остаток по месяцам совпадает с ручным расчётом", () => {
    const events = fixedEvents({
        autopays: [rule(), rule({ id: "i", name: "Зарплата", type: "income", amountMinor: 5_000_000, startDate: "2026-10-01", nextDate: "2026-11-01" })],
        credits: [], from: "2026-10-16", to: "2027-01-31"
    });
    const result = simulate({ startBalance: 10_000_000, today: TODAY, months: 3, events, variable: NO_VARIABLE });
    assert.deepEqual(result.months.map((month) => [month.key, month.income, month.expense, month.net, month.endBalance]), [
        ["2026-10", 0, 0, 0, 10_000_000],
        ["2026-11", 5_000_000, 1_000_000, 4_000_000, 14_000_000],
        ["2026-12", 5_000_000, 1_000_000, 4_000_000, 18_000_000],
        ["2027-01", 5_000_000, 1_000_000, 4_000_000, 22_000_000]
    ]);
    assert.equal(result.endBalance, 22_000_000);
    assert.equal(result.points.length, 16 + 30 + 31 + 31, "по точке на каждый день: с 16 октября по 31 января");
    assert.equal(result.points[0].date, "2026-10-16");
    assert.equal(result.points.at(-1).date, "2027-01-31");
    assert.equal(result.gap, null);
});

check("фон делится по дням так, что за полный месяц набегает ровно заданная сумма; в первом месяце — только оставшиеся дни", () => {
    const monthly = 3_000_000;
    const result = simulate({ startBalance: 0, today: TODAY, months: 3, events: [], variable: { expenseMinor: monthly, incomeMinor: 1_000_001 } });
    const [october, november, december, january] = result.months;
    assert.equal(november.variableExpense, monthly);
    assert.equal(december.variableExpense, monthly);
    assert.equal(january.variableExpense, monthly);
    assert.equal(october.variableExpense, monthly - Math.round((monthly * 15) / 31), "с 16 по 31 октября: 16 дней из 31");
    assert.equal(november.income, 1_000_001, "нечётная сумма тоже не теряет копеек");
    assert.equal(result.endBalance, result.months.reduce((sum, month) => sum + month.net, 0));
});

check("кассовый разрыв: первый день, когда остаток ниже порога; минимальный остаток; порог меняет результат", () => {
    const events = fixedEvents({ autopays: [rule({ amountMinor: 3_000_000 }), rule({ id: "i", name: "Зарплата", type: "income", amountMinor: 9_000_000, startDate: "2026-10-01", nextDate: "2026-11-20" })], credits: [], from: "2026-10-16", to: "2027-01-31" });
    const run = (threshold) => simulate({ startBalance: 1_000_000, today: TODAY, months: 3, events, variable: NO_VARIABLE, threshold });
    const base = run(0);
    assert.deepEqual(base.gap, { date: "2026-11-05", balance: -2_000_000, shortfall: 2_000_000 });
    assert.deepEqual(base.min, { date: "2026-11-05", balance: -2_000_000 });
    assert.deepEqual(run(500_000).gap, { date: "2026-11-05", balance: -2_000_000, shortfall: 2_500_000 }, "порог выше — недостача больше");
    assert.deepEqual(run(1_500_000).gap, { date: "2026-10-16", balance: 1_000_000, shortfall: 500_000 }, "остаток ниже порога уже с первого дня");
    assert.equal(simulate({ startBalance: 50_000_000, today: TODAY, months: 3, events, variable: NO_VARIABLE }).gap, null);
});

check("прогноз целиком: просроченный кредит списывается в первый день, фон берётся из истории, операции автоплатежей не удваиваются", () => {
    const history = [
        tx({ date: "2026-07-10", amountMinor: 3_000_000 }), tx({ date: "2026-08-10", amountMinor: 3_000_000 }), tx({ date: "2026-09-10", amountMinor: 3_000_000 }),
        tx({ date: "2026-09-05", amountMinor: 1_000_000, autopayId: "r1" })      // уже учтена точным автоплатежом: фон её не повторяет
    ];
    const overdueCredit = credit({}, { ...creditTerms, firstPaymentDate: "2026-10-01" });
    const result = runForecast({ today: TODAY, startBalance: 100_000_000, months: 3, autopays: [rule()], credits: [overdueCredit], txList: history });
    assert.equal(result.assumptions.variable.expenseMinor, 3_000_000, "обычные 9 000 000 за три месяца");
    assert.equal(result.assumptions.historyMonths, 3);
    assert.equal(result.assumptions.fixedCount, 3 + 4);
    const creditTotal = scheduleWithDates(overdueCredit).slice(0, 4).reduce((sum, row) => sum + row.paymentMinor, 0);
    const octoberFixed = result.months[0].fixedExpense;
    assert.equal(octoberFixed, scheduleWithDates(overdueCredit)[0].paymentMinor, "в октябре — только просроченный платёж № 1");
    assert.equal(result.months.reduce((sum, month) => sum + month.fixedExpense, 0), creditTotal + 3 * 1_000_000);
});

check("сценарий «сократить категорию»: ровно на сумму сокращения в каждом полном месяце, эффект на конец горизонта", () => {
    const history = [tx({ date: "2026-07-10", amountMinor: 9_000_000 }), tx({ date: "2026-08-10", amountMinor: 9_000_000 }), tx({ date: "2026-09-10", amountMinor: 9_000_000 })];
    const params = { today: TODAY, startBalance: 10_000_000, months: 3, autopays: [], credits: [], txList: history };
    const base = runForecast(params);
    const scenario = runForecast({ ...params, reductionMinor: 1_000_000 });
    for (let index = 1; index <= 3; index += 1) {
        assert.equal(base.months[index].variableExpense - scenario.months[index].variableExpense, 1_000_000, base.months[index].key);
    }
    const compare = compareScenario(base, scenario);
    assert.ok(compare.endDelta > 3_000_000 && compare.endDelta < 4_000_000, "три полных месяца и часть октября");
    assert.equal(compare.endDelta, scenario.endBalance - base.endBalance);
    assert.equal(compare.resolved, false, "разрыва не было — и нечего устранять");
});

check("сценарий устраняет кассовый разрыв, когда экономии хватает; сокращение больше расходов не уходит в минус", () => {
    const history = [tx({ date: "2026-07-10", amountMinor: 3_000_000 }), tx({ date: "2026-08-10", amountMinor: 3_000_000 }), tx({ date: "2026-09-10", amountMinor: 3_000_000 })];
    const params = { today: TODAY, startBalance: 2_000_000, months: 3, autopays: [], credits: [], txList: history };
    const base = runForecast(params);
    assert.ok(base.gap, "при 3 000 000 в месяц и остатке 2 000 000 деньги кончаются");
    const scenario = runForecast({ ...params, reductionMinor: 3_000_000 });
    assert.equal(scenario.assumptions.variable.expenseMinor, 0, "сократили на всё — расходов нет");
    assert.equal(scenario.gap, null);
    const compare = compareScenario(base, scenario);
    assert.equal(compare.resolved, true);
    assert.deepEqual([compare.gapBefore.date, compare.gapAfter], [base.gap.date, null]);
    assert.equal(runForecast({ ...params, reductionMinor: 99_000_000 }).assumptions.variable.expenseMinor, 0, "не уходит в минус");
});

check("проверка сценария: категория и процент; сумма сокращения от среднего по категории", () => {
    const categories = [{ id: "food", name: "Продукты", avgMinor: 4_000_000 }, { id: "fun", name: "Досуг", avgMinor: 1_000_001 }];
    assert.deepEqual(validateScenario({ categoryId: "food", percent: 20 }, categories), { errors: {}, reductionMinor: 800_000 });
    assert.equal(validateScenario({ categoryId: "fun", percent: 50 }, categories).reductionMinor, 500_001, "округление до копейки");
    assert.equal(validateScenario({ categoryId: "food", percent: 100 }, categories).reductionMinor, 4_000_000);
    assert.ok(validateScenario({ categoryId: "нет", percent: 20 }, categories).errors.categoryId);
    for (const percent of [0, 101, 12.5, null, NaN]) assert.ok(validateScenario({ categoryId: "food", percent }, categories).errors.percent, String(percent));
    assert.equal(validateScenario({ categoryId: "food", percent: 0 }, categories).reductionMinor, 0);
});

check("шкала оси графика: круглые шаги, ноль внутри диапазона, отрицательные значения", () => {
    assert.deepEqual(niceScale(0, 1_000_000, 4), { min: 0, max: 1_000_000, step: 200_000 });
    assert.deepEqual(niceScale(0, 100, 4), { min: 0, max: 100, step: 20 });
    const mixed = niceScale(-2_000_000, 22_000_000, 4);
    assert.ok(mixed.min <= -2_000_000 && mixed.max >= 22_000_000);
    assert.ok(mixed.min % mixed.step === 0 && mixed.max % mixed.step === 0, "границы кратны шагу");
    assert.ok(mixed.min < 0 && mixed.max > 0 && Math.abs(mixed.min) % mixed.step === 0, "ноль лежит на отметке");
    const flat = niceScale(500, 500, 4);
    assert.ok(flat.max > flat.min, "одно значение не даёт пустой шкалы");
    assert.deepEqual(niceScale(0, 0, 4).max > 0, true);
    for (const [a, b] of [[-7_300_000, 1_234_567], [0, 99], [-50, -10], [3_500_000, 3_600_000]]) {
        const scale = niceScale(a, b, 4);
        assert.ok(scale.min <= a && scale.max >= b && scale.step > 0, `${a}..${b}`);
    }
});

console.log(`\nГотово: ${passed} проверок прошли.`);
