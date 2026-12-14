/* ==============================
   #Описание
   ============================== */
/*
 * Проверка расчётов целей без браузера: services/goals.model.js, операции-взносы в
 * services/transactions.model.js и новые функции дат из utils/dates.js.
 * Запуск из корня проекта:  node dev-tools/test-goals.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import { addDays, daysBetween } from "../js/utils/dates.js";
import {
    GOAL_COLORS, GOAL_ICONS, computeStatus, filterGoals, forecastCompletion, getGoalPhase, getProgress,
    planVerdict, requiredPerMonth, sortGoals, summarizeGoals, validateGoalDraft, validateMove
} from "../js/services/goals.model.js";
import { applyFilters, computeBalanceDeltas, computeGoalDeltas, getTxTypeTitle, isGoalType, summarize } from "../js/services/transactions.model.js";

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
const goal = (extra = {}) => ({ id: "g1", name: "Отпуск", note: "", icon: "✈️", color: GOAL_COLORS[5], currency: "RUB", targetMinor: 100500, savedMinor: 30000, deadline: null, status: "active", archived: false, achievedAt: null, ...extra });
const op = (date, amountMinor, type = "goal_in") => ({ type, date, amountMinor, goalId: "g1", accountId: "a1" });

check("даты: сдвиг и разница дней не зависят от перехода на летнее время", () => {
    assert.equal(addDays("2026-10-10", 50), "2026-11-29");
    assert.equal(addDays("2026-03-01", -1), "2026-02-28");
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(daysBetween("2026-03-28", "2026-03-30"), 2, "через смену времени в Европе");
    assert.equal(daysBetween("2026-10-24", "2026-10-26"), 2);
    assert.equal(daysBetween("2026-10-10", "2026-10-10"), 0);
    assert.equal(daysBetween("2026-10-10", "2026-10-01"), -9);
});
check("состояние цели и доля накопленного", () => {
    assert.equal(computeStatus(99, 100), "active");
    assert.equal(computeStatus(100, 100), "achieved");
    assert.equal(computeStatus(150, 100), "achieved");
    assert.equal(getGoalPhase(goal(), TODAY), "active");
    assert.equal(getGoalPhase(goal({ status: "achieved" }), TODAY), "achieved");
    assert.equal(getGoalPhase(goal({ deadline: "2026-10-09" }), TODAY), "overdue");
    assert.equal(getGoalPhase(goal({ deadline: "2026-10-10" }), TODAY), "active", "срок сегодня — ещё не прошёл");
    assert.equal(getGoalPhase(goal({ status: "achieved", deadline: "2026-01-01" }), TODAY), "achieved", "достигнутая не «просрочена»");
    assert.deepEqual(getProgress(goal({ targetMinor: 1000, savedMinor: 255 })), { ratio: 0.255, percent: 25 });
    assert.equal(getProgress(goal({ targetMinor: 1000, savedMinor: 5000 })).percent, 100, "сверху обрезается");
    assert.equal(getProgress(goal({ targetMinor: 1000, savedMinor: 999 })).percent, 99, "99,9 % — ещё не 100");
});
check("сколько откладывать в месяц", () => {
    const monthly = requiredPerMonth(goal({ targetMinor: 120000, savedMinor: 0, deadline: "2027-04-10" }), TODAY);
    assert.ok(monthly > 19900 && monthly < 20200, String(monthly));
    assert.equal(requiredPerMonth(goal({ targetMinor: 120000, savedMinor: 0, deadline: "2026-10-20" }), TODAY), 120000, "меньше месяца — вся сумма");
    assert.equal(requiredPerMonth(goal({ deadline: "2026-10-10" }), TODAY), 70500, "срок сегодня");
    assert.equal(requiredPerMonth(goal(), TODAY), null, "без срока");
    assert.equal(requiredPerMonth(goal({ deadline: "2026-10-01" }), TODAY), null, "срок прошёл");
    assert.equal(requiredPerMonth(goal({ deadline: "2027-01-01", savedMinor: 100500 }), TODAY), null, "уже накоплено");
});
check("прогноз: темп по операциям, окно и возраст цели", () => {
    const ops = [op("2026-10-01", 10000), op("2026-10-05", 20000)];
    const forecast = forecastCompletion(goal(), ops, TODAY, "2026-09-20");
    assert.deepEqual(forecast, { date: "2026-11-29", days: 50 });
    assert.equal(forecastCompletion(goal(), [], TODAY), null, "нет взносов");
    assert.equal(forecastCompletion(goal(), [op("2026-10-02", 5000, "goal_out")], TODAY), null, "темп отрицательный");
    assert.equal(forecastCompletion(goal({ savedMinor: 100500 }), ops, TODAY), null, "цель достигнута");
    assert.equal(forecastCompletion(goal(), [op("2026-04-01", 99999)], TODAY), null, "старше 90 дней не учитываются");
    assert.equal(forecastCompletion(goal(), [op("2026-10-11", 99999)], TODAY), null, "будущие не учитываются");
    const withdrawal = forecastCompletion(goal(), [...ops, op("2026-10-06", 10000, "goal_out")], TODAY, "2026-09-20");
    assert.ok(withdrawal.days > forecast.days, "снятие замедляет");
    const tiny = forecastCompletion(goal({ targetMinor: 99999999999 }), [op("2026-10-09", 1)], TODAY, "2026-10-09");
    assert.equal(tiny, null, "дальше десяти лет — не показываем");
});
check("прогноз у новой цели считается по её возрасту (не меньше недели)", () => {
    const fresh = forecastCompletion(goal({ savedMinor: 7000, targetMinor: 14000 }), [op("2026-10-10", 7000)], TODAY, "2026-10-10");
    assert.deepEqual(fresh, { date: "2026-10-17", days: 7 }, "7000 за 7 дней — по 1000 в день");
});
check("итог плана: успеваем, не успеваем, срок прошёл, нет данных", () => {
    const ops = [op("2026-10-01", 10000), op("2026-10-05", 20000)];
    const created = "2026-09-20";
    assert.equal(planVerdict(goal({ status: "achieved" }), ops, TODAY, created).state, "achieved");
    assert.equal(planVerdict(goal({ deadline: "2026-10-01" }), ops, TODAY, created).state, "overdue");
    assert.equal(planVerdict(goal({ deadline: "2026-12-31" }), ops, TODAY, created).state, "on-track");
    const behind = planVerdict(goal({ deadline: "2026-11-10" }), ops, TODAY, created);
    assert.equal(behind.state, "behind");
    assert.equal(behind.delayDays, 19);
    assert.equal(planVerdict(goal(), ops, TODAY, created).state, "forecast");
    assert.equal(planVerdict(goal({ deadline: "2026-12-31" }), [], TODAY, created).state, "no-pace");
});

const goals = [goal({ id: "g1" }), goal({ id: "g2", name: "Машина", archived: true })];
const draft = { name: "Ноутбук", note: "", targetMinor: 50000, deadline: "2026-12-01", icon: GOAL_ICONS[5], color: GOAL_COLORS[0] };
check("проверка цели: название, сумма, значок, цвет", () => {
    assert.deepEqual(validateGoalDraft(draft, goals, { today: TODAY }), {});
    assert.ok(validateGoalDraft({ ...draft, name: " " }, goals, { today: TODAY }).name);
    assert.ok(validateGoalDraft({ ...draft, name: "я".repeat(61) }, goals, { today: TODAY }).name);
    assert.ok(validateGoalDraft({ ...draft, name: "отпуск" }, goals, { today: TODAY }).name, "дубль без учёта регистра");
    assert.ok(validateGoalDraft({ ...draft, name: "машина" }, goals, { today: TODAY }).name, "дубль среди архивных");
    assert.deepEqual(validateGoalDraft({ ...draft, name: "Отпуск" }, goals, { today: TODAY, editingId: "g1" }), {}, "себя не считаем дублем");
    for (const targetMinor of [0, -5, 1.5, null]) assert.ok(validateGoalDraft({ ...draft, targetMinor }, goals, { today: TODAY }).target, String(targetMinor));
    assert.ok(validateGoalDraft({ ...draft, icon: "x" }, goals, { today: TODAY }).icon);
    assert.ok(validateGoalDraft({ ...draft, color: "#000000" }, goals, { today: TODAY }).color);
    assert.ok(validateGoalDraft({ ...draft, note: "я".repeat(201) }, goals, { today: TODAY }).note);
});
check("проверка цели: срок", () => {
    assert.deepEqual(validateGoalDraft({ ...draft, deadline: null }, goals, { today: TODAY }), {});
    assert.deepEqual(validateGoalDraft({ ...draft, deadline: TODAY }, goals, { today: TODAY }), {}, "сегодня можно");
    assert.ok(validateGoalDraft({ ...draft, deadline: "2026-10-09" }, goals, { today: TODAY }).deadline);
    assert.ok(validateGoalDraft({ ...draft, deadline: "2026-02-30" }, goals, { today: TODAY }).deadline);
    assert.deepEqual(validateGoalDraft({ ...draft, deadline: "2026-09-01" }, goals, { today: TODAY, keepDeadline: "2026-09-01" }), {}, "прежний срок можно оставить");
});

const accountsById = new Map([
    ["a1", { id: "a1", name: "Наличные", currency: "RUB", archived: false, balanceMinor: 50000 }],
    ["a2", { id: "a2", name: "Старый", currency: "RUB", archived: true, balanceMinor: 99999 }],
    ["a3", { id: "a3", name: "Доллары", currency: "USD", archived: false, balanceMinor: 99999 }]
]);
const ctx = { goal: goal(), accountsById };   // накоплено 300, нужно 1005: осталось 705
check("взнос: сумма, остаток до цели, деньги на аккаунте", () => {
    const move = { kind: "in", amountMinor: 10000, accountId: "a1", date: TODAY };
    assert.deepEqual(validateMove(move, ctx), {});
    assert.ok(validateMove({ ...move, amountMinor: 0 }, ctx).amount);
    assert.match(validateMove({ ...move, amountMinor: 70501 }, ctx).amount, /До цели осталось 705/);
    assert.deepEqual(validateMove({ ...move, amountMinor: 70500 }, { ...ctx, goal: goal({ savedMinor: 30000 }), accountsById: new Map([["a1", { ...accountsById.get("a1"), balanceMinor: 80000 }]]) }), {}, "ровно до цели");
    assert.match(validateMove({ ...move, amountMinor: 50001 }, ctx).amount, /На аккаунте только 500/);
    assert.match(validateMove(move, { ...ctx, goal: goal({ savedMinor: 100500, status: "achieved" }) }).amount, /уже достигнута/);
    assert.match(validateMove(move, { ...ctx, goal: goal({ archived: true }) }).amount, /архиве/);
});
check("взнос и снятие: аккаунт и дата", () => {
    const move = { kind: "in", amountMinor: 100, accountId: "a1", date: TODAY };
    assert.ok(validateMove({ ...move, accountId: "a2" }, ctx).accountId, "архивный");
    assert.ok(validateMove({ ...move, accountId: "a3" }, ctx).accountId, "другая валюта");
    assert.ok(validateMove({ ...move, accountId: "нет" }, ctx).accountId);
    assert.ok(validateMove({ ...move, date: "2026-02-30" }, ctx).date);
});
check("снятие: не больше накопленного, на аккаунте денег не требуется", () => {
    const move = { kind: "out", amountMinor: 30000, accountId: "a1", date: TODAY };
    assert.deepEqual(validateMove(move, ctx), {});
    assert.match(validateMove({ ...move, amountMinor: 30001 }, ctx).amount, /На цели накоплено только 300/);
    assert.deepEqual(validateMove(move, { ...ctx, accountsById: new Map([["a1", { ...accountsById.get("a1"), balanceMinor: 0 }]]) }), {});
});

check("операции-взносы: остатки аккаунтов и накопленное на цели", () => {
    const deposit = { type: "goal_in", amountMinor: 5000, accountId: "a1", goalId: "g1" };
    const withdrawal = { type: "goal_out", amountMinor: 2000, accountId: "a1", goalId: "g1" };
    assert.deepEqual([...computeBalanceDeltas(null, deposit)], [["a1", -5000]]);
    assert.deepEqual([...computeBalanceDeltas(null, withdrawal)], [["a1", 2000]]);
    assert.deepEqual([...computeGoalDeltas(null, deposit)], [["g1", 5000]]);
    assert.deepEqual([...computeGoalDeltas(null, withdrawal)], [["g1", -2000]]);
    assert.deepEqual([...computeBalanceDeltas(deposit, null)], [["a1", 5000]], "удаление взноса возвращает деньги на аккаунт");
    assert.deepEqual([...computeGoalDeltas(deposit, null)], [["g1", -5000]], "и убирает их с цели");
    assert.deepEqual([...computeGoalDeltas(deposit, { ...deposit, amountMinor: 8000 })], [["g1", 3000]]);
    assert.deepEqual([...computeGoalDeltas({ type: "expense", amountMinor: 5, accountId: "a1" }, null)], [], "обычная операция цели не трогает");
});
check("операции-взносы: не доход и не расход, свои названия, фильтр «В цели»", () => {
    assert.equal(isGoalType("goal_in"), true);
    assert.equal(isGoalType("transfer"), false);
    assert.equal(getTxTypeTitle("goal_in"), "Взнос в цель");
    assert.equal(getTxTypeTitle("goal_out"), "Снятие с цели");
    const list = [
        { id: "1", type: "goal_in", amountMinor: 5000, date: TODAY, accountId: "a1", goalId: "g1", note: "", tags: [] },
        { id: "2", type: "expense", amountMinor: 700, date: TODAY, accountId: "a1", categoryId: "c", note: "", tags: [] }
    ];
    assert.deepEqual(summarize(list), { income: 0, expense: 700, net: -700, count: 2 }, "взнос в расходы не входит");
    const context = { categoriesById: new Map(), accountsById: new Map([["a1", { name: "Наличные" }]]), goalsById: new Map([["g1", { name: "Отпуск" }]]) };
    const filter = (filters) => applyFilters(list, { type: "all", accountId: "", categoryId: "", query: "", ...filters }, context).map((t) => t.id);
    assert.deepEqual(filter({ type: "goal" }), ["1"]);
    assert.deepEqual(filter({ type: "expense" }), ["2"]);
    assert.deepEqual(filter({ query: "отпуск" }), ["1"], "поиск по названию цели");
});

const list = [
    goal({ id: "a", name: "Бета", targetMinor: 1000, savedMinor: 500, deadline: "2027-01-01", createdAtMs: 2 }),
    goal({ id: "b", name: "Альфа", targetMinor: 1000, savedMinor: 900, deadline: null, createdAtMs: 3 }),
    goal({ id: "c", name: "Гамма", targetMinor: 1000, savedMinor: 1000, status: "achieved", deadline: "2026-11-01", createdAtMs: 1 }),
    goal({ id: "d", name: "Дельта", targetMinor: 1000, savedMinor: 100, archived: true, note: "на машину", createdAtMs: 4 })
];
check("список: вкладки, поиск, сортировка", () => {
    const ids = (tab, query = "") => filterGoals(list, { tab, query }).map((g) => g.id);
    assert.deepEqual(ids("active"), ["a", "b"]);
    assert.deepEqual(ids("achieved"), ["c"]);
    assert.deepEqual(ids("archived"), ["d"]);
    assert.deepEqual(ids("active", "  АЛЬФА "), ["b"]);
    assert.deepEqual(ids("archived", "машин"), ["d"], "поиск по описанию");
    assert.deepEqual(sortGoals(list, "progress").map((g) => g.id), ["c", "b", "a", "d"]);
    assert.deepEqual(sortGoals(list, "deadline").map((g) => g.id), ["c", "a", "b", "d"], "без срока в конце");
    assert.deepEqual(sortGoals(list, "name").map((g) => g.name), ["Альфа", "Бета", "Гамма", "Дельта"]);
    assert.deepEqual(sortGoals(list, "created").map((g) => g.id), ["d", "b", "a", "c"]);
    assert.deepEqual(list.map((g) => g.id), ["a", "b", "c", "d"], "исходный список не меняется");
});
check("итоги по целям: архивные не считаются", () => {
    const summary = summarizeGoals(list, TODAY);
    assert.equal(summary.count, 3);
    assert.equal(summary.achieved, 1);
    assert.equal(summary.savedTotal, 500 + 900 + 1000);
    assert.equal(summary.targetTotal, 3000);
    assert.equal(summary.percent, 80);
    assert.ok(summary.perMonthTotal > 0, "для цели «Бета» со сроком нужна сумма в месяц");
    assert.deepEqual(summarizeGoals([], TODAY), { count: 0, achieved: 0, savedTotal: 0, targetTotal: 0, percent: 0, perMonthTotal: 0 });
});

console.log(`\nПройдено проверок: ${passed}`);
