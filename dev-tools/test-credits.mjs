/* ==============================
   #Описание
   ============================== */
/*
 * Проверка расчётов кредитов без браузера: services/credits.model.js.
 * Эталонные значения считаются независимо от проверяемого кода (известные цифры банковских
 * калькуляторов и отдельный цикл на числах с плавающей точкой), а не теми же функциями.
 * Запуск из корня проекта:  node dev-tools/test-credits.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import {
    annuityPayment, applyEarlyPayment, applyRegularPayment, buildSchedule, canEditTerms, filterCredits, formatRate,
    getOverdueDays, getRepaidPercent, getTotalInterest, initialState, nextPaymentDate, parseRateToBp, scheduleWithDates,
    simulateEarly, simulateExtra, snapshotState, summarizeCredits, summarizeSchedule, toStoredCredit, validateCreditDraft
} from "../js/services/credits.model.js";

/* ==============================
   #Проверки
   ============================== */
let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

const MILLION = 100_000_000;   // 1 000 000 ₽ в копейках
const terms = (extra = {}) => ({ principalMinor: MILLION, rateBp: 1200, termMonths: 12, paymentType: "annuity", firstPaymentDate: "2026-11-10", ...extra });
const credit = (extra = {}, alreadyPaid = 0) => ({
    name: "Кредит", note: "", currency: "RUB", accountId: "a1", categoryId: "c1", archived: false,
    ...terms(extra), ...initialState(terms(extra), alreadyPaid), ...extra
});
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

/** Эталон на числах с плавающей точкой: те же правила, но без округления по месяцам. */
function referenceAnnuity(principal, annualPercent, months) {
    const rate = annualPercent / 100 / 12;
    return (principal * rate) / (1 - Math.pow(1 + rate, -months));
}

check("аннуитет 1 000 000 ₽, 12 %, 12 месяцев: платёж 88 848,79 ₽ (известное значение калькуляторов)", () => {
    assert.equal(annuityPayment(MILLION, 1200, 12), 8_884_879);
    assert.equal(Math.round(referenceAnnuity(MILLION, 12, 12)), 8_884_879);
});

check("график аннуитета: 12 платежей, основной долг в сумме равен кредиту, остаток в конце 0, платёж одинаковый", () => {
    const rows = buildSchedule(credit());
    assert.equal(rows.length, 12);
    assert.equal(sum(rows, "principalMinor"), MILLION);
    assert.equal(rows.at(-1).balanceAfterMinor, 0);
    assert.ok(rows.slice(0, 11).every((row) => row.paymentMinor === 8_884_879));
    // последний платёж отличается от остальных на копейки (закрывает остаток точно)
    assert.ok(Math.abs(rows.at(-1).paymentMinor - 8_884_879) <= 12);
    // первый платёж: проценты = 1 000 000 × 1 % = 10 000 ₽
    assert.equal(rows[0].interestMinor, 1_000_000);
    assert.equal(rows[0].principalMinor, 8_884_879 - 1_000_000);
});

check("переплата аннуитета совпадает с ручным расчётом (платёж × 12 − сумма) с точностью до копеек округления", () => {
    const summary = summarizeSchedule(buildSchedule(credit()));
    const manual = Math.round(referenceAnnuity(MILLION, 12, 12)) * 12 - MILLION;   // 6 618 548 копеек
    assert.ok(Math.abs(summary.totalInterestMinor - manual) <= 12, `${summary.totalInterestMinor} против ${manual}`);
    assert.equal(summary.totalPaymentMinor, MILLION + summary.totalInterestMinor);
});

check("дифференцированный: доля основного долга одинаковая, платёж убывает, проценты 65 000 ₽ (известное значение)", () => {
    const rows = buildSchedule(credit({ paymentType: "differentiated" }));
    assert.equal(rows.length, 12);
    assert.equal(sum(rows, "principalMinor"), MILLION);
    assert.equal(rows[0].principalMinor, 8_333_333);
    assert.equal(rows[0].paymentMinor, 8_333_333 + 1_000_000, "первый платёж: 83 333,33 + 10 000 ₽");
    for (let i = 1; i < 12; i += 1) assert.ok(rows[i].paymentMinor <= rows[i - 1].paymentMinor + 4, "платёж не растёт");
    assert.ok(Math.abs(summarizeSchedule(rows).totalInterestMinor - 6_500_000) <= 12, "65 000 ₽");
});

check("без процентов: платёж — равные доли, переплата 0, остаток закрывается точно", () => {
    const rows = buildSchedule(credit({ rateBp: 0, principalMinor: 12_000_000 }));
    assert.equal(rows.length, 12);
    assert.ok(rows.every((row) => row.interestMinor === 0 && row.paymentMinor === 1_000_000));
    assert.equal(rows.at(-1).balanceAfterMinor, 0);
});

check("сумма, которая не делится на срок: последний платёж закрывает остаток без копеечных хвостов", () => {
    for (const paymentType of ["annuity", "differentiated"]) {
        const rows = buildSchedule(credit({ paymentType, principalMinor: 1_000_001, rateBp: 1350, termMonths: 7 }));
        assert.equal(rows.length, 7);
        assert.equal(sum(rows, "principalMinor"), 1_000_001);
        assert.equal(rows.at(-1).balanceAfterMinor, 0);
    }
});

check("платёж по графику: остаток уменьшается на основной долг, проценты копятся отдельно, цепочка закрывает кредит ровно за срок", () => {
    let state = credit();
    const planned = buildSchedule(state);
    let totalPaid = 0;
    for (let n = 1; n <= 12; n += 1) {
        const { next, payment } = applyRegularPayment(state);
        assert.equal(payment.number, n);
        assert.equal(payment.amountMinor, planned[n - 1].paymentMinor, "платёж равен строке графика");
        assert.equal(payment.amountMinor, payment.principalMinor + payment.interestMinor);
        state = { ...state, ...next };
        totalPaid += payment.amountMinor;
    }
    assert.equal(state.status, "closed");
    assert.equal(state.balanceMinor, 0);
    assert.equal(state.termLeft, 0);
    assert.equal(state.paidMinor, totalPaid);
    assert.equal(state.paidMinor - state.interestPaidMinor, MILLION, "выплаченный основной долг равен кредиту");
    assert.throws(() => applyRegularPayment(state), /закрыт/);
});

check("начальное состояние «уже внесено N платежей» совпадает с N платежами подряд", () => {
    const manual = (() => { let s = credit(); for (let i = 0; i < 4; i += 1) s = { ...s, ...applyRegularPayment(s).next }; return s; })();
    const fromInitial = credit({}, 4);
    for (const field of ["balanceMinor", "termLeft", "paymentsMade", "paidMinor", "interestPaidMinor", "status"]) assert.equal(fromInitial[field], manual[field], field);
    assert.equal(fromInitial.paymentsMade, 4);
});

check("досрочное погашение «уменьшить платёж»: срок прежний, платёж меньше, график закрывается ровно", () => {
    const state = credit({}, 3);   // осталось 9 платежей
    const { next, payment } = applyEarlyPayment(state, 20_000_000, "payment");
    assert.equal(next.balanceMinor, state.balanceMinor - 20_000_000);
    assert.equal(next.termLeft, 9);
    assert.ok(next.installmentMinor < state.installmentMinor);
    assert.equal(next.installmentMinor, annuityPayment(next.balanceMinor, 1200, 9));
    assert.equal(payment.kind, "early");
    assert.equal(payment.amountMinor, 20_000_000);
    const rows = buildSchedule({ ...state, ...next });
    assert.equal(rows.length, 9);
    assert.equal(rows.at(-1).balanceAfterMinor, 0);
});

check("досрочное погашение «уменьшить срок»: платёж прежний, срок короче, срок совпадает с независимым подсчётом", () => {
    const state = credit({}, 3);
    const { next } = applyEarlyPayment(state, 20_000_000, "term");
    assert.equal(next.installmentMinor, state.installmentMinor);
    assert.ok(next.termLeft < 9);
    // независимый подсчёт: сколько месяцев нужно платить прежний платёж, пока долг не исчезнет
    let balance = next.balanceMinor;
    let months = 0;
    while (balance > 0 && months < 1000) { balance = balance * (1 + 0.01) - state.installmentMinor; months += 1; }
    assert.equal(next.termLeft, months);
    assert.equal(buildSchedule({ ...state, ...next }).length, next.termLeft);
});

check("досрочное погашение дифференцированного: срок — остаток/доля, платёж — остаток/срок", () => {
    const state = credit({ paymentType: "differentiated" }, 3);
    const byTerm = applyEarlyPayment(state, 20_000_000, "term").next;
    assert.equal(byTerm.installmentMinor, state.installmentMinor);
    assert.equal(byTerm.termLeft, Math.ceil(byTerm.balanceMinor / state.installmentMinor));
    const byPayment = applyEarlyPayment(state, 20_000_000, "payment").next;
    assert.equal(byPayment.termLeft, 9);
    assert.equal(byPayment.installmentMinor, Math.floor(byPayment.balanceMinor / 9));
});

check("досрочное погашение на весь остаток закрывает кредит; сверх остатка и ноль не принимаются", () => {
    const state = credit({}, 3);
    const { next, payment } = applyEarlyPayment(state, state.balanceMinor, "term");
    assert.equal(next.status, "closed");
    assert.equal(next.balanceMinor, 0);
    assert.equal(payment.mode, "full");
    assert.throws(() => applyEarlyPayment(state, state.balanceMinor + 1, "term"));
    assert.throws(() => applyEarlyPayment(state, 0, "term"));
    assert.throws(() => applyEarlyPayment(state, 1.5, "term"));
});

check("сколько сэкономлю при разовом досрочном: проценты оставшегося графика до и после совпадают с разницей", () => {
    const state = credit({}, 3);
    const before = summarizeSchedule(buildSchedule(state)).totalInterestMinor;
    for (const mode of ["term", "payment"]) {
        const result = simulateEarly(state, 20_000_000, mode);
        const after = summarizeSchedule(result.rows).totalInterestMinor;
        assert.equal(result.interestMinor, before - after);
        assert.ok(result.interestMinor > 0, "досрочное всегда экономит проценты");
    }
    assert.ok(simulateEarly(state, 20_000_000, "term").months > 0, "срок сокращается");
    assert.equal(simulateEarly(state, 20_000_000, "payment").months, 0, "срок прежний");
    assert.equal(simulateEarly(state, state.balanceMinor, "term").closes, true);
});

check("«платить на X больше»: срок и проценты уменьшаются, платёж на X больше, остаток закрывается точно", () => {
    const state = credit({ termMonths: 24, principalMinor: 50_000_000, rateBp: 1500 });
    const base = summarizeSchedule(buildSchedule(state));
    const result = simulateExtra(state, 1_000_000);
    assert.ok(result.months > 0 && result.interestMinor > 0);
    assert.equal(result.installmentMinor, state.installmentMinor + 1_000_000);
    assert.equal(result.rows.at(-1).balanceAfterMinor, 0);
    assert.equal(sum(result.rows, "principalMinor"), 50_000_000);
    assert.equal(result.interestMinor, base.totalInterestMinor - summarizeSchedule(result.rows).totalInterestMinor);
    assert.equal(simulateExtra(state, 0).months, 0, "добавка 0 ничего не меняет");
});

check("даты платежей: ежемесячно от первой даты, 31-е уходит на конец короткого месяца и не «съезжает»", () => {
    const state = credit({ firstPaymentDate: "2026-01-31", termMonths: 5 });
    assert.deepEqual(scheduleWithDates(state).map((row) => row.date), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"]);
    const afterTwo = credit({ firstPaymentDate: "2026-01-31", termMonths: 5 }, 2);
    assert.equal(nextPaymentDate(afterTwo), "2026-03-31");
    assert.equal(scheduleWithDates(afterTwo)[0].number, 3, "нумерация продолжается");
    assert.equal(nextPaymentDate({ ...afterTwo, status: "closed" }), null);
});

check("просрочка и доля погашенного", () => {
    const state = credit({ firstPaymentDate: "2026-10-01" });
    assert.equal(getOverdueDays(state, "2026-10-01"), 0, "в день платежа ещё не просрочка");
    assert.equal(getOverdueDays(state, "2026-10-04"), 3);
    assert.equal(getOverdueDays({ ...state, status: "closed" }, "2027-01-01"), 0);
    assert.equal(getRepaidPercent(credit()), 0);
    assert.equal(getRepaidPercent({ ...credit(), balanceMinor: MILLION / 2 }), 50);
    assert.equal(getRepaidPercent({ ...credit(), balanceMinor: 0 }), 100);
});

check("полная переплата = выплаченные проценты + проценты оставшегося графика и не меняется от платежей по графику", () => {
    const fresh = getTotalInterest(credit());
    const afterThree = getTotalInterest(credit({}, 3));
    assert.ok(Math.abs(fresh - afterThree) <= 12, `${fresh} и ${afterThree}`);
});

check("снимок состояния «до» восстанавливает кредит после платежа", () => {
    const state = credit({}, 2);
    const before = snapshotState(state);
    const { next } = applyRegularPayment(state);
    const paid = { ...state, ...next };
    assert.notDeepEqual(snapshotState(paid), before);
    assert.deepEqual(snapshotState({ ...paid, ...before }), before);
    assert.deepEqual(buildSchedule({ ...paid, ...before }), buildSchedule(state));
});

check("ставка в форме: запятая и точка, до двух знаков, процент, пустое — null", () => {
    assert.equal(parseRateToBp("12,5"), 1250);
    assert.equal(parseRateToBp("12.5%"), 1250);
    assert.equal(parseRateToBp(" 9 "), 900);
    assert.equal(parseRateToBp("0"), 0);
    assert.equal(parseRateToBp("7,25"), 725);
    assert.equal(parseRateToBp("7,255"), null);
    assert.equal(parseRateToBp(""), null);
    assert.equal(parseRateToBp("abc"), null);
    assert.equal(parseRateToBp("-3"), null);
    assert.equal(formatRate(1250), "12,5");
    assert.equal(formatRate(1200), "12");
    assert.equal(formatRate(0), "0");
});

const accounts = [{ id: "a1", currency: "RUB", archived: false }, { id: "a2", currency: "RUB", archived: true }];
const categoriesById = new Map([
    ["c1", { id: "c1", type: "debt", archived: false }],
    ["c2", { id: "c2", type: "expense", archived: false }],
    ["c3", { id: "c3", type: "debt", archived: true }]
]);
const draft = (extra = {}) => ({ name: "Ипотека", note: "", ...terms(), alreadyPaid: 0, accountId: "a1", categoryId: "c1", ...extra });
const validate = (d, extra = {}) => validateCreditDraft(d, { accounts, categoriesById, today: "2026-10-10", ...extra });

check("проверка формы: корректный черновик проходит", () => {
    assert.deepEqual(validate(draft()), {});
    assert.deepEqual(validate(draft({ rateBp: 0, alreadyPaid: 5, firstPaymentDate: "2026-05-10" })), {});
});

check("проверка формы: название, аккаунт, категория (только «кредиты и долги»)", () => {
    assert.ok(validate(draft({ name: " " })).name);
    assert.ok(validate(draft({ name: "н".repeat(61) })).name);
    assert.ok(validate(draft({ accountId: "a2" })).accountId, "архивный аккаунт новому нельзя");
    assert.ok(validate(draft({ accountId: "" })).accountId);
    assert.ok(validate(draft({ categoryId: "c2" })).categoryId, "расходная категория не подходит");
    assert.ok(validate(draft({ categoryId: "c3" })).categoryId, "архивная категория");
    assert.ok(validate(draft({ categoryId: "" })).categoryId);
});

check("проверка формы: сумма, ставка, срок, тип, дата, внесённые платежи", () => {
    assert.ok(validate(draft({ principalMinor: 0 })).principal);
    assert.ok(validate(draft({ principalMinor: 5, termMonths: 12 })).principal, "меньше копейки на месяц");
    assert.ok(validate(draft({ rateBp: -1 })).rate);
    assert.ok(validate(draft({ rateBp: 10001 })).rate);
    assert.ok(validate(draft({ rateBp: null })).rate);
    assert.equal(validate(draft({ rateBp: 10000 })).rate, undefined);
    assert.ok(validate(draft({ termMonths: 0 })).termMonths);
    assert.ok(validate(draft({ termMonths: 601 })).termMonths);
    assert.ok(validate(draft({ paymentType: "other" })).paymentType);
    assert.ok(validate(draft({ firstPaymentDate: "" })).firstPaymentDate);
    assert.ok(validate(draft({ firstPaymentDate: "2010-01-01" })).firstPaymentDate);
    assert.ok(validate(draft({ firstPaymentDate: "2030-01-01" })).firstPaymentDate);
    assert.ok(validate(draft({ alreadyPaid: -1 })).alreadyPaid);
    assert.ok(validate(draft({ alreadyPaid: 12 })).alreadyPaid, "внесены все платежи — кредит уже выплачен");
    assert.equal(validate(draft({ alreadyPaid: 11 })).alreadyPaid, undefined);
});

check("правка: пока нет платежей условия меняются, после первого платежа остаются только название, комментарий, аккаунт и категория", () => {
    const fresh = credit();
    assert.equal(canEditTerms(fresh), true);
    assert.ok(validate(draft({ termMonths: 0 }), { editing: fresh }).termMonths, "условия проверяются");

    const started = credit({}, 2);
    assert.equal(canEditTerms(started), false);
    assert.deepEqual(validate(draft({ termMonths: 0, principalMinor: 0 }), { editing: started }), {}, "условия не проверяются, они не сохранятся");
    assert.deepEqual(Object.keys(toStoredCredit(draft({ termMonths: 99 }), { editing: started })).sort(), ["accountId", "categoryId", "name", "note"]);

    const archivedAccount = { ...started, accountId: "a2" };
    assert.equal(validate(draft({ accountId: "a2" }), { editing: archivedAccount }).accountId, undefined, "прежний архивный аккаунт остаётся");
});

check("toStoredCredit: новое — условия и состояние; при правке до платежей состояние пересчитывается", () => {
    const stored = toStoredCredit(draft({ name: "  Ипотека   дом ", alreadyPaid: 3 }));
    assert.equal(stored.name, "Ипотека дом");
    assert.equal(stored.paymentsMade, 3);
    assert.equal(stored.status, "active");
    assert.equal(stored.lastPaymentId, null);
    assert.equal(stored.termLeft, 9);

    const edited = toStoredCredit(draft({ termMonths: 24, alreadyPaid: 7 }), { editing: credit() });
    assert.equal(edited.termMonths, 24);
    assert.equal(edited.paymentsMade, 0, "при правке «внесено платежей» игнорируется");
    assert.equal(edited.termLeft, 24);
});

check("вкладки и общие цифры по действующим кредитам", () => {
    const list = [
        { id: "a", ...credit({ firstPaymentDate: "2026-10-20" }) },
        { id: "b", ...credit({ firstPaymentDate: "2026-12-05" }) },
        { id: "c", ...credit(), status: "closed", balanceMinor: 0 },
        { id: "d", ...credit(), archived: true }
    ];
    assert.deepEqual(filterCredits(list, "active").map((item) => item.id), ["a", "b"]);
    assert.deepEqual(filterCredits(list, "closed").map((item) => item.id), ["c", "d"]);
    const totals = summarizeCredits(list, { year: 2026, month: 10 }, "RUB");
    assert.equal(totals.count, 2);
    assert.equal(totals.balanceMinor, 2 * MILLION);
    assert.equal(totals.dueMinor, 8_884_879, "в октябре платёж только у первого кредита");
    assert.ok(totals.interestLeftMinor > 0);
    assert.equal(summarizeCredits(list, { year: 2026, month: 10 }, "USD").count, 0, "чужая валюта не входит");
});

console.log(`\nГотово: ${passed} проверок прошли.`);
