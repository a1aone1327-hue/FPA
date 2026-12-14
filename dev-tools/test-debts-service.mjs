/* ==============================
   #Описание
   ============================== */
/*
 * Проверка services/debts.service.js на подставке Firestore (dev-tools/fake-firebase): выдача и получение денег,
 * частичное и полное погашение, отмена последнего погашения цепочкой, отмена долга целиком, долг без учёта денег,
 * архивный аккаунт. Правила безопасности здесь НЕ проверяются.
 * Запуск из корня проекта:  node dev-tools/test-debts-service.mjs
 */

/* ==============================
   #Подготовка
   ============================== */
import "./fake-firebase/register.mjs";
import assert from "node:assert/strict";

globalThis.document = { addEventListener() {}, removeEventListener() {}, visibilityState: "visible" };

const fake = await import("./fake-firebase/firestore.mjs");
const service = await import("../js/services/debts.service.js");
const { toStoredDebt } = await import("../js/services/debts.model.js");
const transactionsService = await import("../js/services/transactions.service.js");

const UID = "u1";
const ACCOUNT = `users/${UID}/accounts/a1`;
const START = 50_000_000;

let passed = 0;
async function check(name, fn) {
    fake.__reset();
    service.stopDebts();
    const account = (name2, archived = false, currency = "RUB") => ({ name: name2, icon: "💳", color: "#3550d8", currency, initialBalanceMinor: START, balanceMinor: START, archived });
    fake.__seed(ACCOUNT, account("Основной"));
    fake.__seed(`users/${UID}/accounts/a2`, account("Старый", true));
    fake.__seed(`users/${UID}/accounts/usd`, account("Доллары", false, "USD"));
    try {
        await fn();
    } finally {
        service.stopDebts();
    }
    passed += 1;
    console.log("  ✓", name);
}

const wait = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));
const draft = (extra = {}) => ({ direction: "lent", person: "Иван", note: "", principalMinor: 1_000_000, startDate: "2026-10-01", dueDate: "", tracked: true, accountId: "a1", ...extra });

async function makeDebt(extra = {}, currency = "RUB") {
    service.startDebts(UID);
    await wait();
    await service.createDebt(toStoredDebt(draft(extra)), currency);
    await wait();
    return service.getDebtsState().list[0].id;
}
const debtDoc = (id) => fake.__read(`users/${UID}/debts/${id}`);
const payments = (id) => fake.__list(`users/${UID}/debts/${id}/payments`);
const operations = () => fake.__list(`users/${UID}/transactions`);
const balance = (id = "a1") => fake.__read(`users/${UID}/accounts/${id}`).balanceMinor;
const repay = (id, amount, extra = {}) => service.repayDebt(id, { date: "2026-10-05", accountId: "a1", ...extra }, amount);
const STATE = ["balanceMinor", "repaidMinor", "status", "lastPaymentId"];
const stateOf = (id) => Object.fromEntries(STATE.map((field) => [field, debtDoc(id)[field]]));

/* ==============================
   #Проверки
   ============================== */
await check("дал в долг: операция debt_out, деньги ушли с аккаунта, остаток долга равен сумме", async () => {
    const id = await makeDebt();
    const data = debtDoc(id);
    assert.equal(data.balanceMinor, 1_000_000);
    assert.equal(data.repaidMinor, 0);
    assert.equal(data.status, "active");
    assert.equal(data.currency, "RUB");
    assert.equal(balance(), START - 1_000_000);
    const [op] = operations();
    assert.equal(op.type, "debt_out");
    assert.equal(op.debtId, id);
    assert.equal(op.date, "2026-10-01");
    assert.equal(op.id, data.openingTransactionId);
    assert.ok(!("categoryId" in op), "категории у операции долга нет");
    assert.match(op.note, /Дал в долг: Иван/);
});

await check("взял в долг: операция debt_in, деньги пришли на аккаунт", async () => {
    const id = await makeDebt({ direction: "borrowed" });
    assert.equal(balance(), START + 1_000_000);
    assert.equal(operations()[0].type, "debt_in");
    assert.match(operations()[0].note, /Взял в долг/);
    assert.equal(debtDoc(id).direction, "borrowed");
});

await check("частичное погашение: остаток долга уменьшается, возвращённое растёт, операция debt_in, деньги вернулись на аккаунт", async () => {
    const id = await makeDebt();
    const payment = await repay(id, 300_000);
    assert.equal(payment.amountMinor, 300_000);
    assert.deepEqual({ ...stateOf(id), lastPaymentId: "x" }, { balanceMinor: 700_000, repaidMinor: 300_000, status: "active", lastPaymentId: "x" });
    assert.equal(operations().length, 2);
    assert.equal(balance(), START - 1_000_000 + 300_000);
    const repayOp = operations().find((op) => op.id !== debtDoc(id).openingTransactionId);
    assert.equal(repayOp.type, "debt_in");
    assert.match(repayOp.note, /Мне вернули: Иван/);
    const [record] = payments(id);
    assert.equal(record.kind, "repay");
    assert.equal(record.transactionId, repayOp.id);
    assert.equal(record.before.balanceMinor, 1_000_000);
    assert.equal(debtDoc(id).lastPaymentId, record.id);
});

await check("я вернул долг (borrowed): операция debt_out, деньги ушли с аккаунта", async () => {
    const id = await makeDebt({ direction: "borrowed" });
    await repay(id, 400_000);
    assert.equal(balance(), START + 1_000_000 - 400_000);
    assert.ok(operations().some((op) => op.type === "debt_out" && op.amountMinor === 400_000));
    assert.match(operations().find((op) => op.type === "debt_out").note, /Вернул долг/);
});

await check("полное погашение несколькими частями закрывает долг ровно, дальше платить нельзя", async () => {
    const id = await makeDebt();
    for (const amount of [300_000, 200_000, 500_000]) await repay(id, amount);
    assert.equal(debtDoc(id).status, "closed");
    assert.equal(debtDoc(id).balanceMinor, 0);
    assert.equal(debtDoc(id).repaidMinor, 1_000_000);
    assert.equal(balance(), START, "деньги полностью вернулись");
    await assert.rejects(() => repay(id, 1), (error) => error.code === "debt-closed");
    assert.equal(operations().length, 4);
});

await check("сумма больше остатка, ноль и дробь: ничего не записывается", async () => {
    const id = await makeDebt();
    const before = [stateOf(id), balance(), operations().length];
    for (const amount of [1_000_001, 0, -1, 1.5]) await assert.rejects(() => repay(id, amount), (error) => error.code === "invalid-amount");
    assert.deepEqual([stateOf(id), balance(), operations().length], before);
});

await check("отмена последнего погашения цепочкой возвращает долг, операции и остаток аккаунта шаг за шагом", async () => {
    const id = await makeDebt();
    const s0 = stateOf(id);
    const b0 = balance();
    await repay(id, 300_000);
    const s1 = stateOf(id);
    const b1 = balance();
    await repay(id, 700_000);                       // закрыл долг
    assert.equal(debtDoc(id).status, "closed");

    await service.undoLastRepayment(id);
    assert.deepEqual(stateOf(id), s1, "снова действует, остаток 700 000");
    assert.equal(balance(), b1);
    await service.undoLastRepayment(id);
    assert.deepEqual(stateOf(id), s0);
    assert.equal(balance(), b0);
    assert.equal(operations().length, 1, "осталась только операция выдачи");
    assert.equal(payments(id).length, 0);
    await assert.rejects(() => service.undoLastRepayment(id), (error) => error.code === "nothing-to-undo");
});

await check("долг без учёта денег: операций нет, аккаунт не меняется, но остаток считается", async () => {
    const id = await makeDebt({ tracked: false, accountId: "" });
    assert.equal(debtDoc(id).tracked, false);
    assert.equal(debtDoc(id).accountId, null);
    assert.equal(debtDoc(id).openingTransactionId, null);
    await repay(id, 250_000, { accountId: undefined });
    assert.equal(debtDoc(id).balanceMinor, 750_000);
    assert.equal(operations().length, 0);
    assert.equal(balance(), START);
    assert.equal(payments(id)[0].transactionId, null);
    await service.undoLastRepayment(id);
    assert.equal(debtDoc(id).balanceMinor, 1_000_000);
});

await check("архивный аккаунт и аккаунт другой валюты: выдача и погашение не проходят и ничего не записывают", async () => {
    service.startDebts(UID);
    await wait();
    await assert.rejects(() => service.createDebt(toStoredDebt(draft({ accountId: "a2" })), "RUB"), (error) => error.code === "account-unavailable");
    await assert.rejects(() => service.createDebt(toStoredDebt(draft({ accountId: "usd" })), "RUB"), (error) => error.code === "currency-mismatch");
    assert.equal(operations().length, 0);
    assert.equal(fake.__list(`users/${UID}/debts`).length, 0);

    const id = await makeDebt();
    const snapshot = [stateOf(id), balance(), operations().length];
    await assert.rejects(() => repay(id, 100_000, { accountId: "a2" }), (error) => error.code === "account-unavailable");
    await assert.rejects(() => repay(id, 100_000, { accountId: "usd" }), (error) => error.code === "currency-mismatch");
    assert.deepEqual([stateOf(id), balance(), operations().length], snapshot);
});

await check("отмена долга целиком, пока не было погашений: операция удалена, деньги вернулись, долг удалён", async () => {
    const id = await makeDebt();
    assert.equal(balance(), START - 1_000_000);
    await service.deleteDebt(id);
    assert.equal(debtDoc(id), undefined);
    assert.equal(operations().length, 0);
    assert.equal(balance(), START);
});

await check("отмена взятого долга целиком возвращает деньги в обратную сторону", async () => {
    const id = await makeDebt({ direction: "borrowed" });
    assert.equal(balance(), START + 1_000_000);
    await service.deleteDebt(id);
    assert.equal(balance(), START);
});

await check("после погашения долг целиком отменить нельзя, пока не отменены погашения", async () => {
    const id = await makeDebt();
    await repay(id, 100_000);
    await assert.rejects(() => service.deleteDebt(id), (error) => error.code === "has-payments");
    assert.ok(debtDoc(id));
    await service.undoLastRepayment(id);
    await service.deleteDebt(id);
    assert.equal(debtDoc(id), undefined);
    assert.equal(balance(), START);
});

await check("правка: имя, комментарий и срок меняются, сумма и состояние — нет", async () => {
    const id = await makeDebt();
    await repay(id, 100_000);
    const before = debtDoc(id);
    await service.updateDebt(id, { person: "Пётр", note: "до зарплаты", dueDate: "2026-12-01", principalMinor: 1, balanceMinor: 1 });
    const after = debtDoc(id);
    assert.equal(after.person, "Пётр");
    assert.equal(after.note, "до зарплаты");
    assert.equal(after.dueDate, "2026-12-01");
    assert.equal(after.principalMinor, before.principalMinor);
    assert.equal(after.balanceMinor, before.balanceMinor);
});

await check("архив и возврат; несуществующий долг даёт понятную ошибку", async () => {
    const id = await makeDebt();
    await service.setDebtArchived(id, true);
    assert.equal(debtDoc(id).archived, true);
    await service.setDebtArchived(id, false);
    assert.equal(debtDoc(id).archived, false);
    await assert.rejects(() => service.setDebtArchived("нет", true), (error) => error.code === "not-found");
    await assert.rejects(() => service.updateDebt("нет", { person: "К", note: "", dueDate: null }), (error) => error.code === "not-found");
});

await check("в «Операциях» операции по долгам нельзя ни править, ни удалять", async () => {
    const id = await makeDebt();
    await repay(id, 100_000);
    const stored = { type: "expense", amountMinor: 1, currency: "RUB", date: "2026-10-01", note: "", tags: [], accountId: "a1", categoryId: "c1" };
    const before = [balance(), operations().length];
    for (const op of operations()) {
        await assert.rejects(() => transactionsService.updateTransaction(UID, op.id, stored), (error) => error.code === "debt-operation");
        await assert.rejects(() => transactionsService.deleteTransaction(UID, op.id), (error) => error.code === "debt-operation");
    }
    assert.deepEqual([balance(), operations().length], before);
});

await check("погашения приходят по подписке от старых к новым", async () => {
    const id = await makeDebt();
    await repay(id, 100_000);
    await repay(id, 200_000);
    let received = [];
    const stop = service.subscribeDebtPayments(id, (list) => { received = list; });
    await wait();
    stop();
    assert.deepEqual(received.map((item) => item.amountMinor), [100_000, 200_000]);
});

console.log(`\nГотово: ${passed} проверок прошли.`);
process.exit(0);
