/* ==============================
   #Описание
   ============================== */
/*
 * Кредиты: расчёты без DOM и Firebase. Нужны разделу «Кредиты и долги» и разделам, которые смотрят
 * в будущее (главная, прогноз). Все суммы — целые в минимальных единицах валюты (копейки).
 *
 * Кредит хранится в users/{uid}/credits:
 *   name, note, currency, accountId (с какого аккаунта платим), categoryId (категория вида «кредиты и долги»),
 *   principalMinor, rateBp (годовая ставка в сотых долях процента: 12,5 % — 1250), termMonths,
 *   paymentType («annuity» — аннуитетный, «differentiated» — дифференцированный), firstPaymentDate,
 *   archived, createdAt, updatedAt — условия кредита;
 *   ТЕКУЩЕЕ СОСТОЯНИЕ (меняется при каждом платеже): balanceMinor (остаток основного долга),
 *   termLeft (сколько платежей осталось), installmentMinor (для аннуитета — платёж, для дифференцированного —
 *   доля основного долга в каждом платеже), paymentsMade (сколько платежей по графику внесено),
 *   paidMinor (всего выплачено), interestPaidMinor (из них проценты), earlyPaidMinor (досрочно внесено),
 *   status («active» | «closed»), lastPaymentId (последний платёж; по цепочке — отмена платежа).
 *
 * СХЕМА РАСЧЁТА — стандартная месячная, как в большинстве банковских калькуляторов: проценты за период
 * = остаток × годовая ставка / 12, округление до копейки. Последний платёж закрывает остаток точно.
 * У банка итог может отличаться на копейки (он считает фактическое число дней), это нормально.
 * Досрочное погашение считается внесённым сразу после последнего платежа по графику: проценты
 * за неполный период не начисляются.
 *
 * Даты платежей — ежемесячно от даты первого платежа по номеру платежа (31-е в коротком месяце уходит
 * на конец месяца и не «съезжает»), как у автоплатежей.
 *
 * Экспортирует: PAYMENT_TYPES, NAME_MAX, NOTE_MAX, TERM_MAX, RATE_MAX_BP, STATE_FIELDS, annuityPayment, buildSchedule,
 * summarizeSchedule, initialState, canEditTerms, applyRegularPayment, applyEarlyPayment, simulateEarly, simulateExtra,
 * scheduleWithDates, nextPaymentDate, getOverdueDays, getRepaidPercent, getTotalInterest, snapshotState,
 * validateCreditDraft, toStoredCredit, filterCredits, summarizeCredits, parseRateToBp, formatRate.
 */

/* ==============================
   #Импорты
   ============================== */
import { MAX_MINOR } from "../utils/money.js";
import { daysBetween, isValidDateString } from "../utils/dates.js";
import { occurrenceAt } from "./autopays.model.js";

/* ==============================
   #Константы
   ============================== */
export const NAME_MAX = 60;
export const NOTE_MAX = 200;
export const TERM_MAX = 600;
export const RATE_MAX_BP = 10000;   // 100 % годовых — потолок формы

export const PAYMENT_TYPES = Object.freeze([
    { id: "annuity", title: "Аннуитетный", hint: "Платёж одинаковый весь срок" },
    { id: "differentiated", title: "Дифференцированный", hint: "Платёж уменьшается к концу срока" }
]);

/** Поля текущего состояния кредита: именно их сохраняет платёж «до» и возвращает отмена. */
export const STATE_FIELDS = Object.freeze([
    "balanceMinor", "termLeft", "installmentMinor", "paymentsMade", "paidMinor", "interestPaidMinor", "earlyPaidMinor", "status", "lastPaymentId"
]);

// Предел числа шагов при подборе срока: больше любого срока из формы, защита от бесконечного цикла.
const SIM_LIMIT = 1200;

/* ==============================
   #Расчёт графика
   ============================== */
const monthlyRate = (rateBp) => rateBp / 120000;

/** Аннуитетный платёж: остаток, годовая ставка (rateBp), срок в месяцах. Без процентов — равные доли с округлением вверх. */
export function annuityPayment(balanceMinor, rateBp, months) {
    const rate = monthlyRate(rateBp);
    if (rate === 0) return Math.ceil(balanceMinor / months);
    return Math.round((balanceMinor * rate) / (1 - Math.pow(1 + rate, -months)));
}

/**
 * График от текущего состояния plan: [{ index, principalMinor, interestMinor, paymentMinor, balanceAfterMinor }].
 * plan: { balanceMinor, rateBp, termLeft, paymentType, installmentMinor }.
 * extraMinor — добавка к каждому платежу сверх графика (для сценария «платить больше»).
 * График всегда заканчивается платежом, закрывающим остаток: на последнем плановом платеже или раньше.
 */
export function buildSchedule(plan, { extraMinor = 0 } = {}) {
    const rate = monthlyRate(plan.rateBp);
    const rows = [];
    let balance = plan.balanceMinor;
    for (let index = 1; balance > 0 && index <= Math.max(plan.termLeft, 1); index += 1) {
        const interest = Math.round(balance * rate);
        let principal = plan.paymentType === "annuity" ? plan.installmentMinor + extraMinor - interest : plan.installmentMinor + extraMinor;
        if (principal < 0) principal = 0;
        if (index === plan.termLeft || principal >= balance) principal = balance;
        balance -= principal;
        rows.push({ index, principalMinor: principal, interestMinor: interest, paymentMinor: principal + interest, balanceAfterMinor: balance });
    }
    return rows;
}

/** Итоги графика: { count, totalInterestMinor, totalPaymentMinor, firstPaymentMinor, lastPaymentMinor }. */
export function summarizeSchedule(rows) {
    return {
        count: rows.length,
        totalInterestMinor: rows.reduce((sum, row) => sum + row.interestMinor, 0),
        totalPaymentMinor: rows.reduce((sum, row) => sum + row.paymentMinor, 0),
        firstPaymentMinor: rows[0]?.paymentMinor ?? 0,
        lastPaymentMinor: rows.at(-1)?.paymentMinor ?? 0
    };
}

/* ==============================
   #Состояние кредита
   ============================== */
function freshPlan({ principalMinor, rateBp, termMonths, paymentType }) {
    return {
        balanceMinor: principalMinor,
        rateBp,
        termLeft: termMonths,
        paymentType,
        installmentMinor: paymentType === "annuity" ? annuityPayment(principalMinor, rateBp, termMonths) : Math.max(1, Math.floor(principalMinor / termMonths))
    };
}

/** Что видно в начале: платёж за платежом, как если бы первые `alreadyPaid` платежей уже были внесены. */
export function initialState(draft, alreadyPaid = 0) {
    const plan = freshPlan(draft);
    let state = {
        balanceMinor: plan.balanceMinor, termLeft: plan.termLeft, installmentMinor: plan.installmentMinor,
        paymentsMade: 0, paidMinor: 0, interestPaidMinor: 0, earlyPaidMinor: 0, status: "active", lastPaymentId: null
    };
    for (let step = 0; step < alreadyPaid; step += 1) {
        state = { ...state, ...applyRegularPayment({ ...draft, ...state }).next };
    }
    return state;
}

/** Условия (сумма, ставка, срок, тип, дата) можно менять, пока не было ни одного платежа. */
export function canEditTerms(credit) {
    return credit.paymentsMade === 0 && credit.earlyPaidMinor === 0 && !credit.lastPaymentId;
}

/** Состояние «до» — его сохраняет платёж, чтобы его можно было отменить. */
export function snapshotState(credit) {
    return Object.fromEntries(STATE_FIELDS.map((field) => [field, credit[field] ?? null]));
}

/** Платёж по графику: { next, payment } — новое состояние и разбивка платежа. Кредит закрывается, когда остаток нулевой. */
export function applyRegularPayment(credit) {
    const [row] = buildSchedule(credit);
    if (!row) throw new Error("Кредит уже закрыт.");
    const balanceMinor = credit.balanceMinor - row.principalMinor;
    const termLeft = credit.termLeft - 1;
    const closed = balanceMinor <= 0 || termLeft <= 0;
    return {
        next: {
            balanceMinor: closed ? 0 : balanceMinor,
            termLeft: closed ? 0 : termLeft,
            paymentsMade: credit.paymentsMade + 1,
            paidMinor: credit.paidMinor + row.paymentMinor,
            interestPaidMinor: credit.interestPaidMinor + row.interestMinor,
            status: closed ? "closed" : "active"
        },
        payment: { kind: "regular", number: credit.paymentsMade + 1, amountMinor: row.paymentMinor, principalMinor: row.principalMinor, interestMinor: row.interestMinor }
    };
}

/**
 * Досрочное погашение суммой amountMinor: остаток уменьшается сразу, график пересчитывается.
 * mode «term» — платёж прежний, срок короче; «payment» — срок прежний, платёж меньше.
 * Возвращает { next, payment } как applyRegularPayment.
 */
export function applyEarlyPayment(credit, amountMinor, mode) {
    if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > credit.balanceMinor) throw new Error("Сумма досрочного платежа — от копейки до остатка долга.");
    const balanceMinor = credit.balanceMinor - amountMinor;
    const base = { balanceMinor: 0, termLeft: 0, installmentMinor: credit.installmentMinor };

    let plan = base;
    if (balanceMinor > 0) {
        plan = { ...credit, balanceMinor };
        if (mode === "payment") {
            plan.installmentMinor = credit.paymentType === "annuity"
                ? annuityPayment(balanceMinor, credit.rateBp, credit.termLeft)
                : Math.max(1, Math.floor(balanceMinor / credit.termLeft));
        } else {
            plan.termLeft = credit.paymentType === "annuity"
                ? buildSchedule({ ...plan, termLeft: SIM_LIMIT }).length
                : Math.ceil(balanceMinor / credit.installmentMinor);
        }
    }
    const closed = balanceMinor <= 0;
    return {
        next: {
            balanceMinor: plan.balanceMinor, termLeft: plan.termLeft, installmentMinor: plan.installmentMinor,
            paidMinor: credit.paidMinor + amountMinor, earlyPaidMinor: credit.earlyPaidMinor + amountMinor, status: closed ? "closed" : "active"
        },
        payment: { kind: "early", number: null, amountMinor, principalMinor: amountMinor, interestMinor: 0, mode: closed ? "full" : mode }
    };
}

/* ==============================
   #Сценарии «что если»
   ============================== */
/** Сравнение двух графиков: { months, interestMinor } — на сколько месяцев короче и сколько процентов сэкономлено. */
function compare(baseRows, newRows) {
    return {
        months: baseRows.length - newRows.length,
        interestMinor: summarizeSchedule(baseRows).totalInterestMinor - summarizeSchedule(newRows).totalInterestMinor
    };
}

/** Разовое досрочное погашение: что будет с платежом, сроком и процентами. Ничего не сохраняет. */
export function simulateEarly(credit, amountMinor, mode) {
    const baseRows = buildSchedule(credit);
    const { next } = applyEarlyPayment(credit, amountMinor, mode);
    const newRows = next.balanceMinor > 0 ? buildSchedule({ ...credit, ...next }) : [];
    return { rows: newRows, ...compare(baseRows, newRows), installmentMinor: newRows[0]?.paymentMinor ?? 0, closes: next.balanceMinor === 0 };
}

/** «Платить на extraMinor больше каждый месяц»: новый график и экономия. Ничего не сохраняет. */
export function simulateExtra(credit, extraMinor) {
    const baseRows = buildSchedule(credit);
    const newRows = buildSchedule(credit, { extraMinor });
    return { rows: newRows, ...compare(baseRows, newRows), installmentMinor: newRows[0]?.paymentMinor ?? 0 };
}

/* ==============================
   #Даты
   ============================== */
const schedulePlan = (credit) => ({ unit: "month", every: 1, startDate: credit.firstPaymentDate });

/** Дата ближайшего платежа по графику или null, если кредит закрыт. */
export function nextPaymentDate(credit) {
    return credit.status === "closed" ? null : occurrenceAt(schedulePlan(credit), credit.paymentsMade);
}

/** Оставшийся график с номерами и датами платежей. */
export function scheduleWithDates(credit, options) {
    return buildSchedule(credit, options).map((row) => ({
        ...row, number: credit.paymentsMade + row.index, date: occurrenceAt(schedulePlan(credit), credit.paymentsMade + row.index - 1)
    }));
}

/** Сколько дней платёж просрочен (0, если срок не наступил или кредит закрыт). */
export function getOverdueDays(credit, today) {
    const date = nextPaymentDate(credit);
    return date && date < today ? daysBetween(date, today) : 0;
}

/** Сколько основного долга погашено, % (целое число от 0 до 100). */
export function getRepaidPercent(credit) {
    if (!credit.principalMinor) return 0;
    return Math.max(0, Math.min(100, Math.floor(((credit.principalMinor - credit.balanceMinor) / credit.principalMinor) * 100)));
}

/** Вся переплата по кредиту: выплаченные проценты плюс проценты оставшегося графика. */
export function getTotalInterest(credit) {
    return credit.interestPaidMinor + summarizeSchedule(buildSchedule(credit)).totalInterestMinor;
}

/* ==============================
   #Ставка в форме
   ============================== */
/** «12,5» → 1250. Принимает запятую и точку, до двух знаков. Пустое поле — null. */
export function parseRateToBp(text) {
    const raw = String(text ?? "").trim().replace(",", ".").replace(/\s/g, "").replace("%", "");
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
    return Math.round(Number(raw) * 100);
}

/** 1250 → «12,5»; 1200 → «12»; 0 → «0». */
export function formatRate(rateBp) {
    return String(rateBp / 100).replace(".", ",");
}

/* ==============================
   #Проверка формы
   ============================== */
/**
 * draft: { name, note, principalMinor, rateBp, termMonths, paymentType, firstPaymentDate, alreadyPaid, accountId, categoryId }.
 * ctx: { accounts, categoriesById, today, editing } — editing: правка существующего кредита (ему разрешено
 * остаться на архивном аккаунте и в архивной категории; условия при начатых платежах не проверяются).
 */
export function validateCreditDraft(draft, { accounts, categoriesById, today, editing = null }) {
    const errors = {};
    const name = String(draft.name ?? "").trim();
    if (!name) errors.name = "Введите название.";
    else if (name.length > NAME_MAX) errors.name = `Название — не длиннее ${NAME_MAX} символов.`;
    if (String(draft.note ?? "").length > NOTE_MAX) errors.note = `Комментарий — не длиннее ${NOTE_MAX} символов.`;

    const account = accounts.find((item) => item.id === draft.accountId);
    if (!account || (account.archived && draft.accountId !== editing?.accountId)) errors.accountId = "Выберите аккаунт.";
    else if (editing && account.currency !== editing.currency) errors.accountId = "Валюта аккаунта должна совпадать с валютой кредита.";

    const category = categoriesById.get(draft.categoryId);
    if (!category) errors.categoryId = "Выберите категорию.";
    else if (category.type !== "debt") errors.categoryId = "Нужна категория вида «Кредиты и долги».";
    else if (draft.categoryId !== editing?.categoryId && (category.archived || category.hidden)) errors.categoryId = "Эта категория в архиве или скрыта.";

    if (editing && !canEditTerms(editing)) return errors;   // условия уже «зафиксированы» платежами

    if (!Number.isInteger(draft.termMonths) || draft.termMonths < 1 || draft.termMonths > TERM_MAX) errors.termMonths = `Срок — от 1 до ${TERM_MAX} месяцев.`;
    if (!Number.isInteger(draft.principalMinor) || draft.principalMinor <= 0 || draft.principalMinor > MAX_MINOR) errors.principal = "Введите сумму кредита больше нуля.";
    else if (!errors.termMonths && draft.principalMinor < draft.termMonths) errors.principal = "Сумма слишком мала для такого срока.";
    if (!Number.isInteger(draft.rateBp) || draft.rateBp < 0 || draft.rateBp > RATE_MAX_BP) errors.rate = "Ставка — от 0 до 100 % годовых.";
    if (!PAYMENT_TYPES.some((type) => type.id === draft.paymentType)) errors.paymentType = "Выберите тип платежа.";

    if (!isValidDateString(draft.firstPaymentDate)) errors.firstPaymentDate = "Выберите дату первого платежа.";
    else if (daysBetween(draft.firstPaymentDate, today) > 366 * 10 || daysBetween(today, draft.firstPaymentDate) > 366 * 2) {
        errors.firstPaymentDate = "Дата первого платежа — не раньше 10 лет назад и не позже 2 лет вперёд.";
    }

    if (!editing) {
        const paid = draft.alreadyPaid;
        if (!Number.isInteger(paid) || paid < 0) errors.alreadyPaid = "Введите число платежей, 0 или больше.";
        else if (!errors.termMonths && paid >= draft.termMonths) errors.alreadyPaid = "Внесённых платежей должно быть меньше срока: иначе кредит уже выплачен.";
    }
    return errors;
}

/** Готовит запись к сохранению: условия кредита и текущее состояние (initialState). */
export function toStoredCredit(draft, { editing = null } = {}) {
    const base = {
        name: String(draft.name).replace(/\s+/g, " ").trim(),
        note: String(draft.note ?? "").trim(),
        accountId: draft.accountId,
        categoryId: draft.categoryId
    };
    if (editing && !canEditTerms(editing)) return base;   // условия не меняются: только название, комментарий, аккаунт и категория
    const terms = {
        principalMinor: draft.principalMinor, rateBp: draft.rateBp, termMonths: draft.termMonths,
        paymentType: draft.paymentType, firstPaymentDate: draft.firstPaymentDate
    };
    return { ...base, ...terms, ...initialState(terms, editing ? 0 : draft.alreadyPaid) };
}

/* ==============================
   #Фильтры и сводки
   ============================== */
/** Вкладки: «active» — действующие, «closed» — закрытые и архивные. Архивные скрыты из действующих. */
export function filterCredits(list, tab) {
    return list.filter((credit) => (tab === "active" ? credit.status === "active" && !credit.archived : credit.status === "closed" || credit.archived));
}

/**
 * Общие цифры по действующим кредитам в одной валюте: остаток долга, платежи ближайшего месяца
 * (по одному ближайшему платежу каждого кредита, если он приходится на этот месяц или раньше) и остаток процентов.
 * month: { year, month } текущий месяц; «раньше» — просроченные платежи тоже считаются.
 */
export function summarizeCredits(list, { year, month }, currency) {
    const monthEnd = `${year}-${String(month).padStart(2, "0")}-31`;
    const result = { balanceMinor: 0, dueMinor: 0, interestLeftMinor: 0, count: 0 };
    for (const credit of list) {
        if (credit.status !== "active" || credit.archived || credit.currency !== currency) continue;
        const rows = buildSchedule(credit);
        result.count += 1;
        result.balanceMinor += credit.balanceMinor;
        result.interestLeftMinor += summarizeSchedule(rows).totalInterestMinor;
        if (nextPaymentDate(credit) <= monthEnd) result.dueMinor += rows[0]?.paymentMinor ?? 0;
    }
    return result;
}
