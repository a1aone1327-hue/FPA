/* ==============================
   #Описание
   ============================== */
/*
 * Долги между людьми: расчёты без DOM и Firebase. Все суммы — целые в минимальных единицах валюты (копейки).
 *
 * Долг хранится в users/{uid}/debts:
 *   direction («lent» — я дал в долг, мне должны; «borrowed» — я взял в долг, должен я), person (кому или у кого),
 *   note, currency, principalMinor (сколько занято), balanceMinor (сколько ещё не возвращено),
 *   repaidMinor (сколько возвращено; всегда principal = balance + repaid), startDate (день, когда деньги перешли),
 *   dueDate (вернуть до; необязательно), status («active» | «closed»), archived,
 *   tracked (учитывать деньги на аккаунтах), accountId и openingTransactionId (только при tracked: аккаунт и операция
 *   выдачи или получения), lastPaymentId (последнее погашение; по цепочке — отмена).
 *
 * ОПЕРАЦИИ. Если долг tracked, выдача, получение и каждое погашение — операции особых видов «debt_out» (деньги ушли
 * с аккаунта) и «debt_in» (деньги пришли на аккаунт) с признаком debtId. Они меняют остаток аккаунта, но в доходы и
 * расходы не входят: одолженные деньги не траты и не заработок. Если долг не tracked (долг уже был, деньги на
 * аккаунтах учитывать не нужно), это просто записная книжка остатков без операций.
 *
 *   выдал в долг (lent)         → «debt_out»,   мне вернули      → «debt_in»
 *   взял в долг (borrowed)      → «debt_in»,    я вернул         → «debt_out»
 *
 * Экспортирует: DIRECTIONS, PERSON_MAX, NOTE_MAX, STATE_FIELDS, openingType, repaymentType, applyRepayment,
 * snapshotState, getOverdueDays, getRepaidPercent, validateDebtDraft, toStoredDebt, filterDebts, sortDebts, summarizeDebts.
 */

/* ==============================
   #Импорты
   ============================== */
import { MAX_MINOR } from "../utils/money.js";
import { daysBetween, isValidDateString } from "../utils/dates.js";

/* ==============================
   #Константы
   ============================== */
export const PERSON_MAX = 60;
export const NOTE_MAX = 200;

export const DIRECTIONS = Object.freeze([
    { id: "lent", title: "Я дал в долг", summaryTitle: "Мне должны", personLabel: "Кому одолжил" },
    { id: "borrowed", title: "Я взял в долг", summaryTitle: "Я должен", personLabel: "У кого занял" }
]);

/** Поля текущего состояния: именно их сохраняет погашение «до» и возвращает отмена. */
export const STATE_FIELDS = Object.freeze(["balanceMinor", "repaidMinor", "status", "lastPaymentId"]);

/* ==============================
   #Операции
   ============================== */
/** Вид операции при выдаче или получении денег: выдал — деньги ушли, взял — пришли. */
export const openingType = (direction) => (direction === "lent" ? "debt_out" : "debt_in");

/** Вид операции при погашении: мне вернули — деньги пришли, я вернул — ушли. */
export const repaymentType = (direction) => (direction === "lent" ? "debt_in" : "debt_out");

/* ==============================
   #Состояние
   ============================== */
/** Состояние «до» — его сохраняет погашение, чтобы его можно было отменить. */
export function snapshotState(debt) {
    return Object.fromEntries(STATE_FIELDS.map((field) => [field, debt[field] ?? null]));
}

/**
 * Погашение суммой amountMinor (частичное или полное): { next, payment } — новое состояние и запись о платеже.
 * Долг закрывается, когда остаток нулевой. Больше остатка вернуть нельзя.
 */
export function applyRepayment(debt, amountMinor) {
    if (debt.status !== "active") throw new Error("Долг уже закрыт.");
    if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > debt.balanceMinor) throw new Error("Сумма — от копейки до остатка долга.");
    const balanceMinor = debt.balanceMinor - amountMinor;
    return {
        next: { balanceMinor, repaidMinor: debt.repaidMinor + amountMinor, status: balanceMinor === 0 ? "closed" : "active" },
        payment: { kind: "repay", amountMinor }
    };
}

/** Сколько дней долг просрочен (0, если срока нет, он не наступил или долг закрыт). Срок «до» включительно. */
export function getOverdueDays(debt, today) {
    if (debt.status !== "active" || !debt.dueDate || debt.dueDate >= today) return 0;
    return daysBetween(debt.dueDate, today);
}

/** Сколько возвращено, % (целое число от 0 до 100). */
export function getRepaidPercent(debt) {
    if (!debt.principalMinor) return 0;
    return Math.max(0, Math.min(100, Math.floor((debt.repaidMinor / debt.principalMinor) * 100)));
}

/* ==============================
   #Проверка формы
   ============================== */
/**
 * draft: { direction, person, note, principalMinor, startDate, dueDate, tracked, accountId }.
 * ctx: { accounts, today, editing } — editing: правка существующего долга; тогда проверяются только
 * человек, комментарий и срок: сумма, дата, вид и учёт денег после создания не меняются.
 */
export function validateDebtDraft(draft, { accounts, today, editing = null }) {
    const errors = {};
    const person = String(draft.person ?? "").trim();
    if (!person) errors.person = "Введите имя.";
    else if (person.length > PERSON_MAX) errors.person = `Имя — не длиннее ${PERSON_MAX} символов.`;
    if (String(draft.note ?? "").length > NOTE_MAX) errors.note = `Комментарий — не длиннее ${NOTE_MAX} символов.`;

    const startDate = editing ? editing.startDate : draft.startDate;
    if (draft.dueDate) {
        if (!isValidDateString(draft.dueDate)) errors.dueDate = "Выберите срок возврата.";
        else if (isValidDateString(startDate) && draft.dueDate < startDate) errors.dueDate = "Срок не может быть раньше даты долга.";
    }
    if (editing) return errors;

    if (!DIRECTIONS.some((item) => item.id === draft.direction)) errors.direction = "Выберите: дали вы или взяли.";
    if (!Number.isInteger(draft.principalMinor) || draft.principalMinor <= 0 || draft.principalMinor > MAX_MINOR) errors.principal = "Введите сумму больше нуля.";

    if (!isValidDateString(draft.startDate)) errors.startDate = "Выберите дату.";
    else if (draft.startDate > today) errors.startDate = "Дата долга не может быть в будущем.";
    else if (daysBetween(draft.startDate, today) > 366 * 10) errors.startDate = "Дата — не раньше 10 лет назад.";

    if (draft.tracked) {
        const account = accounts.find((item) => item.id === draft.accountId);
        if (!account || account.archived) errors.accountId = "Выберите аккаунт.";
    }
    return errors;
}

/**
 * Готовит запись к сохранению. Новый долг получает начальное состояние (остаток равен сумме);
 * при правке сохраняются только человек, комментарий и срок.
 */
export function toStoredDebt(draft, { editing = null } = {}) {
    const base = {
        person: String(draft.person).replace(/\s+/g, " ").trim(),
        note: String(draft.note ?? "").trim(),
        dueDate: draft.dueDate || null
    };
    if (editing) return base;
    return {
        ...base,
        direction: draft.direction,
        principalMinor: draft.principalMinor,
        balanceMinor: draft.principalMinor,
        repaidMinor: 0,
        startDate: draft.startDate,
        tracked: Boolean(draft.tracked),
        accountId: draft.tracked ? draft.accountId : null,
        status: "active",
        lastPaymentId: null,
        openingTransactionId: null
    };
}

/* ==============================
   #Фильтры, порядок, сводки
   ============================== */
/** Вкладки: «active» — действующие, «closed» — закрытые и архивные. Поиск — по имени и комментарию. */
export function filterDebts(list, { tab, query = "" }) {
    const text = String(query).trim().toLocaleLowerCase("ru");
    return list.filter((debt) => {
        const inTab = tab === "active" ? debt.status === "active" && !debt.archived : debt.status === "closed" || debt.archived;
        if (!inTab) return false;
        return !text || [debt.person, debt.note].filter(Boolean).join(" ").toLocaleLowerCase("ru").includes(text);
    });
}

/** Порядок действующих: просроченные выше, затем по сроку (без срока — ниже), затем по порядку создания. Остальные — новые сверху. */
export function sortDebts(list, today) {
    return [...list].sort((a, b) => {
        const activeA = a.status === "active" && !a.archived;
        const activeB = b.status === "active" && !b.archived;
        if (!activeA || !activeB) return activeA === activeB ? b.createdAtMs - a.createdAtMs : activeA ? -1 : 1;
        const overdue = Number(getOverdueDays(b, today) > 0) - Number(getOverdueDays(a, today) > 0);
        if (overdue) return overdue;
        if (a.dueDate !== b.dueDate) return !a.dueDate ? 1 : !b.dueDate ? -1 : a.dueDate.localeCompare(b.dueDate);
        return a.createdAtMs - b.createdAtMs;
    });
}

/**
 * Итоги по действующим долгам в одной валюте: сколько должны мне, сколько должен я,
 * сколько и на какую сумму просрочено.
 */
export function summarizeDebts(list, today, currency) {
    const result = { lentMinor: 0, borrowedMinor: 0, overdueCount: 0, overdueMinor: 0, count: 0 };
    for (const debt of list) {
        if (debt.status !== "active" || debt.archived || debt.currency !== currency) continue;
        result.count += 1;
        if (debt.direction === "lent") result.lentMinor += debt.balanceMinor;
        else result.borrowedMinor += debt.balanceMinor;
        if (getOverdueDays(debt, today) > 0) {
            result.overdueCount += 1;
            result.overdueMinor += debt.balanceMinor;
        }
    }
    return result;
}
