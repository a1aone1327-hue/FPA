/* ==============================
   #Описание
   ============================== */
/*
 * Проверка без браузера: деньги и даты (utils), модели аккаунтов и операций (services)
 * и логика интерфейса раздела «Операции» (sections/transactions/transactions.logic.js).
 * Запуск из корня проекта:  node dev-tools/test-transactions.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import { MAX_MINOR, formatAmount, formatMoney, minorToInput, parseMoneyToMinor } from "../js/utils/money.js";
import {
    buildMonthGrid, formatDayHeading, formatDayLong, formatMonthTitle, getWeekdayLabels,
    monthRange, parseDateString, shiftMonth, toDateString
} from "../js/utils/dates.js";
import { ACCOUNT_COLORS, ACCOUNT_ICONS, getActiveAccounts, getTotalBalance, validateAccountDraft } from "../js/services/accounts.model.js";
import {
    applyFilters, breakdownByCategory, buildDayTotals, computeBalanceDeltas, groupByDay,
    normalizeTags, summarize, toStoredTransaction, validateTransaction
} from "../js/services/transactions.model.js";
import { createDefaultBaseCategories, mergeCategories } from "../js/services/categories.model.js";
import {
    DEFAULT_FILTERS, VIEWS, describeTransaction, getAccountOptions, getCategoryOptions, getDefaultDate,
    getWriteErrorMessage, hasActiveFilters, loadViewPreference, saveViewPreference
} from "../js/sections/transactions/transactions.logic.js";

/* ==============================
   #Проверки
   ============================== */
let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}
const parse = (text, options) => parseMoneyToMinor(text, options);

check("деньги: разбор записей, привычных людям", () => {
    assert.deepEqual(parse("1 234,56"), { ok: true, value: 123456 });
    assert.deepEqual(parse("1234.5"), { ok: true, value: 123450 });
    assert.deepEqual(parse("1.234,56"), { ok: true, value: 123456 });
    assert.deepEqual(parse("1,234.56"), { ok: true, value: 123456 });
    assert.deepEqual(parse("500"), { ok: true, value: 50000 });
    assert.deepEqual(parse(",5"), { ok: true, value: 50 });
    assert.equal(parse("19,99").value, 1999);
    assert.equal(parse("1.234.567").value, 123456700);
    assert.equal(parse("1\u00a0000").value, 100000, "неразрывный пробел");
});
check("деньги: неверный ввод отклоняется с понятным текстом", () => {
    for (const text of ["", "abc", "1,234", "1,2,3", "1.23.4", "0", "1e5", "--5", ",", "12 руб"]) {
        const result = parse(text);
        assert.equal(result.ok, false, `«${text}»`);
        assert.ok(result.error.length > 5);
    }
    assert.equal(parse("-5").ok, false);
    assert.equal(parse("10000000000").ok, false, "больше предела");
    assert.equal(parse(String(MAX_MINOR / 100)).ok, true);
});
check("деньги: отрицательные и нулевые значения по разрешению", () => {
    assert.equal(parse("-5", { allowNegative: true }).value, -500);
    assert.equal(parse("−5", { allowNegative: true }).value, -500, "настоящий минус");
    assert.equal(parse("0", { allowZero: true }).value, 0);
});
check("деньги: вывод и обратное преобразование", () => {
    assert.equal(formatAmount(123456), "1\u00a0234,56");
    assert.equal(formatAmount(100000), "1\u00a0000");
    assert.equal(formatAmount(-5), "\u22120,05");
    assert.equal(formatAmount(500, { signed: true }), "+5");
    assert.equal(formatAmount(0, { signed: true }), "0");
    assert.equal(formatMoney(123456), "1\u00a0234,56\u00a0₽");
    assert.equal(formatMoney(100, "XYZ"), "1\u00a0XYZ");
    for (const minor of [1, 99, 100, 123456, 100000000]) assert.equal(parse(minorToInput(minor)).value, minor);
});
check("даты: разбор и проверка существования", () => {
    assert.equal(parseDateString("2026-02-30"), null);
    assert.ok(parseDateString("2028-02-29"));
    assert.equal(parseDateString("2026-2-8"), null);
    assert.equal(parseDateString(""), null);
    assert.equal(toDateString(new Date(2026, 9, 5)), "2026-10-05");
});
check("даты: месяцы и сдвиг", () => {
    assert.deepEqual(monthRange(2026, 2), { from: "2026-02-01", to: "2026-02-28" });
    assert.equal(monthRange(2028, 2).to, "2028-02-29");
    assert.deepEqual(shiftMonth({ year: 2026, month: 1 }, -1), { year: 2025, month: 12 });
    assert.deepEqual(shiftMonth({ year: 2026, month: 12 }, 1), { year: 2027, month: 1 });
    assert.deepEqual(shiftMonth({ year: 2026, month: 3 }, -15), { year: 2024, month: 12 });
    assert.equal(formatMonthTitle(2026, 10), "Октябрь 2026");
});
check("даты: подписи дней", () => {
    assert.equal(formatDayHeading("2026-10-10", "2026-10-10"), "Сегодня");
    assert.equal(formatDayHeading("2026-10-09", "2026-10-10"), "Вчера");
    assert.equal(formatDayHeading("2026-09-30", "2026-10-01"), "Вчера", "через границу месяца");
    assert.equal(formatDayLong("2026-10-05", 2026), "5 октября, пн");
    assert.equal(formatDayLong("2025-01-02", 2026), "2 января 2025, чт");
    assert.deepEqual(getWeekdayLabels(1), ["пн", "вт", "ср", "чт", "пт", "сб", "вс"]);
    assert.equal(getWeekdayLabels(0)[0], "вс");
});
check("даты: сетка календаря", () => {
    const october = buildMonthGrid(2026, 10, 1);
    assert.equal(october.length, 5);
    assert.ok(october.every((week) => week.length === 7));
    assert.equal(october[0][0].date, "2026-09-28");
    assert.equal(october[4][6].date, "2026-11-01");
    assert.equal(october.flat().filter((cell) => cell.inMonth).length, 31);
    assert.equal(buildMonthGrid(2026, 10, 0)[0][0].date, "2026-09-27");
    assert.equal(buildMonthGrid(2026, 2, 1).length, 5, "февраль 2026 начинается с воскресенья");
    assert.equal(buildMonthGrid(2027, 2, 1).length, 4, "февраль 2027: ровно четыре недели");
});

/* ==============================
   #Аккаунты
   ============================== */
const accounts = [
    { id: "a1", name: "Наличные", icon: "💵", color: ACCOUNT_COLORS[3], currency: "RUB", archived: false, balanceMinor: 100000, initialBalanceMinor: 100000 },
    { id: "a2", name: "Зарплатный", icon: "🏦", color: ACCOUNT_COLORS[5], currency: "RUB", archived: false, balanceMinor: 250000, initialBalanceMinor: 0 },
    { id: "a3", name: "Старый", icon: "💰", color: ACCOUNT_COLORS[0], currency: "RUB", archived: true, balanceMinor: 500, initialBalanceMinor: 0 },
    { id: "a4", name: "Доллары", icon: "💰", color: ACCOUNT_COLORS[1], currency: "USD", archived: false, balanceMinor: 1000, initialBalanceMinor: 0 }
];

check("аккаунты: проверка черновика", () => {
    const ok = { name: "Накопления", icon: ACCOUNT_ICONS[7], color: ACCOUNT_COLORS[4], initialBalanceMinor: 0 };
    assert.deepEqual(validateAccountDraft(ok, accounts), {});
    assert.ok(validateAccountDraft({ ...ok, name: " " }, accounts).name);
    assert.ok(validateAccountDraft({ ...ok, name: "наличные" }, accounts).name, "дубль без учёта регистра");
    assert.ok(validateAccountDraft({ ...ok, name: "старый" }, accounts).name, "дубль среди архивных");
    assert.deepEqual(validateAccountDraft({ ...ok, name: "Наличные" }, accounts, { editingId: "a1" }), {}, "себя не считаем дублем");
    assert.ok(validateAccountDraft({ ...ok, icon: "x" }, accounts).icon);
    assert.ok(validateAccountDraft({ ...ok, color: "#000000" }, accounts).color);
    assert.ok(validateAccountDraft({ ...ok, initialBalanceMinor: 1.5 }, accounts).initialBalance);
    assert.deepEqual(validateAccountDraft({ ...ok, initialBalanceMinor: -5000 }, accounts), {}, "отрицательный остаток допустим (долг)");
});
check("аккаунты: активные и общий остаток по валюте", () => {
    assert.deepEqual(getActiveAccounts(accounts).map((a) => a.id), ["a1", "a2", "a4"]);
    assert.equal(getTotalBalance(accounts, "RUB"), 350000, "архивный не считается");
    assert.equal(getTotalBalance(accounts, "USD"), 1000);
});

/* ==============================
   #Операции
   ============================== */
const categories = mergeCategories({ base: createDefaultBaseCategories(), user: [], hiddenIds: ["base-expense-cafe"] });
const categoriesById = new Map(categories.map((c) => [c.id, c]));
const ctx = { accounts, categoriesById };
const expense = { type: "expense", amountMinor: 45000, date: "2026-10-05", accountId: "a1", categoryId: "base-expense-food", note: "Магазин", tags: "еда" };

check("теги: нормализация", () => {
    assert.deepEqual(normalizeTags("#еда, отпуск  работа;еда"), ["еда", "отпуск", "работа"]);
    assert.deepEqual(normalizeTags(["#а", "а", "Б"]), ["а", "Б"]);
    assert.equal(normalizeTags("я".repeat(40))[0].length, 24);
    assert.deepEqual(normalizeTags(""), []);
});
check("операция: корректные расход, доход и перевод", () => {
    assert.deepEqual(validateTransaction(expense, ctx), {});
    assert.deepEqual(validateTransaction({ ...expense, type: "income", categoryId: "base-income-salary" }, ctx), {});
    assert.deepEqual(validateTransaction({ type: "transfer", amountMinor: 100, date: "2026-10-05", fromAccountId: "a1", toAccountId: "a2" }, ctx), {});
});
check("операция: сумма, дата, аккаунт", () => {
    assert.ok(validateTransaction({ ...expense, amountMinor: 0 }, ctx).amount);
    assert.ok(validateTransaction({ ...expense, amountMinor: null }, ctx).amount);
    assert.ok(validateTransaction({ ...expense, amountMinor: 1.5 }, ctx).amount);
    assert.ok(validateTransaction({ ...expense, amountMinor: MAX_MINOR + 1 }, ctx).amount);
    assert.ok(validateTransaction({ ...expense, date: "2026-02-30" }, ctx).date);
    assert.ok(validateTransaction({ ...expense, accountId: "нет" }, ctx).accountId);
    assert.ok(validateTransaction({ ...expense, accountId: "a3" }, ctx).accountId, "новая операция в архивный аккаунт");
    assert.deepEqual(validateTransaction({ ...expense, accountId: "a3" }, { ...ctx, editing: { accountId: "a3" } }), {}, "редактируемая может остаться в архивном");
});
check("операция: категория", () => {
    assert.ok(validateTransaction({ ...expense, categoryId: "" }, ctx).categoryId);
    assert.ok(validateTransaction({ ...expense, categoryId: "base-income-salary" }, ctx).categoryId, "другого вида");
    assert.ok(validateTransaction({ ...expense, categoryId: "base-expense-cafe" }, ctx).categoryId, "скрытая");
    assert.deepEqual(validateTransaction({ ...expense, categoryId: "base-expense-cafe" }, { ...ctx, editing: { categoryId: "base-expense-cafe" } }), {});
});
check("операция: переводы", () => {
    const transfer = { type: "transfer", amountMinor: 100, date: "2026-10-05", fromAccountId: "a1", toAccountId: "a1" };
    assert.ok(validateTransaction(transfer, ctx).toAccountId, "тот же аккаунт");
    assert.ok(validateTransaction({ ...transfer, toAccountId: "a4" }, ctx).toAccountId, "разные валюты");
    assert.ok(validateTransaction({ ...transfer, fromAccountId: "" }, ctx).fromAccountId);
    assert.ok(validateTransaction({ ...transfer, toAccountId: "a3" }, ctx).toAccountId, "в архивный нельзя");
});
check("операция: комментарий и теги", () => {
    assert.ok(validateTransaction({ ...expense, note: "я".repeat(201) }, ctx).note);
    assert.ok(validateTransaction({ ...expense, tags: "а б в г д е" }, ctx).tags);
    assert.deepEqual(validateTransaction({ ...expense, tags: "а б в г д" }, ctx), {});
});
check("операция: что сохраняется", () => {
    const stored = toStoredTransaction({ ...expense, fromAccountId: "лишнее", note: "  Магазин " }, "RUB");
    assert.deepEqual(stored, { type: "expense", amountMinor: 45000, currency: "RUB", date: "2026-10-05", note: "Магазин", tags: ["еда"], accountId: "a1", categoryId: "base-expense-food" });
    const transfer = toStoredTransaction({ type: "transfer", amountMinor: 100, date: "2026-10-05", fromAccountId: "a1", toAccountId: "a2", accountId: "лишнее", categoryId: "лишнее" }, "RUB");
    assert.ok(!("accountId" in transfer) && !("categoryId" in transfer));
    assert.equal(transfer.fromAccountId, "a1");
});

check("остатки: создание, удаление, правка", () => {
    const e = { type: "expense", amountMinor: 500, accountId: "a1" };
    const i = { type: "income", amountMinor: 700, accountId: "a1" };
    const t = { type: "transfer", amountMinor: 300, fromAccountId: "a1", toAccountId: "a2" };
    assert.deepEqual([...computeBalanceDeltas(null, e)], [["a1", -500]]);
    assert.deepEqual([...computeBalanceDeltas(null, i)], [["a1", 700]]);
    assert.deepEqual([...computeBalanceDeltas(null, t)], [["a1", -300], ["a2", 300]]);
    assert.deepEqual([...computeBalanceDeltas(e, null)], [["a1", 500]], "удаление возвращает деньги");
    assert.deepEqual([...computeBalanceDeltas(e, { ...e, amountMinor: 800 })], [["a1", -300]]);
    assert.deepEqual([...computeBalanceDeltas(e, { ...e, accountId: "a2" })].sort(), [["a1", 500], ["a2", -500]]);
    assert.deepEqual([...computeBalanceDeltas(e, i)], [["a1", 1200]], "расход стал доходом");
    assert.deepEqual([...computeBalanceDeltas(e, { ...e })], [], "без изменений — пусто");
    assert.deepEqual([...computeBalanceDeltas(t, { ...t, toAccountId: "a1" })].sort(), [["a1", 300], ["a2", -300]], "перевод стал «сам себе»: старый эффект отменён, нового нет");
});
check("остатки: цепочка операций даёт тот же итог, что и пересчёт с нуля", () => {
    let balances = new Map([["a1", 0], ["a2", 0]]);
    const apply = (deltas) => deltas.forEach((v, id) => balances.set(id, (balances.get(id) ?? 0) + v));
    const history = [];
    const add = (tx) => { history.push(tx); apply(computeBalanceDeltas(null, tx)); };
    add({ type: "income", amountMinor: 10000, accountId: "a1" });
    add({ type: "expense", amountMinor: 2500, accountId: "a1" });
    add({ type: "transfer", amountMinor: 3000, fromAccountId: "a1", toAccountId: "a2" });
    const edited = { ...history[1], amountMinor: 4000, accountId: "a2" };
    apply(computeBalanceDeltas(history[1], edited)); history[1] = edited;
    apply(computeBalanceDeltas(history[0], null)); history.splice(0, 1);
    const fresh = new Map([["a1", 0], ["a2", 0]]);
    for (const tx of history) computeBalanceDeltas(null, tx).forEach((v, id) => fresh.set(id, fresh.get(id) + v));
    assert.deepEqual([...balances].sort(), [...fresh].sort());
});

const txs = [
    { id: "t1", type: "expense", amountMinor: 45000, date: "2026-10-05", accountId: "a1", categoryId: "base-expense-food", note: "Магазин у дома", tags: ["еда"], createdAtMs: 2 },
    { id: "t2", type: "expense", amountMinor: 12000, date: "2026-10-05", accountId: "a2", categoryId: "base-expense-transport-taxi", note: "", tags: [], createdAtMs: 3 },
    { id: "t3", type: "income", amountMinor: 300000, date: "2026-10-01", accountId: "a2", categoryId: "base-income-salary", note: "Аванс", tags: [], createdAtMs: 1 },
    { id: "t4", type: "transfer", amountMinor: 50000, date: "2026-10-07", fromAccountId: "a2", toAccountId: "a1", note: "", tags: [], createdAtMs: 4 },
    { id: "t5", type: "expense", amountMinor: 8000, date: "2026-10-07", accountId: "a1", categoryId: "base-expense-transport-fuel", note: "Бензин", tags: ["авто"], createdAtMs: 5 },
    { id: "t6", type: "expense", amountMinor: 1000, date: "2026-10-07", accountId: "a1", categoryId: "удалённая", note: "", tags: [], createdAtMs: 6 }
];
const accountsById = new Map(accounts.map((a) => [a.id, a]));
const fctx = { categoriesById, accountsById };

check("итоги: переводы не считаются доходом и расходом", () => {
    assert.deepEqual(summarize(txs), { income: 300000, expense: 66000, net: 234000, count: 6 });
    assert.deepEqual(summarize([]), { income: 0, expense: 0, net: 0, count: 0 });
});
check("по дням: новые сверху, внутри дня новые сверху", () => {
    const days = groupByDay(txs);
    assert.deepEqual(days.map((d) => d.date), ["2026-10-07", "2026-10-05", "2026-10-01"]);
    assert.deepEqual(days[0].items.map((t) => t.id), ["t6", "t5", "t4"]);
    assert.equal(days[1].net, -57000);
});
check("календарь: суммы по дням", () => {
    const totals = buildDayTotals(txs);
    assert.deepEqual(totals.get("2026-10-05"), { income: 0, expense: 57000, count: 2 });
    assert.deepEqual(totals.get("2026-10-07"), { income: 0, expense: 9000, count: 3 });
    assert.equal(totals.get("2026-10-02"), undefined);
});
check("фильтры: вид, аккаунт, категория с подкатегориями, поиск", () => {
    const f = (filters) => applyFilters(txs, { type: "all", accountId: "", categoryId: "", query: "", ...filters }, fctx).map((t) => t.id);
    assert.deepEqual(f({}), ["t1", "t2", "t3", "t4", "t5", "t6"]);
    assert.deepEqual(f({ type: "income" }), ["t3"]);
    assert.deepEqual(f({ type: "transfer" }), ["t4"]);
    assert.deepEqual(f({ accountId: "a1" }), ["t1", "t4", "t5", "t6"], "перевод виден у обоих аккаунтов");
    assert.deepEqual(f({ categoryId: "base-expense-transport" }), ["t2", "t5"], "основная захватывает подкатегории");
    assert.deepEqual(f({ categoryId: "base-expense-transport-taxi" }), ["t2"]);
    assert.deepEqual(f({ query: "  БЕНЗИН " }), ["t5"], "без учёта регистра");
    assert.deepEqual(f({ query: "авто" }), ["t5"], "по тегу");
    assert.deepEqual(f({ query: "продукты" }), ["t1"], "по названию категории");
    assert.deepEqual(f({ query: "зарплатный" }), ["t2", "t3", "t4"], "по названию аккаунта");
    assert.deepEqual(f({ query: "ничего нет" }), []);
});
check("по категориям: подкатегории входят в основную, доли, «Без категории»", () => {
    const result = breakdownByCategory(txs, "expense", categoriesById);
    assert.equal(result.total, 66000);
    assert.deepEqual(result.rows.map((r) => r.id), ["base-expense-food", "base-expense-transport", "none"]);
    const transport = result.rows[1];
    assert.equal(transport.amount, 20000);
    assert.deepEqual(transport.children.map((c) => c.id), ["base-expense-transport-taxi", "base-expense-transport-fuel"]);
    assert.equal(result.rows[2].category, null);
    assert.ok(Math.abs(result.rows.reduce((sum, r) => sum + r.share, 0) - 1) < 1e-9);
    assert.equal(breakdownByCategory(txs, "income", categoriesById).total, 300000);
    assert.deepEqual(breakdownByCategory([], "expense", categoriesById), { total: 0, rows: [] });
});

/* ==============================
   #Интерфейс раздела «Операции»
   ============================== */
const fakeStorage = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }; };

check("виды показа: список, календарь, по категориям", () => {
    assert.deepEqual(VIEWS.map((view) => view.id), ["list", "calendar", "categories"]);
});
check("вид показа запоминается, мусор и недоступное хранилище не ломают", () => {
    const storage = fakeStorage();
    assert.equal(loadViewPreference(storage), "list");
    saveViewPreference("calendar", storage);
    assert.equal(loadViewPreference(storage), "calendar");
    storage.setItem("fpa:transactions:view", "что-то другое");
    assert.equal(loadViewPreference(storage), "list");
    const broken = { getItem() { throw new Error("запрещено"); }, setItem() { throw new Error("запрещено"); } };
    assert.equal(loadViewPreference(broken), "list");
    assert.doesNotThrow(() => saveViewPreference("calendar", broken));
});
check("фильтры: что считается включённым", () => {
    assert.equal(hasActiveFilters(DEFAULT_FILTERS), false);
    assert.equal(hasActiveFilters({ ...DEFAULT_FILTERS, type: "income" }), true);
    assert.equal(hasActiveFilters({ ...DEFAULT_FILTERS, query: "  " }), false, "пробелы — не фильтр");
    assert.equal(hasActiveFilters({ ...DEFAULT_FILTERS, accountId: "a1" }), true);
});
check("дата новой операции", () => {
    assert.equal(getDefaultDate({ year: 2026, month: 10 }, "2026-10-11"), "2026-10-11");
    assert.equal(getDefaultDate({ year: 2026, month: 9 }, "2026-10-11"), "2026-09-01", "другой месяц — первое число");
    assert.equal(getDefaultDate({ year: 2026, month: 9 }, "2026-10-11", "2026-09-17"), "2026-09-17", "выбранный день важнее");
});
check("варианты категорий в форме: подкатегории с отступом, архивная остаётся с пометкой", () => {
    const tree = [{ id: "p", icon: "🚌", name: "Транспорт", children: [{ id: "c", icon: "🚕", name: "Такси" }] }];
    const options = getCategoryOptions(tree);
    assert.deepEqual(options.map((o) => o.id), ["p", "c"]);
    assert.ok(options[1].label.startsWith("\u00a0"));
    const withArchived = getCategoryOptions(tree, { id: "x", icon: "🎁", name: "Старая", archived: true });
    assert.ok(withArchived.at(-1).label.endsWith("(в архиве)"));
    assert.ok(getCategoryOptions(tree, { id: "y", icon: "🎁", name: "Скрытая", hidden: true }).at(-1).label.endsWith("(скрыта)"));
    assert.equal(getCategoryOptions(tree, { id: "p", icon: "🚌", name: "Транспорт" }).length, 2, "уже есть — не дублируем");
});
check("варианты аккаунтов в форме: архивный только если уже выбран", () => {
    assert.deepEqual(getAccountOptions(accounts).map((o) => o.id), ["a1", "a2", "a4"]);
    assert.deepEqual(getAccountOptions(accounts, ["a3"]).map((o) => o.id), ["a1", "a2", "a3", "a4"]);
    assert.ok(getAccountOptions(accounts, ["a3"]).find((o) => o.id === "a3").label.endsWith("(в архиве)"));
});
check("строка списка: расход, доход, перевод, неизвестная категория", () => {
    const info = (tx) => describeTransaction(tx, { categoriesById, accountsById });
    const expenseInfo = info(txs[0]);
    assert.equal(expenseInfo.title, "Продукты");
    assert.equal(expenseInfo.subtitle, "Наличные · Магазин у дома · #еда");
    assert.equal(expenseInfo.amountText, "\u2212450");
    assert.equal(expenseInfo.kind, "expense");
    assert.equal(info(txs[2]).amountText, "+3\u00a0000");
    const transferInfo = info(txs[3]);
    assert.equal(transferInfo.title, "Перевод");
    assert.equal(transferInfo.subtitle, "Зарплатный → Наличные");
    assert.equal(transferInfo.amountText, "500");
    assert.equal(transferInfo.color, null);
    const unknown = info(txs[5]);
    assert.equal(unknown.title, "Без категории");
    assert.equal(info({ ...txs[0], accountId: "нет" }).subtitle.startsWith("аккаунт удалён"), true);
});
check("тексты ошибок записи", () => {
    assert.match(getWriteErrorMessage({ code: "permission-denied" }), /правила/);
    assert.match(getWriteErrorMessage({ code: "not-found" }), /удалена/);
    assert.match(getWriteErrorMessage({ code: "unavailable" }), /соединения/);
    assert.match(getWriteErrorMessage(new Error("x")), /Не удалось/);
});

console.log(`\nПройдено проверок: ${passed}`);
