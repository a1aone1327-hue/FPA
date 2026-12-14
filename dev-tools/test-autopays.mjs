/* ==============================
   #Описание
   ============================== */
/*
 * Проверка расчётов автоплатежей без браузера: services/autopays.model.js и его совместимость
 * с проверкой и остатками операций из services/transactions.model.js.
 * Запуск из корня проекта:  node dev-tools/test-autopays.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import {
    MAX_PER_RUN, buildAutopayOperation, computeNextDate, countBackfill, describeFrequency, filterAutopays,
    getAutopayPhase, isDue, listOccurrences, occurrenceAt, operationIdFor, planRun, previewDates,
    resolveNextDate, sortAutopays, summarizeMonth, toStoredAutopay, upcomingPayments, validateAutopayDraft
} from "../js/services/autopays.model.js";
import { computeBalanceDeltas, validateTransaction } from "../js/services/transactions.model.js";
import { describeTransaction } from "../js/sections/transactions/transactions.logic.js";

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
const rule = (extra = {}) => ({
    id: "r1", name: "Аренда", note: "", type: "expense", amountMinor: 3500000, currency: "RUB",
    accountId: "a1", categoryId: "c1", unit: "month", every: 1, startDate: "2026-08-10", endDate: null,
    nextDate: "2026-08-10", lastRunDate: null, generatedCount: 0, status: "active", archived: false, ...extra
});

const accounts = [{ id: "a1", name: "Зарплатный", currency: "RUB", archived: false }, { id: "a2", name: "Старый", currency: "RUB", archived: true }];
const categoriesById = new Map([
    ["c1", { id: "c1", name: "Жильё", type: "expense", archived: false }],
    ["c2", { id: "c2", name: "Зарплата", type: "income", archived: false }],
    ["c3", { id: "c3", name: "Старая", type: "expense", archived: true }]
]);
const draft = (extra = {}) => ({
    name: "Аренда", note: "", type: "expense", amountMinor: 3500000, accountId: "a1", categoryId: "c1",
    unit: "month", every: 1, startDate: "2026-10-10", endDate: null, ...extra
});
const validate = (d, extra = {}) => validateAutopayDraft(d, { accounts, categoriesById, today: TODAY, ...extra });

check("график по месяцам не «съезжает»: 31-е в коротких месяцах уходит на конец месяца и возвращается", () => {
    const r = rule({ startDate: "2026-01-31" });
    const dates = [0, 1, 2, 3, 4].map((i) => occurrenceAt(r, i));
    assert.deepEqual(dates, ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"]);
});

check("график по годам: 29 февраля в невисокосный год — 28-е, в високосный снова 29-е", () => {
    const r = rule({ unit: "year", startDate: "2028-02-29" });
    assert.deepEqual([0, 1, 2, 3, 4].map((i) => occurrenceAt(r, i)), ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
});

check("дни и недели: «каждые 10 дней», «раз в две недели» через границу года", () => {
    assert.equal(occurrenceAt(rule({ unit: "day", every: 10, startDate: "2026-12-25" }), 2), "2027-01-14");
    assert.equal(occurrenceAt(rule({ unit: "week", every: 2, startDate: "2026-10-05" }), 3), "2026-11-16");
});

check("listOccurrences: границы включаются, дата окончания обрезает график, диапазон до начала пуст", () => {
    const r = rule({ startDate: "2026-08-10" });
    assert.deepEqual(listOccurrences(r, "2026-09-10", "2026-11-10"), ["2026-09-10", "2026-10-10", "2026-11-10"]);
    assert.deepEqual(listOccurrences(r, "2026-09-11", "2026-10-09"), []);
    assert.deepEqual(listOccurrences(rule({ endDate: "2026-10-10" }), "2026-08-01", "2027-01-01"), ["2026-08-10", "2026-09-10", "2026-10-10"]);
    assert.deepEqual(listOccurrences(r, "2026-01-01", "2026-08-09"), []);
    assert.deepEqual(listOccurrences(r, "2026-12-01", "2026-11-01"), []);
});

check("listOccurrences: из-за ограничения limit длинный график не повисает", () => {
    const daily = rule({ unit: "day", every: 1, startDate: "2020-01-01" });
    assert.equal(listOccurrences(daily, "2020-01-01", "2030-01-01", { limit: 7 }).length, 7);
});

check("computeNextDate: первый платёж не раньше даты; после окончания графика — null", () => {
    const r = rule({ startDate: "2026-08-10" });
    assert.equal(computeNextDate(r, "2026-10-10"), "2026-10-10");
    assert.equal(computeNextDate(r, "2026-10-11"), "2026-11-10");
    assert.equal(computeNextDate(r, "2026-01-01"), "2026-08-10", "до начала — первый платёж");
    assert.equal(computeNextDate(rule({ endDate: "2026-10-31" }), "2026-10-11"), null);
    assert.equal(computeNextDate(rule({ unit: "century" }), "2026-10-11"), null, "неизвестная единица");
});

check("computeNextDate для месяцев и лет согласован с occurrenceAt на длинных интервалах", () => {
    for (const r of [rule({ startDate: "2024-01-31", every: 3 }), rule({ unit: "year", startDate: "2024-02-29", every: 2 })]) {
        for (const from of ["2024-01-01", "2024-03-01", "2025-02-28", "2026-10-10", "2031-12-31"]) {
            const next = computeNextDate(r, from);
            assert.ok(next >= from, `${next} не раньше ${from}`);
            const index = [...Array(60).keys()].find((i) => occurrenceAt(r, i) === next);
            assert.notEqual(index, undefined, "дата есть в графике");
            if (index > 0) assert.ok(occurrenceAt(r, index - 1) < from, "предыдущий платёж был раньше даты — значит первый подходящий");
        }
    }
});

check("planRun: создаёт платежи от курсора до сегодняшнего дня и двигает курсор", () => {
    const plan = planRun(rule(), TODAY);
    assert.deepEqual(plan.dates, ["2026-08-10", "2026-09-10", "2026-10-10"]);
    assert.equal(plan.nextDate, "2026-11-10");
});

check("planRun: сегодняшний платёж создаётся, завтрашний — нет; курсор в будущем — ничего", () => {
    assert.deepEqual(planRun(rule({ nextDate: "2026-10-10" }), "2026-10-10").dates, ["2026-10-10"]);
    assert.deepEqual(planRun(rule({ nextDate: "2026-10-11" }), "2026-10-10"), { dates: [], nextDate: "2026-10-11" });
});

check("planRun: пауза, архив и завершённый график ничего не создают", () => {
    assert.deepEqual(planRun(rule({ status: "paused" }), TODAY).dates, []);
    assert.deepEqual(planRun(rule({ archived: true }), TODAY).dates, []);
    assert.deepEqual(planRun(rule({ nextDate: null }), TODAY), { dates: [], nextDate: null });
});

check("planRun: дата окончания — последний платёж, после него курсор null", () => {
    const plan = planRun(rule({ endDate: "2026-09-20" }), TODAY);
    assert.deepEqual(plan.dates, ["2026-08-10", "2026-09-10"]);
    assert.equal(plan.nextDate, null);
});

check("planRun: за один проход не больше MAX_PER_RUN, остальное — следующим проходом без пропусков и повторов", () => {
    let r = rule({ unit: "day", startDate: "2026-01-01", nextDate: "2026-01-01" });
    const all = [];
    let passes = 0;
    while (isDue(r, TODAY)) {
        const plan = planRun(r, TODAY);
        assert.ok(plan.dates.length <= MAX_PER_RUN);
        all.push(...plan.dates);
        r = { ...r, nextDate: plan.nextDate };
        passes += 1;
        assert.ok(passes < 20, "цикл должен закончиться");
    }
    assert.equal(all.length, 283, "с 1 января по 10 октября включительно");
    assert.equal(new Set(all).size, all.length, "без повторов");
    assert.equal(all[0], "2026-01-01");
    assert.equal(all.at(-1), TODAY);
    assert.equal(r.nextDate, "2026-10-11");
});

check("повторный проход после обработки не создаёт операций (один раз)", () => {
    const first = planRun(rule(), TODAY);
    const after = { ...rule(), nextDate: first.nextDate };
    assert.deepEqual(planRun(after, TODAY).dates, []);
});

check("operationIdFor: один платёж — один id, разные дни и правила — разные", () => {
    assert.equal(operationIdFor("r1", "2026-10-10"), "ap_r1_20261010");
    assert.equal(operationIdFor("r1", "2026-10-10"), operationIdFor("r1", "2026-10-10"));
    assert.notEqual(operationIdFor("r1", "2026-10-10"), operationIdFor("r1", "2026-11-10"));
    assert.notEqual(operationIdFor("r1", "2026-10-10"), operationIdFor("r2", "2026-10-10"));
});

check("buildAutopayOperation: проходит проверку операции и меняет остаток так же, как обычная", () => {
    const expense = buildAutopayOperation(rule({ note: "за октябрь" }), "2026-10-10");
    assert.equal(expense.autopayId, "r1");
    assert.equal(expense.note, "Аренда · за октябрь");
    assert.deepEqual(validateTransaction(expense, { accounts, categoriesById }), {});
    assert.deepEqual([...computeBalanceDeltas(null, expense)], [["a1", -3500000]]);

    const income = buildAutopayOperation(rule({ type: "income", categoryId: "c2", name: "Зарплата" }), "2026-10-10");
    assert.deepEqual(validateTransaction(income, { accounts, categoriesById }), {});
    assert.deepEqual([...computeBalanceDeltas(null, income)], [["a1", 3500000]]);
});

check("buildAutopayOperation: длинное название и комментарий обрезаются до 200 символов", () => {
    const op = buildAutopayOperation(rule({ name: "н".repeat(60), note: "к".repeat(200) }), "2026-10-10");
    assert.equal(op.note.length, 200);
});

check("фазы: в архиве, завершён, на паузе, действует", () => {
    assert.equal(getAutopayPhase(rule({ archived: true, status: "paused" })), "archived");
    assert.equal(getAutopayPhase(rule({ nextDate: null })), "finished");
    assert.equal(getAutopayPhase(rule({ status: "paused" })), "paused");
    assert.equal(getAutopayPhase(rule()), "active");
});

check("resolveNextDate: график не менялся — курсор остаётся; новая дата окончания его обрезает", () => {
    const prev = rule({ nextDate: "2026-11-10" });
    const same = { unit: "month", every: 1, startDate: "2026-08-10", endDate: null };
    assert.equal(resolveNextDate(prev, same, TODAY), "2026-11-10");
    assert.equal(resolveNextDate(prev, { ...same, endDate: "2026-10-31" }, TODAY), null);
    assert.equal(resolveNextDate(prev, { ...same, endDate: "2027-01-01" }, TODAY), "2026-11-10");
});

check("resolveNextDate: график изменился — считаем от сегодня, прошлое задним числом не создаётся", () => {
    const prev = rule({ nextDate: "2026-11-10" });
    assert.equal(resolveNextDate(prev, { unit: "week", every: 1, startDate: "2026-09-07", endDate: null }, TODAY), "2026-10-12");
    assert.equal(resolveNextDate(prev, { unit: "month", every: 1, startDate: "2026-12-01", endDate: null }, TODAY), "2026-12-01", "начало в будущем");
});

check("resolveNextDate: завершённый график с продлённой датой окончания продолжается с сегодняшнего дня", () => {
    const prev = rule({ nextDate: null, endDate: "2026-09-30" });
    const next = resolveNextDate(prev, { unit: "month", every: 1, startDate: "2026-08-10", endDate: "2027-03-01" }, TODAY);
    assert.equal(next, "2026-10-10");
});

check("подписи периодичности: единственное и множественное число", () => {
    assert.equal(describeFrequency({ unit: "day", every: 1 }), "Каждый день");
    assert.equal(describeFrequency({ unit: "week", every: 1 }), "Каждую неделю");
    assert.equal(describeFrequency({ unit: "week", every: 2 }), "Каждые 2 недели");
    assert.equal(describeFrequency({ unit: "month", every: 3 }), "Каждые 3 месяца");
    assert.equal(describeFrequency({ unit: "month", every: 6 }), "Каждые 6 месяцев");
    assert.equal(describeFrequency({ unit: "day", every: 10 }), "Каждые 10 дней");
    assert.equal(describeFrequency({ unit: "day", every: 21 }), "Каждые 21 день");
    assert.equal(describeFrequency({ unit: "year", every: 2 }), "Каждые 2 года");
    assert.equal(describeFrequency({ unit: "year", every: 5 }), "Каждые 5 лет");
});

check("проверка формы: корректный черновик проходит", () => {
    assert.deepEqual(validate(draft()), {});
    assert.deepEqual(validate(draft({ type: "income", categoryId: "c2", endDate: "2027-10-10" })), {});
});

check("проверка формы: название, сумма, аккаунт, категория", () => {
    assert.ok(validate(draft({ name: "  " })).name);
    assert.ok(validate(draft({ name: "н".repeat(61) })).name);
    assert.ok(validate(draft({ amountMinor: 0 })).amount);
    assert.ok(validate(draft({ amountMinor: null })).amount);
    assert.ok(validate(draft({ accountId: "" })).accountId);
    assert.ok(validate(draft({ accountId: "a2" })).accountId, "архивный аккаунт для нового нельзя");
    assert.ok(validate(draft({ categoryId: "c2" })).categoryId, "категория другого вида");
    assert.ok(validate(draft({ categoryId: "c3" })).categoryId, "категория в архиве");
    assert.ok(validate(draft({ type: "transfer" })).type);
});

check("проверка формы: редактируемому разрешено остаться на архивном аккаунте и архивной категории", () => {
    const editing = rule({ accountId: "a2", categoryId: "c3" });
    const errors = validate(draft({ accountId: "a2", categoryId: "c3" }), { editing });
    assert.equal(errors.accountId, undefined);
    assert.equal(errors.categoryId, undefined);
});

check("проверка формы: периодичность и пределы", () => {
    assert.ok(validate(draft({ unit: "hour" })).unit);
    assert.ok(validate(draft({ every: 0 })).every);
    assert.ok(validate(draft({ every: 1.5 })).every);
    assert.ok(validate(draft({ unit: "week", every: 53 })).every);
    assert.equal(validate(draft({ unit: "week", every: 52 })).every, undefined);
    assert.ok(validate(draft({ unit: "year", every: 11 })).every);
});

check("проверка формы: даты — начало не раньше года назад, окончание не раньше начала", () => {
    assert.ok(validate(draft({ startDate: "" })).startDate);
    assert.ok(validate(draft({ startDate: "2026-02-30" })).startDate);
    assert.equal(validate(draft({ startDate: "2025-10-10" })).startDate, undefined, "ровно год назад — можно");
    assert.ok(validate(draft({ startDate: "2025-10-08" })).startDate, "больше года назад — нельзя");
    assert.ok(validate(draft({ endDate: "2026-10-09" })).endDate);
    assert.equal(validate(draft({ endDate: "2026-10-10" })).endDate, undefined, "окончание в день начала — один платёж");
    const old = rule({ startDate: "2024-01-01" });
    assert.equal(validate(draft({ startDate: "2024-01-01" }), { editing: old }).startDate, undefined, "прежнюю дату начала при правке не трогаем");
});

check("toStoredAutopay: чистит название, пустую дату окончания превращает в null", () => {
    const stored = toStoredAutopay(draft({ name: "  Аренда   квартиры ", endDate: "" }));
    assert.equal(stored.name, "Аренда квартиры");
    assert.equal(stored.endDate, null);
    assert.deepEqual(Object.keys(stored).sort(), ["accountId", "amountMinor", "categoryId", "endDate", "every", "name", "note", "startDate", "type", "unit"]);
});

check("countBackfill и previewDates: сколько создастся сразу и какие платежи дальше", () => {
    assert.equal(countBackfill(draft({ startDate: "2026-08-10" }), TODAY), 3);
    assert.equal(countBackfill(draft({ startDate: "2026-10-11" }), TODAY), 0);
    assert.equal(countBackfill(draft({ startDate: "2026-08-10", endDate: "2026-09-15" }), TODAY), 2);
    assert.deepEqual(previewDates(draft({ startDate: "2026-08-10" }), TODAY), ["2026-10-10", "2026-11-10", "2026-12-10"]);
    assert.deepEqual(previewDates(draft({ startDate: "2026-12-05" }), TODAY, 2), ["2026-12-05", "2027-01-05"]);
    assert.deepEqual(previewDates(draft({ unit: "bad" }), TODAY), []);
});

check("вкладки и поиск", () => {
    const list = [
        rule({ id: "a", name: "Аренда" }),
        rule({ id: "b", name: "Музыка", status: "paused", categoryId: "c1" }),
        rule({ id: "c", name: "Старый кредит", nextDate: null }),
        rule({ id: "d", name: "Спортзал", archived: true })
    ];
    const ctx = { accountsById: new Map([["a1", { name: "Зарплатный" }]]), categoriesById: new Map([["c1", { name: "Жильё" }]]) };
    const ids = (tab, query = "") => filterAutopays(list, { tab, query }, ctx).map((r) => r.id);
    assert.deepEqual(ids("active"), ["a"]);
    assert.deepEqual(ids("paused"), ["b"]);
    assert.deepEqual(ids("archive"), ["c", "d"], "завершённые и архивные вместе");
    assert.deepEqual(ids("active", "аренд"), ["a"]);
    assert.deepEqual(ids("active", "зарплат"), ["a"], "поиск по аккаунту");
    assert.deepEqual(ids("active", "жильё"), ["a"], "поиск по категории");
    assert.deepEqual(ids("active", "нет такого"), []);
});

check("сортировка: ближайший платёж первым, без даты — в конце", () => {
    const list = [
        rule({ id: "late", name: "Б", nextDate: "2026-12-01" }),
        rule({ id: "none", name: "А", nextDate: null }),
        rule({ id: "soon", name: "В", nextDate: "2026-10-11" })
    ];
    assert.deepEqual(sortAutopays(list).map((r) => r.id), ["soon", "late", "none"]);
});

check("upcomingPayments: только действующие, от сегодняшнего дня, по дате; пауза и архив не входят", () => {
    const list = [
        rule({ id: "rent", name: "Аренда", nextDate: "2026-11-10" }),
        rule({ id: "gym", name: "Спортзал", unit: "week", startDate: "2026-10-12", nextDate: "2026-10-12", amountMinor: 100000 }),
        rule({ id: "paused", name: "Пауза", status: "paused", nextDate: "2026-10-15" }),
        rule({ id: "arch", name: "Архив", archived: true, nextDate: "2026-10-15" })
    ];
    const result = upcomingPayments(list, TODAY, { days: 31 });   // 10 октября + 31 день = 10 ноября включительно
    assert.deepEqual(result.map((item) => `${item.date} ${item.rule.id}`), [
        "2026-10-12 gym", "2026-10-19 gym", "2026-10-26 gym", "2026-11-02 gym", "2026-11-09 gym", "2026-11-10 rent"
    ]);
    assert.equal(upcomingPayments(list, TODAY, { days: 31, limit: 2 }).length, 2);
    assert.ok(!upcomingPayments(list, TODAY, { days: 30 }).some((item) => item.rule.id === "rent"), "10 ноября — вне окна в 30 дней");
});

check("upcomingPayments: платежи, которые ещё не стали операциями (курсор в прошлом), считаются от сегодняшнего дня", () => {
    const result = upcomingPayments([rule({ nextDate: "2026-08-10" })], TODAY, { days: 5 });
    assert.deepEqual(result.map((item) => item.date), ["2026-10-10"]);
});

check("summarizeMonth: суммы за месяц по действующим и завершённым; пауза, архив и чужая валюта не входят", () => {
    const list = [
        rule({ id: "rent", amountMinor: 3500000 }),
        rule({ id: "pay", type: "income", categoryId: "c2", amountMinor: 8000000, startDate: "2026-10-05", nextDate: "2026-11-05" }),
        rule({ id: "gym", unit: "week", startDate: "2026-10-05", nextDate: "2026-10-12", amountMinor: 100000 }),
        rule({ id: "paused", status: "paused", amountMinor: 999 }),
        rule({ id: "arch", archived: true, amountMinor: 999 }),
        rule({ id: "usd", currency: "USD", amountMinor: 999 }),
        rule({ id: "done", nextDate: null, endDate: "2026-10-31", amountMinor: 20000 })
    ];
    const october = summarizeMonth(list, { year: 2026, month: 10 }, "RUB");
    // аренда 1 раз, спортзал по понедельникам: 5, 12, 19, 26 — 4 раза, «done» с 10 августа до 31 октября — 1 раз.
    assert.deepEqual(october, { expenseMinor: 3500000 + 4 * 100000 + 20000, incomeMinor: 8000000, count: 1 + 4 + 1 + 1 });
    assert.deepEqual(summarizeMonth(list, { year: 2026, month: 12 }, "RUB"), { expenseMinor: 3500000 + 4 * 100000, incomeMinor: 8000000, count: 1 + 4 + 1 + 0 + 0 });
});

check("в списке «Операций» операция автоплатежа помечена, обычная — нет", () => {
    const ctx = { categoriesById, accountsById: new Map(accounts.map((account) => [account.id, account])) };
    assert.equal(describeTransaction(buildAutopayOperation(rule(), "2026-10-10"), ctx).auto, true);
    const manual = { type: "expense", amountMinor: 100, date: "2026-10-10", accountId: "a1", categoryId: "c1", note: "", tags: [] };
    assert.equal(describeTransaction(manual, ctx).auto, false);
});

console.log(`\nГотово: ${passed} проверок прошли.`);
