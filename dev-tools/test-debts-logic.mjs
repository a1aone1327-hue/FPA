/* ==============================
   #Описание
   ============================== */
/*
 * Проверка sections/debts/debts.logic.js: подписи, значки, варианты выбора, тексты ошибок.
 * Запуск из корня проекта:  node dev-tools/test-debts-logic.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import { initialState } from "../js/services/credits.model.js";
import { describeTransaction } from "../js/sections/transactions/transactions.logic.js";
import {
    describeNextPayment, formatTerm, getAccountOptions, getCategoryOptions, getCreditBadges, getPaymentAccountOptions, getWriteErrorMessage
} from "../js/sections/debts/debts.logic.js";

import { describeDue, getDebtBadges, getDebtErrorMessage, getRepayAccountOptions, repayActionTitle } from "../js/sections/debts/people.logic.js";

/* ==============================
   #Проверки
   ============================== */
let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

const terms = { principalMinor: 100_000_000, rateBp: 1200, termMonths: 12, paymentType: "annuity", firstPaymentDate: "2026-11-10" };
const credit = (extra = {}, paid = 0) => ({ ...terms, currency: "RUB", accountId: "a1", categoryId: "c1", archived: false, ...initialState(terms, paid), ...extra });
const accountsById = new Map([["a1", { id: "a1", archived: false }], ["a2", { id: "a2", archived: true }]]);

check("срок: годы и месяцы со склонением", () => {
    assert.equal(formatTerm(1), "1 месяц");
    assert.equal(formatTerm(6), "6 месяцев");
    assert.equal(formatTerm(12), "1 год");
    assert.equal(formatTerm(14), "1 год 2 месяца");
    assert.equal(formatTerm(60), "5 лет");
    assert.equal(formatTerm(25), "2 года 1 месяц");
});

check("ближайший платёж: сегодня, завтра, через N дней, просрочка, закрытый кредит", () => {
    assert.equal(describeNextPayment(credit({ firstPaymentDate: "2026-11-10" }), "2026-11-10"), "Сегодня");
    assert.equal(describeNextPayment(credit({ firstPaymentDate: "2026-11-10" }), "2026-11-09"), "Завтра");
    assert.match(describeNextPayment(credit({ firstPaymentDate: "2026-11-10" }), "2026-11-05"), /10 ноября.* · через 5 дней$/);
    assert.equal(describeNextPayment(credit({ firstPaymentDate: "2026-11-10" }), "2026-11-13"), "Просрочен на 3 дня");
    assert.equal(describeNextPayment(credit({ firstPaymentDate: "2026-11-10" }), "2026-11-11"), "Просрочен на 1 день");
    assert.equal(describeNextPayment(credit({ status: "closed" }), "2026-11-05"), null);
});

check("значки: просрочка, закрыт, в архиве, аккаунт в архиве или не найден", () => {
    const texts = (c, today = "2026-11-05") => getCreditBadges(c, today, accountsById).map((badge) => badge.text);
    assert.deepEqual(texts(credit()), []);
    assert.deepEqual(texts(credit(), "2026-11-14"), ["Просрочка 4 дня"]);
    assert.deepEqual(texts(credit({ status: "closed" })), ["Закрыт"]);
    assert.deepEqual(texts(credit({ archived: true })), ["В архиве"]);
    assert.deepEqual(texts(credit({ accountId: "a2" })), ["Аккаунт в архиве"]);
    assert.deepEqual(texts(credit({ accountId: "нет" })), ["Аккаунт не найден"]);
    assert.deepEqual(texts(credit({ status: "closed", accountId: "a2" })), ["Закрыт"], "у закрытого про аккаунт не предупреждаем");
    assert.equal(getCreditBadges(credit(), "2026-11-14", accountsById)[0].tone, "over");
});

check("варианты аккаунтов: архивный только если он выбран; валюта; первым — аккаунт кредита", () => {
    const accounts = [
        { id: "a0", icon: "💳", name: "Другой", currency: "RUB", archived: false },
        { id: "a1", icon: "💳", name: "Основной", currency: "RUB", archived: false },
        { id: "a2", icon: "💳", name: "Старый", currency: "RUB", archived: true },
        { id: "u", icon: "💵", name: "Доллары", currency: "USD", archived: false }
    ];
    assert.deepEqual(getAccountOptions(accounts).map((option) => option.id), ["a0", "a1", "u"]);
    assert.deepEqual(getAccountOptions(accounts, { keepId: "a2", currency: "RUB" }).map((option) => option.id), ["a0", "a1", "a2"]);
    assert.match(getAccountOptions(accounts, { keepId: "a2" }).find((option) => option.id === "a2").label, /в архиве/);
    assert.deepEqual(getPaymentAccountOptions(accounts, { currency: "RUB", accountId: "a1" }).map((option) => option.id), ["a1", "a0"]);
    assert.deepEqual(getPaymentAccountOptions(accounts, { currency: "RUB", accountId: "a2" }).map((option) => option.id), ["a0", "a1"], "архивный аккаунт кредита не предлагается");
});

check("варианты категорий: родитель и дочерние с отступом; выбранная архивная остаётся с пометкой", () => {
    const tree = [{ id: "p", icon: "🏦", name: "Кредиты", children: [{ id: "c", icon: "📄", name: "Автокредит" }] }];
    const options = getCategoryOptions(tree);
    assert.deepEqual(options.map((option) => option.id), ["p", "c"]);
    assert.ok(options[1].label.startsWith("\u00a0"));
    const kept = getCategoryOptions(tree, { id: "x", icon: "🏠", name: "Старая", archived: true });
    assert.match(kept.at(-1).label, /\(в архиве\)/);
    assert.match(getCategoryOptions(tree, { id: "y", icon: "🏠", name: "Скрытая", archived: false }).at(-1).label, /\(скрыта\)/);
});

check("тексты ошибок записи понятные, незнакомая ошибка — общий текст", () => {
    for (const code of ["permission-denied", "unavailable", "not-found", "account-unavailable", "currency-mismatch", "credit-closed", "nothing-to-undo"]) {
        assert.ok(getWriteErrorMessage({ code }).length > 10, code);
        assert.notEqual(getWriteErrorMessage({ code }), getWriteErrorMessage({}));
    }
    assert.equal(getWriteErrorMessage(null), "Не удалось сохранить. Попробуйте ещё раз.");
});

/* --- вкладка «Долги» --- */
const person = (extra = {}) => ({ direction: "lent", person: "Иван", status: "active", archived: false, tracked: true, accountId: "a1", currency: "RUB", dueDate: null, ...extra });

check("долги: надпись кнопки погашения зависит от стороны", () => {
    assert.equal(repayActionTitle("lent"), "Мне вернули");
    assert.equal(repayActionTitle("borrowed"), "Я вернул");
});

check("долги: срок возврата — без срока, сегодня, завтра, через N дней, просрочка, закрытый долг", () => {
    assert.equal(describeDue(person(), "2026-11-05"), "Без срока");
    assert.equal(describeDue(person({ dueDate: "2026-11-05" }), "2026-11-05"), "Вернуть сегодня");
    assert.equal(describeDue(person({ dueDate: "2026-11-06" }), "2026-11-05"), "Вернуть завтра");
    assert.match(describeDue(person({ dueDate: "2026-11-10" }), "2026-11-05"), /Вернуть до 10 ноября.* · через 5 дней$/);
    assert.equal(describeDue(person({ dueDate: "2026-11-02" }), "2026-11-05"), "Просрочен на 3 дня");
    assert.equal(describeDue(person({ dueDate: "2026-11-04" }), "2026-11-05"), "Просрочен на 1 день");
    assert.equal(describeDue(person({ status: "closed" }), "2026-11-05"), null);
});

check("долги: значки — сторона всегда; просрочка, закрыт, архив, аккаунт", () => {
    const byId = new Map([["a1", { archived: false }], ["a2", { archived: true }]]);
    const texts = (debt, today = "2026-11-05") => getDebtBadges(debt, today, byId).map((badge) => badge.text);
    assert.deepEqual(texts(person()), ["Мне должны"]);
    assert.deepEqual(texts(person({ direction: "borrowed" })), ["Я должен"]);
    assert.deepEqual(texts(person({ dueDate: "2026-11-01" })), ["Мне должны", "Просрочка 4 дня"]);
    assert.deepEqual(texts(person({ status: "closed" })), ["Мне должны", "Закрыт"]);
    assert.deepEqual(texts(person({ archived: true })), ["Мне должны", "В архиве"]);
    assert.deepEqual(texts(person({ accountId: "a2" })), ["Мне должны", "Аккаунт в архиве"]);
    assert.deepEqual(texts(person({ accountId: "нет" })), ["Мне должны", "Аккаунт не найден"]);
    assert.deepEqual(texts(person({ tracked: false, accountId: null })), ["Мне должны"], "без учёта денег про аккаунт не предупреждаем");
    assert.equal(getDebtBadges(person(), "2026-11-05", byId)[0].tone, "income");
    assert.equal(getDebtBadges(person({ direction: "borrowed" }), "2026-11-05", byId)[0].tone, "warn");
});

check("долги: аккаунты для погашения — действующие и той же валюты, первым аккаунт долга", () => {
    const accounts = [
        { id: "a0", icon: "💳", name: "Другой", currency: "RUB", archived: false },
        { id: "a1", icon: "💳", name: "Основной", currency: "RUB", archived: false },
        { id: "a2", icon: "💳", name: "Старый", currency: "RUB", archived: true },
        { id: "u", icon: "💵", name: "Доллары", currency: "USD", archived: false }
    ];
    assert.deepEqual(getRepayAccountOptions(accounts, person()).map((option) => option.id), ["a1", "a0"]);
    assert.deepEqual(getRepayAccountOptions(accounts, person({ accountId: "a2" })).map((option) => option.id), ["a0", "a1"]);
});

check("долги: тексты ошибок понятные", () => {
    for (const code of ["permission-denied", "unavailable", "not-found", "account-unavailable", "currency-mismatch", "debt-closed", "invalid-amount", "nothing-to-undo", "has-payments"]) {
        assert.notEqual(getDebtErrorMessage({ code }), getDebtErrorMessage({}), code);
    }
});

check("«Операции»: подписи операций долга зависят от стороны долга, сумма со знаком, значок рукопожатия", () => {
    const ctx = (direction) => ({ categoriesById: new Map(), accountsById: new Map([["a1", { name: "Основной" }]]), debtsById: new Map([["d1", { person: "Иван", direction }]]) });
    const op = (type) => ({ type, amountMinor: 500_000, accountId: "a1", debtId: "d1", note: "", tags: [] });
    const title = (type, direction) => describeTransaction(op(type), ctx(direction)).title;
    assert.equal(title("debt_out", "lent"), "Дал в долг");
    assert.equal(title("debt_in", "lent"), "Мне вернули долг");
    assert.equal(title("debt_in", "borrowed"), "Взял в долг");
    assert.equal(title("debt_out", "borrowed"), "Вернул долг");
    const out = describeTransaction(op("debt_out"), ctx("lent"));
    const incoming = describeTransaction(op("debt_in"), ctx("lent"));
    assert.equal(out.kind, "debt");
    assert.match(out.amountText, /^[−-]/, "ушедшие деньги — со знаком минус");
    assert.match(incoming.amountText, /^\+/, "пришедшие — со знаком плюс");
    assert.match(out.subtitle, /Иван · Основной/);
    assert.equal(out.icon, "🤝");
    const orphan = describeTransaction(op("debt_out"), { ...ctx("lent"), debtsById: new Map() });
    assert.equal(orphan.title, "Операция по долгу", "долг удалён — запись всё равно читается");
    assert.match(orphan.subtitle, /долг удалён/);
});

console.log(`\nГотово: ${passed} проверок прошли.`);
