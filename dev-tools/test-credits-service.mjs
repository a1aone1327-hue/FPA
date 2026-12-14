/* ==============================
   #Описание
   ============================== */
/*
 * Проверка services/credits.service.js на подставке Firestore (dev-tools/fake-firebase):
 * платёж по графику, досрочное погашение, закрытие кредита, отмена последнего платежа цепочкой,
 * архивный аккаунт, правка условий. Правила безопасности здесь НЕ проверяются.
 * Запуск из корня проекта:  node dev-tools/test-credits-service.mjs
 */

/* ==============================
   #Подготовка
   ============================== */
import "./fake-firebase/register.mjs";
import assert from "node:assert/strict";

globalThis.document = { addEventListener() {}, removeEventListener() {}, visibilityState: "visible" };

const fake = await import("./fake-firebase/firestore.mjs");
const service = await import("../js/services/credits.service.js");
const { buildSchedule, toStoredCredit, validateCreditDraft } = await import("../js/services/credits.model.js");
const transactionsService = await import("../js/services/transactions.service.js");
const { describeTransaction } = await import("../js/sections/transactions/transactions.logic.js");

const UID = "u1";
const ACCOUNT = `users/${UID}/accounts/a1`;
const START_BALANCE = 500_000_000;
const MILLION = 100_000_000;

let passed = 0;
async function check(name, fn) {
    fake.__reset();
    service.stopCredits();
    fake.__seed(ACCOUNT, { name: "Основной", icon: "💳", color: "#3550d8", currency: "RUB", initialBalanceMinor: START_BALANCE, balanceMinor: START_BALANCE, archived: false });
    fake.__seed(`users/${UID}/accounts/a2`, { name: "Старый", icon: "💳", color: "#3550d8", currency: "RUB", initialBalanceMinor: 0, balanceMinor: 0, archived: true });
    fake.__seed(`users/${UID}/accounts/usd`, { name: "Доллары", icon: "💵", color: "#3550d8", currency: "USD", initialBalanceMinor: 0, balanceMinor: 0, archived: false });
    try {
        await fn();
    } finally {
        service.stopCredits();
    }
    passed += 1;
    console.log("  ✓", name);
}

const wait = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));
const draft = (extra = {}) => ({
    name: "Автокредит", note: "", principalMinor: MILLION, rateBp: 1200, termMonths: 12, paymentType: "annuity",
    firstPaymentDate: "2026-11-10", alreadyPaid: 0, accountId: "a1", categoryId: "c1", ...extra
});

/** Создаёт кредит через сервис и возвращает его id. */
async function makeCredit(extra) {
    service.startCredits(UID);
    await wait();
    await service.createCredit(toStoredCredit(draft(extra)), "RUB");
    await wait();
    return service.getCreditsState().list[0].id;
}
const credit = (id) => fake.__read(`users/${UID}/credits/${id}`);
const payments = (id) => fake.__list(`users/${UID}/credits/${id}/payments`);
const operations = () => fake.__list(`users/${UID}/transactions`);
const balance = (id = "a1") => fake.__read(`users/${UID}/accounts/${id}`).balanceMinor;
const pay = (id, extra = {}) => service.payCredit(id, { date: "2026-11-10", accountId: "a1", ...extra });
const STATE = ["balanceMinor", "termLeft", "installmentMinor", "paymentsMade", "paidMinor", "interestPaidMinor", "earlyPaidMinor", "status", "lastPaymentId"];
const stateOf = (id) => Object.fromEntries(STATE.map((field) => [field, credit(id)[field]]));

/* ==============================
   #Проверки
   ============================== */
await check("кредит создаётся с начальным состоянием: остаток равен сумме, платежей нет, операций нет", async () => {
    const id = await makeCredit();
    const data = credit(id);
    assert.equal(data.balanceMinor, MILLION);
    assert.equal(data.paymentsMade, 0);
    assert.equal(data.status, "active");
    assert.equal(data.installmentMinor, 8_884_879);
    assert.equal(data.archived, false);
    assert.equal(operations().length, 0);
    assert.equal(balance(), START_BALANCE, "получение кредита деньги на аккаунте не меняет");
});

await check("платёж по графику: операция «расход» с creditId, остаток аккаунта, состояние кредита и запись о платеже — вместе", async () => {
    const id = await makeCredit();
    const planned = buildSchedule(credit(id))[0];
    const payment = await pay(id);

    assert.equal(payment.amountMinor, planned.paymentMinor);
    const [op] = operations();
    assert.equal(op.type, "expense");
    assert.equal(op.amountMinor, planned.paymentMinor);
    assert.equal(op.creditId, id);
    assert.equal(op.categoryId, "c1");
    assert.equal(op.date, "2026-11-10");
    assert.match(op.note, /Автокредит: платёж № 1/);
    // Операция несёт все поля обычного расхода: «Операции», бюджет и аналитика читают её как любую другую.
    for (const field of ["type", "amountMinor", "currency", "date", "accountId", "categoryId", "note", "tags", "createdAt", "updatedAt"]) assert.ok(field in op, field);

    assert.equal(balance(), START_BALANCE - planned.paymentMinor);
    const data = credit(id);
    assert.equal(data.balanceMinor, MILLION - planned.principalMinor);
    assert.equal(data.termLeft, 11);
    assert.equal(data.paymentsMade, 1);
    assert.equal(data.paidMinor, planned.paymentMinor);
    assert.equal(data.interestPaidMinor, planned.interestMinor);

    const [record] = payments(id);
    assert.equal(record.kind, "regular");
    assert.equal(record.number, 1);
    assert.equal(record.transactionId, op.id);
    assert.equal(record.before.balanceMinor, MILLION, "состояние «до» сохранено");
    assert.equal(data.lastPaymentId, record.id);
});

await check("в «Операциях» платёж по кредиту нельзя ни править, ни удалять; в списке он помечен", async () => {
    const id = await makeCredit();
    await pay(id);
    const [op] = operations();
    const stored = { type: "expense", amountMinor: 1, currency: "RUB", date: "2026-11-10", note: "", tags: [], accountId: "a1", categoryId: "c1" };
    await assert.rejects(() => transactionsService.updateTransaction(UID, op.id, stored), (error) => error.code === "credit-operation");
    await assert.rejects(() => transactionsService.deleteTransaction(UID, op.id), (error) => error.code === "credit-operation");
    assert.equal(operations().length, 1);
    assert.equal(balance(), START_BALANCE - op.amountMinor, "остаток аккаунта не тронут");
    const ctx = { categoriesById: new Map([["c1", { id: "c1", name: "Платёж по кредиту", icon: "🏦" }]]), accountsById: new Map([["a1", { name: "Основной" }]]) };
    assert.equal(describeTransaction(op, ctx).credit, true);
    assert.equal(describeTransaction({ ...op, creditId: undefined }, ctx).credit, false);
});

await check("12 платежей закрывают кредит ровно: остаток 0, выплачено = кредит + проценты; платить закрытый нельзя", async () => {
    const id = await makeCredit();
    for (let n = 0; n < 12; n += 1) await pay(id, { date: `2026-${String(11 + n > 12 ? 11 + n - 12 : 11 + n).padStart(2, "0")}-10` });
    const data = credit(id);
    assert.equal(data.status, "closed");
    assert.equal(data.balanceMinor, 0);
    assert.equal(data.termLeft, 0);
    assert.equal(data.paymentsMade, 12);
    assert.equal(data.paidMinor - data.interestPaidMinor, MILLION);
    assert.equal(operations().length, 12);
    assert.equal(balance(), START_BALANCE - data.paidMinor);
    await assert.rejects(() => pay(id), (error) => error.code === "credit-closed");
    assert.equal(operations().length, 12, "лишней операции нет");
});

await check("досрочное погашение: операция, остаток аккаунта, пересчёт срока; «уменьшить платёж» оставляет срок", async () => {
    const id = await makeCredit();
    await pay(id);
    const before = credit(id);
    await service.repayEarly(id, { date: "2026-11-20", accountId: "a1" }, 20_000_000, "term");
    const data = credit(id);
    assert.equal(data.balanceMinor, before.balanceMinor - 20_000_000);
    assert.equal(data.installmentMinor, before.installmentMinor);
    assert.ok(data.termLeft < before.termLeft, "срок сократился");
    assert.equal(data.earlyPaidMinor, 20_000_000);
    assert.equal(data.paymentsMade, 1, "досрочное не считается платежом по графику");
    assert.equal(operations().length, 2);
    assert.equal(balance(), START_BALANCE - before.paidMinor - 20_000_000);
    assert.equal(payments(id).at(-1).kind, "early");
    assert.equal(payments(id).at(-1).mode, "term");

    await service.repayEarly(id, { date: "2026-11-21", accountId: "a1" }, 10_000_000, "payment");
    const third = credit(id);
    assert.equal(third.termLeft, data.termLeft, "срок прежний");
    assert.ok(third.installmentMinor < data.installmentMinor, "платёж меньше");
});

await check("досрочное погашение на весь остаток закрывает кредит; сверх остатка не проходит и ничего не меняет", async () => {
    const id = await makeCredit();
    await pay(id);
    const balanceBefore = balance();
    await assert.rejects(() => service.repayEarly(id, { date: "2026-11-20", accountId: "a1" }, credit(id).balanceMinor + 1, "term"));
    assert.equal(balance(), balanceBefore);
    assert.equal(operations().length, 1);

    await service.repayEarly(id, { date: "2026-11-20", accountId: "a1" }, credit(id).balanceMinor, "term");
    assert.equal(credit(id).status, "closed");
    assert.equal(credit(id).balanceMinor, 0);
});

await check("отмена последнего платежа цепочкой: кредит, остаток аккаунта, операции и записи возвращаются шаг за шагом", async () => {
    const id = await makeCredit();
    const s0 = stateOf(id);
    await pay(id);
    const s1 = stateOf(id);
    const b1 = balance();
    await service.repayEarly(id, { date: "2026-11-20", accountId: "a1" }, 5_000_000, "term");
    await pay(id, { date: "2026-12-10" });

    await service.undoLastPayment(id);                  // отменили платёж № 2
    assert.equal(credit(id).paymentsMade, 1);
    assert.equal(operations().length, 2);
    await service.undoLastPayment(id);                  // отменили досрочное
    assert.deepEqual(stateOf(id), s1, "состояние как после первого платежа");
    assert.equal(balance(), b1);
    assert.equal(operations().length, 1);
    await service.undoLastPayment(id);                  // отменили первый платёж
    assert.deepEqual(stateOf(id), s0, "состояние как в самом начале");
    assert.equal(balance(), START_BALANCE);
    assert.equal(operations().length, 0);
    assert.equal(payments(id).length, 0);
    await assert.rejects(() => service.undoLastPayment(id), (error) => error.code === "nothing-to-undo");
});

await check("отмена платежа, закрывшего кредит, снова делает его действующим", async () => {
    const id = await makeCredit({ termMonths: 2, principalMinor: 2_000_000 });
    await pay(id);
    await pay(id, { date: "2026-12-10" });
    assert.equal(credit(id).status, "closed");
    await service.undoLastPayment(id);
    assert.equal(credit(id).status, "active");
    assert.equal(credit(id).paymentsMade, 1);
    assert.ok(credit(id).balanceMinor > 0);
});

await check("архивный аккаунт и аккаунт другой валюты: платёж не проходит и ничего не записывает", async () => {
    const id = await makeCredit();
    const snapshot = [stateOf(id), balance(), operations().length];
    await assert.rejects(() => pay(id, { accountId: "a2" }), (error) => error.code === "account-unavailable");
    await assert.rejects(() => pay(id, { accountId: "usd" }), (error) => error.code === "currency-mismatch");
    await assert.rejects(() => pay(id, { accountId: "нет" }), (error) => error.code === "account-unavailable");
    assert.deepEqual([stateOf(id), balance(), operations().length], snapshot);
});

await check("условия меняются, пока нет платежей; после первого платежа — только название, комментарий, аккаунт, категория", async () => {
    const id = await makeCredit();
    await service.updateCredit(id, toStoredCredit(draft({ name: "Новое имя", termMonths: 24, rateBp: 900 }), { editing: credit(id) }));
    assert.equal(credit(id).name, "Новое имя");
    assert.equal(credit(id).termMonths, 24);
    assert.equal(credit(id).termLeft, 24, "состояние пересчитано");
    assert.equal(credit(id).rateBp, 900);

    await pay(id);
    const after = credit(id);
    // даже если клиент «обманул» и прислал условия — сервис их не применит
    await service.updateCredit(id, { ...toStoredCredit(draft({ name: "Ещё имя" })), principalMinor: 1, termMonths: 1, balanceMinor: 1 });
    const edited = credit(id);
    assert.equal(edited.name, "Ещё имя");
    assert.equal(edited.principalMinor, after.principalMinor);
    assert.equal(edited.termMonths, after.termMonths);
    assert.equal(edited.balanceMinor, after.balanceMinor);
});

await check("смена аккаунта кредита: архивный и другой валюты нельзя", async () => {
    const id = await makeCredit();
    await assert.rejects(() => service.updateCredit(id, { name: "К", note: "", accountId: "a2", categoryId: "c1" }), (error) => error.code === "account-unavailable");
    await assert.rejects(() => service.updateCredit(id, { name: "К", note: "", accountId: "usd", categoryId: "c1" }), (error) => error.code === "currency-mismatch");
    assert.equal(credit(id).accountId, "a1");
});

await check("архив и возврат", async () => {
    const id = await makeCredit();
    await service.setCreditArchived(id, true);
    assert.equal(credit(id).archived, true);
    await service.setCreditArchived(id, false);
    assert.equal(credit(id).archived, false);
    await assert.rejects(() => service.setCreditArchived("нет", true), /удалён/);
});

await check("платежи кредита приходят по подписке от старых к новым", async () => {
    const id = await makeCredit();
    await pay(id);
    await service.repayEarly(id, { date: "2026-11-20", accountId: "a1" }, 1_000_000, "term");
    let received = [];
    const stop = service.subscribeCreditPayments(id, (list) => { received = list; });
    await wait();
    stop();
    assert.deepEqual(received.map((item) => item.kind), ["regular", "early"]);
});

await check("два одновременных платежа выполняются один за другим по графику, а не оба за один и тот же платёж", async () => {
    const id = await makeCredit();
    await Promise.all([pay(id), pay(id)]);
    // каждый вызов — отдельное намеренное действие (в интерфейсе кнопка блокируется на время платежа)
    assert.equal(credit(id).paymentsMade, 2);
    assert.deepEqual(payments(id).map((item) => item.number).sort(), [1, 2]);
    assert.equal(operations().length, 2);
    assert.equal(balance(), START_BALANCE - credit(id).paidMinor);
});

await check("проверка формы совместима с сервисом: допустимый черновик создаёт кредит", async () => {
    const errors = validateCreditDraft(draft(), {
        accounts: [{ id: "a1", currency: "RUB", archived: false }],
        categoriesById: new Map([["c1", { id: "c1", type: "debt", archived: false }]]),
        today: "2026-10-10"
    });
    assert.deepEqual(errors, {});
    const id = await makeCredit({ alreadyPaid: 4 });
    assert.equal(credit(id).paymentsMade, 4);
    assert.equal(operations().length, 0, "уже внесённые платежи операций не создают");
});

console.log(`\nГотово: ${passed} проверок прошли.`);
process.exit(0);
