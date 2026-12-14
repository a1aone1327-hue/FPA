/* ==============================
   #Описание
   ============================== */
/*
 * Проверка расчётов долгов между людьми без браузера: services/debts.model.js
 * и операции debt_in / debt_out из services/transactions.model.js.
 * Запуск из корня проекта:  node dev-tools/test-debts.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import {
    applyRepayment, filterDebts, getOverdueDays, getRepaidPercent, openingType, repaymentType, snapshotState,
    sortDebts, summarizeDebts, toStoredDebt, validateDebtDraft
} from "../js/services/debts.model.js";
import { applyFilters, computeBalanceDeltas, getTxTypeTitle, isDebtType, summarize } from "../js/services/transactions.model.js";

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
const debt = (extra = {}) => ({
    id: "d1", direction: "lent", person: "Иван", note: "", currency: "RUB", principalMinor: 1_000_000, balanceMinor: 1_000_000, repaidMinor: 0,
    startDate: "2026-09-01", dueDate: null, status: "active", archived: false, tracked: true, accountId: "a1", lastPaymentId: null,
    openingTransactionId: "t1", createdAtMs: 1, ...extra
});
const accounts = [{ id: "a1", archived: false }, { id: "a2", archived: true }];
const draft = (extra = {}) => ({ direction: "lent", person: "Иван", note: "", principalMinor: 1_000_000, startDate: "2026-10-01", dueDate: "", tracked: true, accountId: "a1", ...extra });
const validate = (d, extra = {}) => validateDebtDraft(d, { accounts, today: TODAY, ...extra });

check("виды операций: выдал — деньги ушли, взял — пришли; возврат — наоборот", () => {
    assert.equal(openingType("lent"), "debt_out");
    assert.equal(openingType("borrowed"), "debt_in");
    assert.equal(repaymentType("lent"), "debt_in");
    assert.equal(repaymentType("borrowed"), "debt_out");
});

check("частичное погашение уменьшает остаток, возвращённое растёт, долг остаётся действующим", () => {
    const { next, payment } = applyRepayment(debt(), 300_000);
    assert.deepEqual(next, { balanceMinor: 700_000, repaidMinor: 300_000, status: "active" });
    assert.deepEqual(payment, { kind: "repay", amountMinor: 300_000 });
});

check("цепочка частичных погашений закрывает долг ровно; всегда остаток + возвращённое = сумма", () => {
    let state = debt();
    for (const amount of [300_000, 250_000, 1, 449_999]) {
        const { next } = applyRepayment(state, amount);
        state = { ...state, ...next };
        assert.equal(state.balanceMinor + state.repaidMinor, state.principalMinor);
    }
    assert.equal(state.balanceMinor, 0);
    assert.equal(state.status, "closed");
    assert.equal(state.repaidMinor, 1_000_000);
});

check("нельзя вернуть больше остатка, ноль, дробь и по закрытому долгу", () => {
    assert.throws(() => applyRepayment(debt(), 1_000_001));
    assert.throws(() => applyRepayment(debt(), 0));
    assert.throws(() => applyRepayment(debt(), -5));
    assert.throws(() => applyRepayment(debt(), 1.5));
    assert.throws(() => applyRepayment(debt({ status: "closed", balanceMinor: 0, repaidMinor: 1_000_000 }), 1), /закрыт/);
});

check("снимок состояния «до» возвращает долг после погашения", () => {
    const before = snapshotState(debt({ balanceMinor: 700_000, repaidMinor: 300_000, lastPaymentId: "p1" }));
    const state = debt({ balanceMinor: 700_000, repaidMinor: 300_000, lastPaymentId: "p1" });
    const paid = { ...state, ...applyRepayment(state, 700_000).next, lastPaymentId: "p2" };
    assert.equal(paid.status, "closed");
    assert.deepEqual(snapshotState({ ...paid, ...before }), before);
});

check("просрочка: срок «до» включительно; без срока и у закрытого долга её нет", () => {
    const withDue = (dueDate, extra) => debt({ dueDate, ...extra });
    assert.equal(getOverdueDays(withDue("2026-10-10"), TODAY), 0, "в день срока ещё не просрочка");
    assert.equal(getOverdueDays(withDue("2026-10-07"), TODAY), 3);
    assert.equal(getOverdueDays(withDue(null), TODAY), 0);
    assert.equal(getOverdueDays(withDue("2026-01-01", { status: "closed" }), TODAY), 0);
});

check("доля возвращённого", () => {
    assert.equal(getRepaidPercent(debt()), 0);
    assert.equal(getRepaidPercent(debt({ repaidMinor: 250_000 })), 25);
    assert.equal(getRepaidPercent(debt({ repaidMinor: 1_000_000 })), 100);
});

check("проверка формы: корректный черновик проходит, в том числе без учёта денег на аккаунте", () => {
    assert.deepEqual(validate(draft()), {});
    assert.deepEqual(validate(draft({ tracked: false, accountId: "" })), {});
    assert.deepEqual(validate(draft({ dueDate: "2026-12-01", direction: "borrowed" })), {});
});

check("проверка формы: имя, вид, сумма, дата, срок, аккаунт", () => {
    assert.ok(validate(draft({ person: " " })).person);
    assert.ok(validate(draft({ person: "и".repeat(61) })).person);
    assert.ok(validate(draft({ direction: "gift" })).direction);
    assert.ok(validate(draft({ principalMinor: 0 })).principal);
    assert.ok(validate(draft({ principalMinor: null })).principal);
    assert.ok(validate(draft({ startDate: "" })).startDate);
    assert.ok(validate(draft({ startDate: "2026-10-11" })).startDate, "в будущем нельзя");
    assert.ok(validate(draft({ startDate: "2010-01-01" })).startDate);
    assert.ok(validate(draft({ dueDate: "2026-09-30" })).dueDate, "срок раньше даты долга");
    assert.equal(validate(draft({ dueDate: "2026-10-01" })).dueDate, undefined, "срок в день долга можно");
    assert.ok(validate(draft({ dueDate: "2026-02-30" })).dueDate);
    assert.ok(validate(draft({ accountId: "" })).accountId, "при учёте денег нужен аккаунт");
    assert.ok(validate(draft({ accountId: "a2" })).accountId, "архивный нельзя");
    assert.ok(validate(draft({ note: "н".repeat(201) })).note);
});

check("правка: проверяются только имя, комментарий и срок; сумма и дата не проверяются и не сохраняются", () => {
    const editing = debt({ startDate: "2026-09-01" });
    assert.deepEqual(validate(draft({ principalMinor: 0, startDate: "", accountId: "" }), { editing }), {});
    assert.ok(validate(draft({ person: "" }), { editing }).person);
    assert.ok(validate(draft({ dueDate: "2026-08-31" }), { editing }).dueDate, "срок сверяется с прежней датой долга");
    assert.deepEqual(Object.keys(toStoredDebt(draft({ principalMinor: 5 }), { editing })).sort(), ["dueDate", "note", "person"]);
});

check("toStoredDebt: новый долг получает начальное состояние; без учёта денег аккаунта нет", () => {
    const stored = toStoredDebt(draft({ person: "  Иван   Петров ", dueDate: "" }));
    assert.equal(stored.person, "Иван Петров");
    assert.equal(stored.dueDate, null);
    assert.equal(stored.balanceMinor, stored.principalMinor);
    assert.equal(stored.repaidMinor, 0);
    assert.equal(stored.status, "active");
    assert.equal(stored.lastPaymentId, null);
    assert.equal(stored.accountId, "a1");
    const loose = toStoredDebt(draft({ tracked: false, accountId: "a1" }));
    assert.equal(loose.tracked, false);
    assert.equal(loose.accountId, null);
});

check("вкладки, поиск и порядок: просроченные выше, затем по сроку, без срока ниже; закрытые — новые сверху", () => {
    const list = [
        debt({ id: "none", person: "Без срока", createdAtMs: 1 }),
        debt({ id: "late", person: "Поздний", dueDate: "2026-12-01", createdAtMs: 2 }),
        debt({ id: "over", person: "Просрочен", dueDate: "2026-10-01", createdAtMs: 3 }),
        debt({ id: "soon", person: "Скоро", dueDate: "2026-10-20", createdAtMs: 4 }),
        debt({ id: "old", person: "Закрыт", status: "closed", balanceMinor: 0, repaidMinor: 1_000_000, createdAtMs: 5 }),
        debt({ id: "arch", person: "Архивный", archived: true, createdAtMs: 6 })
    ];
    assert.deepEqual(sortDebts(filterDebts(list, { tab: "active" }), TODAY).map((item) => item.id), ["over", "soon", "late", "none"]);
    assert.deepEqual(sortDebts(filterDebts(list, { tab: "closed" }), TODAY).map((item) => item.id), ["arch", "old"]);
    assert.deepEqual(filterDebts(list, { tab: "active", query: "СКОРО" }).map((item) => item.id), ["soon"]);
    assert.deepEqual(filterDebts([debt({ note: "на отпуск" })], { tab: "active", query: "отпуск" }).length, 1, "поиск по комментарию");
});

check("итоги: мне должны, я должен, просрочено; закрытые, архивные и чужая валюта не входят", () => {
    const list = [
        debt({ id: "a", direction: "lent", balanceMinor: 700_000 }),
        debt({ id: "b", direction: "lent", balanceMinor: 100_000, dueDate: "2026-10-01" }),
        debt({ id: "c", direction: "borrowed", balanceMinor: 400_000, dueDate: "2026-10-05" }),
        debt({ id: "d", direction: "borrowed", balanceMinor: 50_000, dueDate: "2026-12-01" }),
        debt({ id: "e", status: "closed", balanceMinor: 0 }),
        debt({ id: "f", archived: true }),
        debt({ id: "g", currency: "USD" })
    ];
    assert.deepEqual(summarizeDebts(list, TODAY, "RUB"), { lentMinor: 800_000, borrowedMinor: 450_000, overdueCount: 2, overdueMinor: 500_000, count: 4 });
});

/* --- операции debt_in / debt_out --- */
const ops = {
    out: { id: "o1", type: "debt_out", amountMinor: 500_000, accountId: "a1", debtId: "d1", date: "2026-10-01", note: "", tags: [] },
    in: { id: "o2", type: "debt_in", amountMinor: 200_000, accountId: "a1", debtId: "d1", date: "2026-10-02", note: "", tags: [] }
};

check("операции долгов меняют остаток аккаунта: debt_out уменьшает, debt_in увеличивает; удаление возвращает", () => {
    assert.deepEqual([...computeBalanceDeltas(null, ops.out)], [["a1", -500_000]]);
    assert.deepEqual([...computeBalanceDeltas(null, ops.in)], [["a1", 200_000]]);
    assert.deepEqual([...computeBalanceDeltas(ops.out, null)], [["a1", 500_000]]);
    assert.deepEqual([...computeBalanceDeltas(ops.in, null)], [["a1", -200_000]]);
});

check("операции долгов не входят в доходы и расходы месяца", () => {
    const list = [ops.out, ops.in, { type: "income", amountMinor: 1_000 }, { type: "expense", amountMinor: 400 }];
    assert.deepEqual(summarize(list), { income: 1_000, expense: 400, net: 600, count: 4 });
});

check("тип операции долга распознаётся; названия; фильтр «Долги» и поиск по имени человека", () => {
    assert.equal(isDebtType("debt_out"), true);
    assert.equal(isDebtType("debt_in"), true);
    assert.equal(isDebtType("expense"), false);
    assert.equal(isDebtType("goal_in"), false);
    assert.equal(getTxTypeTitle("debt_out"), "Долг: деньги ушли");
    assert.equal(getTxTypeTitle("debt_in"), "Долг: деньги пришли");
    const ctx = { categoriesById: new Map(), accountsById: new Map([["a1", { name: "Основной" }]]), debtsById: new Map([["d1", { person: "Иван Петров" }]]) };
    const list = [ops.out, ops.in, { id: "x", type: "expense", amountMinor: 1, accountId: "a1", categoryId: "c", date: "2026-10-03", note: "кофе", tags: [] }];
    assert.deepEqual(applyFilters(list, { type: "debt" }, ctx).map((tx) => tx.id), ["o1", "o2"]);
    assert.deepEqual(applyFilters(list, { type: "all", query: "петров" }, ctx).map((tx) => tx.id), ["o1", "o2"]);
    assert.deepEqual(applyFilters(list, { type: "expense" }, ctx).map((tx) => tx.id), ["x"]);
});

console.log(`\nГотово: ${passed} проверок прошли.`);
