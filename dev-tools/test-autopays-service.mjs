/* ==============================
   #Описание
   ============================== */
/*
 * Проверка services/autopays.service.js на подставке Firestore (dev-tools/fake-firebase):
 * создание операций по расписанию, защита от дублей (в том числе из двух вкладок), пауза,
 * архивный аккаунт, сбой связи, потолок за проход. Правила безопасности здесь НЕ проверяются.
 * Запуск из корня проекта:  node dev-tools/test-autopays-service.mjs
 */

/* ==============================
   #Подготовка
   ============================== */
import "./fake-firebase/register.mjs";
import assert from "node:assert/strict";

globalThis.document = { addEventListener() {}, removeEventListener() {}, visibilityState: "visible" };

const fake = await import("./fake-firebase/firestore.mjs");
const service = await import("../js/services/autopays.service.js");
const { listOccurrences, operationIdFor, validateAutopayDraft, toStoredAutopay } = await import("../js/services/autopays.model.js");
const { validateTransaction } = await import("../js/services/transactions.model.js");
const { addDays, todayString } = await import("../js/utils/dates.js");

const UID = "u1";
const TODAY = todayString();
const ACCOUNT = `users/${UID}/accounts/a1`;
const START_BALANCE = 10_000_000;

let passed = 0;
async function check(name, fn) {
    fake.__reset();
    service.stopAutopays();
    fake.__seed(ACCOUNT, { name: "Основной", icon: "💳", color: "#3550d8", currency: "RUB", initialBalanceMinor: START_BALANCE, balanceMinor: START_BALANCE, archived: false });
    try {
        await fn();
    } finally {
        service.stopAutopays();
    }
    passed += 1;
    console.log("  ✓", name);
}

const wait = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

/** Ждём, пока служба закончит всё, что запустила сама (снимки приходят асинхронно). */
async function idle() {
    await wait();
    while (service.getAutopaysState().run.running) await wait();
    await wait();
}

const ruleData = (extra = {}) => ({
    name: "Аренда", note: "", type: "expense", amountMinor: 100_000, currency: "RUB", accountId: "a1", categoryId: "c1",
    unit: "month", every: 1, startDate: addDays(TODAY, -70), endDate: null, nextDate: addDays(TODAY, -70),
    lastRunDate: null, generatedCount: 0, status: "active", archived: false, ...extra
});
const seedRule = (id, extra) => fake.__seed(`users/${UID}/autopays/${id}`, { ...ruleData(extra), createdAt: new fake.Timestamp(1), updatedAt: new fake.Timestamp(1) });
const operations = () => fake.__list(`users/${UID}/transactions`);
const balance = () => fake.__read(ACCOUNT).balanceMinor;
const expectedDates = (extra) => listOccurrences(ruleData(extra), ruleData(extra).startDate, TODAY);

/* ==============================
   #Проверки
   ============================== */
await check("создание правила с началом в прошлом сразу создаёт операции за прошедшие дни и списывает деньги", async () => {
    service.startAutopays(UID);
    await idle();
    const draft = toStoredAutopay({ name: "Аренда", note: "", type: "expense", amountMinor: 100_000, accountId: "a1", categoryId: "c1", unit: "month", every: 1, startDate: addDays(TODAY, -70), endDate: null });
    await service.createAutopay(draft, "RUB");
    await idle();

    const dates = expectedDates();
    const ops = operations();
    assert.ok(dates.length >= 2, "в тесте должно быть несколько платежей");
    assert.deepEqual(ops.map((op) => op.date).sort(), dates);
    assert.equal(balance(), START_BALANCE - 100_000 * dates.length);

    const [rule] = service.getAutopaysState().list;
    assert.equal(rule.generatedCount, dates.length);
    assert.equal(rule.lastRunDate, dates.at(-1));
    assert.ok(rule.nextDate > TODAY, "курсор ушёл в будущее");
    for (const op of ops) {
        assert.equal(op.id, operationIdFor(rule.id, op.date), "предсказуемый id");
        assert.equal(op.autopayId, rule.id);
        assert.deepEqual(validateTransaction(op, { accounts: [{ id: "a1", currency: "RUB", archived: false }], categoriesById: new Map([["c1", { id: "c1", type: "expense" }]]) }), {});
    }
});

await check("повторный проход ничего не создаёт и не пишет в базу", async () => {
    seedRule("r1");
    service.startAutopays(UID);
    await idle();
    const commits = fake.__stats.commits;
    const opsBefore = operations().length;
    assert.equal(await service.runDueAutopays({ force: true }), 0);
    assert.equal(await service.runDueAutopays(), 0);
    assert.equal(fake.__stats.commits, commits);
    assert.equal(operations().length, opsBefore);
});

await check("две вкладки одновременно: каждый платёж создан один раз, деньги списаны один раз", async () => {
    seedRule("r1");
    const secondTab = await import("../js/services/autopays.service.js?tab=2");   // вторая независимая копия службы
    service.startAutopays(UID);
    secondTab.startAutopays(UID);
    await idle();
    await wait(30);
    const count = expectedDates().length;
    assert.equal(operations().length, count);
    assert.equal(balance(), START_BALANCE - 100_000 * count);
    assert.equal(fake.__read(`users/${UID}/autopays/r1`).generatedCount, count);
    assert.ok(fake.__stats.retries > 0, "вкладки действительно конфликтовали, и транзакция повторилась");
    secondTab.stopAutopays();
});

await check("доход увеличивает остаток", async () => {
    seedRule("r1", { type: "income", amountMinor: 500_000, categoryId: "c2" });
    service.startAutopays(UID);
    await idle();
    assert.equal(balance(), START_BALANCE + 500_000 * expectedDates().length);
});

await check("пауза: операции не создаются; возобновление не создаёт платежи за время паузы", async () => {
    seedRule("r1", { status: "paused" });
    service.startAutopays(UID);
    await idle();
    assert.equal(operations().length, 0);
    assert.equal(balance(), START_BALANCE);

    await service.setAutopayStatus("r1", "active");
    await idle();
    assert.equal(operations().length, 0, "прошлое задним числом не создаётся");
    const rule = fake.__read(`users/${UID}/autopays/r1`);
    assert.ok(rule.nextDate >= TODAY, "курсор — сегодня или позже");
    assert.equal(rule.status, "active");
});

await check("архив и возврат: в архиве ничего не создаётся, после возврата — с ближайшего дня", async () => {
    seedRule("r1");
    service.startAutopays(UID);
    await idle();
    const created = operations().length;

    await service.setAutopayArchived("r1", true);
    await idle();
    assert.equal(fake.__read(`users/${UID}/autopays/r1`).archived, true);
    await service.setAutopayArchived("r1", false);
    await idle();
    assert.equal(operations().length, created, "за время в архиве ничего не создано");
    assert.equal(fake.__read(`users/${UID}/autopays/r1`).archived, false);
});

await check("архивный аккаунт: операции не создаются, остальные автоплатежи работают, ошибки нет", async () => {
    fake.__seed(`users/${UID}/accounts/a2`, { name: "Старый", icon: "💳", color: "#3550d8", currency: "RUB", initialBalanceMinor: 0, balanceMinor: 0, archived: true });
    seedRule("bad", { accountId: "a2" });
    seedRule("good");
    service.startAutopays(UID);
    await idle();
    assert.ok(operations().length > 0);
    assert.ok(operations().every((op) => op.autopayId === "good"));
    assert.equal(fake.__read(`users/${UID}/accounts/a2`).balanceMinor, 0);
    assert.equal(service.getAutopaysState().run.error, null, "это не сбой, а понятное состояние с предупреждением на карточке");
    assert.ok(service.getAutopaysState().blocked.has("bad"));
});

await check("сбой записи: ошибка видна в состоянии, платежи сохранены, повтор их создаёт", async () => {
    seedRule("r1");
    fake.__stats.failNextCommit = "unavailable";
    service.startAutopays(UID);
    await idle();
    assert.equal(service.getAutopaysState().run.error?.code, "unavailable");
    assert.equal(operations().length, 0);
    assert.equal(balance(), START_BALANCE, "ничего не списано наполовину");

    const created = await service.runDueAutopays({ force: true });
    assert.equal(created, expectedDates().length);
    assert.equal(operations().length, created);
    assert.equal(service.getAutopaysState().run.error, null, "после удачного повтора ошибка исчезла");
});

await check("уже существующая операция платежа пропускается: нет дубля и двойного списания", async () => {
    const dates = expectedDates();
    seedRule("r1");
    fake.__seed(`users/${UID}/transactions/${operationIdFor("r1", dates[0])}`, { type: "expense", amountMinor: 100_000, currency: "RUB", date: dates[0], accountId: "a1", categoryId: "c1", autopayId: "r1", note: "", tags: [] });
    service.startAutopays(UID);
    await idle();
    assert.equal(operations().length, dates.length);
    assert.equal(balance(), START_BALANCE - 100_000 * (dates.length - 1), "списано только за вновь созданные");
});

await check("потолок за проход: давно не заходили — всё досоздаётся несколькими проходами без пропусков и повторов", async () => {
    seedRule("r1", { unit: "day", startDate: addDays(TODAY, -200), nextDate: addDays(TODAY, -200), amountMinor: 1_000 });
    service.startAutopays(UID);
    await idle();
    const ops = operations();
    assert.equal(ops.length, 201, "от -200 до сегодняшнего дня включительно");
    assert.equal(new Set(ops.map((op) => op.date)).size, 201);
    assert.equal(balance(), START_BALANCE - 201_000);
    assert.equal(fake.__read(`users/${UID}/autopays/r1`).nextDate, addDays(TODAY, 1));
});

await check("дата окончания: после последнего платежа курсор null, правило «завершено»", async () => {
    seedRule("r1", { endDate: addDays(TODAY, -35) });
    service.startAutopays(UID);
    await idle();
    const rule = fake.__read(`users/${UID}/autopays/r1`);
    assert.equal(rule.nextDate, null);
    assert.equal(operations().length, listOccurrences(ruleData({ endDate: addDays(TODAY, -35) }), ruleData().startDate, TODAY).length);
});

await check("правка графика пересчитывает курсор от сегодняшнего дня и не создаёт прошлое", async () => {
    seedRule("r1", { startDate: addDays(TODAY, 5), nextDate: addDays(TODAY, 5) });
    service.startAutopays(UID);
    await idle();
    assert.equal(operations().length, 0, "платёж в будущем");

    await service.updateAutopay("r1", toStoredAutopay({ name: "Аренда 2", note: "", type: "expense", amountMinor: 200_000, accountId: "a1", categoryId: "c1", unit: "week", every: 1, startDate: addDays(TODAY, -30), endDate: null }));
    await idle();
    const rule = fake.__read(`users/${UID}/autopays/r1`);
    assert.equal(rule.name, "Аренда 2");
    assert.ok(rule.nextDate >= TODAY && rule.nextDate <= addDays(TODAY, 6), "ближайший день по новому графику");
    assert.equal(operations().filter((op) => op.date < TODAY).length, 0, "прошлое задним числом не создано");
});

await check("удалённое правило и правило с курсором в будущем не вызывают записей", async () => {
    seedRule("r1", { startDate: addDays(TODAY, 3), nextDate: addDays(TODAY, 3) });
    service.startAutopays(UID);
    await idle();
    assert.equal(fake.__stats.commits, 0);
    await assert.rejects(() => service.setAutopayStatus("nope", "paused"), /удалён/);
});

await check("состояние службы после остановки очищается", async () => {
    seedRule("r1");
    service.startAutopays(UID);
    await idle();
    service.stopAutopays();
    const state = service.getAutopaysState();
    assert.equal(state.status, "idle");
    assert.equal(state.list.length, 0);
    assert.equal(await service.runDueAutopays(), 0);
});

await check("форма: правило, созданное через проверку формы, принимается сервисом", async () => {
    const accounts = [{ id: "a1", currency: "RUB", archived: false }];
    const categoriesById = new Map([["c1", { id: "c1", type: "expense", archived: false }]]);
    const draft = { name: "Подписка", note: "", type: "expense", amountMinor: 59_900, accountId: "a1", categoryId: "c1", unit: "month", every: 1, startDate: TODAY, endDate: null };
    assert.deepEqual(validateAutopayDraft(draft, { accounts, categoriesById, today: TODAY }), {});
    service.startAutopays(UID);
    await idle();
    await service.createAutopay(toStoredAutopay(draft), "RUB");
    await idle();
    assert.equal(operations().length, 1, "первый платёж — сегодня");
    assert.equal(balance(), START_BALANCE - 59_900);
});

console.log(`\nГотово: ${passed} проверок прошли.`);
process.exit(0);
