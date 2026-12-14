/* ==============================
   #Описание
   ============================== */
/*
 * Автоплатежи: правила и расчёты без DOM и Firebase. Нужны разделу «Автоплатежи»
 * и разделам, которые смотрят в будущее (главная, календарь операций, прогноз).
 *
 * Автоплатёж хранится в users/{uid}/autopays:
 *   name, note, type («expense» | «income»), amountMinor, currency, accountId, categoryId,
 *   unit («day» | «week» | «month» | «year») и every — «каждые every unit»: «каждый день» — day/1,
 *   «раз в две недели» — week/2, «свой интервал» — любое сочетание,
 *   startDate — день первого платежа, endDate — день окончания (включительно) или null,
 *   nextDate — день следующей операции, которую ещё надо создать (null — график закончился),
 *   lastRunDate — день последней созданной операции, generatedCount — сколько операций создано,
 *   status — «active» | «paused», archived — в архиве.
 *
 * Дни платежей считаются ОТ ДАТЫ НАЧАЛА по номеру платежа (а не «прибавь месяц к прошлому»):
 * платёж 31-го в феврале уходит на 28-е, а в марте снова на 31-е — график не «съезжает».
 *
 * Операции создаются без сервера, когда человек открывает приложение: курсор nextDate показывает,
 * с какого дня ещё нужно создать операции. Каждая операция получает предсказуемый id
 * (operationIdFor), поэтому один и тот же платёж не появится дважды, даже из двух вкладок.
 *
 * Экспортирует: UNITS, FREQUENCY_PRESETS, NAME_MAX, NOTE_MAX, MAX_PER_RUN, MAX_BACKFILL_DAYS,
 * occurrenceAt, listOccurrences, computeNextDate, planRun, resolveNextDate, operationIdFor,
 * buildAutopayOperation, getAutopayPhase, isDue, describeFrequency, validateAutopayDraft,
 * toStoredAutopay, countBackfill, previewDates, filterAutopays, sortAutopays,
 * upcomingPayments, summarizeMonth.
 */

/* ==============================
   #Импорты
   ============================== */
import { MAX_MINOR } from "../utils/money.js";
import { addDays, daysBetween, isValidDateString } from "../utils/dates.js";

/* ==============================
   #Константы
   ============================== */
export const NAME_MAX = 60;
export const NOTE_MAX = 200;

// Сколько операций создаём за один проход по одному автоплатежу. Если человек не заходил очень давно,
// остальное досоздаётся следующими проходами (у транзакции Firestore есть предел на число записей).
export const MAX_PER_RUN = 60;

// Начало графика можно поставить в прошлое не дальше чем на год: операции за этот срок создадутся сразу.
export const MAX_BACKFILL_DAYS = 366;

export const UNITS = Object.freeze([
    { id: "day", title: "Дни", max: 365 },
    { id: "week", title: "Недели", max: 52 },
    { id: "month", title: "Месяцы", max: 36 },
    { id: "year", title: "Годы", max: 10 }
]);

// Быстрый выбор в форме; «Свой интервал» открывает поля «каждые N …».
export const FREQUENCY_PRESETS = Object.freeze([
    { id: "day", title: "Каждый день", unit: "day", every: 1 },
    { id: "week", title: "Каждую неделю", unit: "week", every: 1 },
    { id: "month", title: "Каждый месяц", unit: "month", every: 1 },
    { id: "year", title: "Каждый год", unit: "year", every: 1 },
    { id: "custom", title: "Свой интервал", unit: null, every: null }
]);

const AUTOPAY_TYPES = ["expense", "income"];

/* ==============================
   #Вспомогательные
   ============================== */
const plural = (n, forms) => {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return forms[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1];
    return forms[2];
};

const pad = (number) => String(number).padStart(2, "0");

/** «ГГГГ-ММ-ДД» → { year, month, day } без проверки существования дня. */
const splitDate = (text) => {
    const [year, month, day] = text.split("-").map(Number);
    return { year, month, day };
};

const daysInMonth = (year, month) => new Date(year, month, 0).getDate();

/** Дата через `months` месяцев от начала; день не выходит за конец месяца (31 января + 1 месяц = 28 февраля). */
function addMonthsClamped(startDate, months) {
    const { year, month, day } = splitDate(startDate);
    const index = year * 12 + (month - 1) + months;
    const targetYear = Math.floor(index / 12);
    const targetMonth = (index % 12) + 1;
    return `${targetYear}-${pad(targetMonth)}-${pad(Math.min(day, daysInMonth(targetYear, targetMonth)))}`;
}

const unitMeta = (unit) => UNITS.find((item) => item.id === unit);

/** Корректный ли график: известная единица, every — целое от 1 до предела единицы, начальная дата существует. */
function hasValidSchedule(rule) {
    const meta = unitMeta(rule?.unit);
    return Boolean(meta)
        && Number.isInteger(rule.every) && rule.every >= 1 && rule.every <= meta.max
        && isValidDateString(rule.startDate);
}

/* ==============================
   #Расписание
   ============================== */
/** Дата платежа с номером index (0 — первый, в день начала). */
export function occurrenceAt(rule, index) {
    switch (rule.unit) {
        case "day": return addDays(rule.startDate, index * rule.every);
        case "week": return addDays(rule.startDate, index * rule.every * 7);
        case "month": return addMonthsClamped(rule.startDate, index * rule.every);
        case "year": return addMonthsClamped(rule.startDate, index * rule.every * 12);
        default: return rule.startDate;
    }
}

/** Номер первого платежа, который приходится на дату `date` или позже. */
function firstIndexOnOrAfter(rule, date) {
    if (date <= rule.startDate) return 0;

    if (rule.unit === "day" || rule.unit === "week") {
        const step = rule.every * (rule.unit === "week" ? 7 : 1);
        return Math.ceil(daysBetween(rule.startDate, date) / step);
    }

    // Месяцы и годы: прикидываем по числу месяцев, затем уточняем (из-за короткого конца месяца может быть +-1).
    const start = splitDate(rule.startDate);
    const target = splitDate(date);
    const monthsApart = (target.year - start.year) * 12 + (target.month - start.month);
    const step = rule.every * (rule.unit === "year" ? 12 : 1);
    let index = Math.max(0, Math.floor(monthsApart / step) - 1);
    while (occurrenceAt(rule, index) < date) index += 1;
    return index;
}

/** Первый платёж не раньше `from` (и не позже даты окончания) или null, если график уже закончился. */
export function computeNextDate(rule, from) {
    if (!hasValidSchedule(rule)) return null;
    const date = occurrenceAt(rule, firstIndexOnOrAfter(rule, from));
    return rule.endDate && date > rule.endDate ? null : date;
}

/** Все платежи от `from` до `to` включительно (в пределах графика). limit — защита от слишком длинных списков. */
export function listOccurrences(rule, from, to, { limit = 500 } = {}) {
    if (!hasValidSchedule(rule) || from > to) return [];
    const last = rule.endDate && rule.endDate < to ? rule.endDate : to;
    const dates = [];
    for (let index = firstIndexOnOrAfter(rule, from); dates.length < limit; index += 1) {
        const date = occurrenceAt(rule, index);
        if (date > last) break;
        dates.push(date);
    }
    return dates;
}

/* ==============================
   #Курсор: что создать сейчас
   ============================== */
/** Активен ли автоплатёж и пора ли создавать его операции (курсор не позже сегодняшнего дня). */
export function isDue(rule, today) {
    return getAutopayPhase(rule) === "active" && rule.nextDate <= today;
}

/**
 * Что создать сейчас: { dates, nextDate }. dates — дни платежей от курсора до сегодняшнего дня
 * (не больше max за раз), nextDate — новое положение курсора (null, если график закончился).
 * Если создавать нечего, возвращается прежний курсор.
 */
export function planRun(rule, today, max = MAX_PER_RUN) {
    if (!isDue(rule, today)) return { dates: [], nextDate: rule.nextDate ?? null };

    const dates = [];
    let index = firstIndexOnOrAfter(rule, rule.nextDate);
    let date = occurrenceAt(rule, index);
    while (date <= today && (!rule.endDate || date <= rule.endDate) && dates.length < max) {
        dates.push(date);
        index += 1;
        date = occurrenceAt(rule, index);
    }
    return { dates, nextDate: rule.endDate && date > rule.endDate ? null : date };
}

/**
 * Куда поставить курсор после правки. Если график и даты не менялись, курсор остаётся (но не выходит за новую
 * дату окончания). Если график изменился или он был закончен, считаем от сегодня: прошлое не создаётся задним числом.
 * prev — прежнее правило, draft — новые значения { unit, every, startDate, endDate }.
 */
export function resolveNextDate(prev, draft, today) {
    const scheduleChanged = prev.unit !== draft.unit || prev.every !== draft.every || prev.startDate !== draft.startDate;
    if (!scheduleChanged && prev.nextDate) {
        return draft.endDate && prev.nextDate > draft.endDate ? null : prev.nextDate;
    }
    return computeNextDate(draft, today);
}

/* ==============================
   #Операция из автоплатежа
   ============================== */
/**
 * Предсказуемый id операции: один платёж — один документ. Повторная попытка (вторая вкладка, сбой связи)
 * попадает в тот же документ и не создаёт дубль.
 */
export function operationIdFor(ruleId, date) {
    return `ap_${ruleId}_${date.replace(/-/g, "")}`;
}

/** Операция, которую создаёт автоплатёж на день `date` (без createdAt и updatedAt — их ставит сервис). */
export function buildAutopayOperation(rule, date) {
    const note = [rule.name, rule.note].filter(Boolean).join(" · ").slice(0, 200);
    return {
        type: rule.type,
        amountMinor: rule.amountMinor,
        currency: rule.currency,
        date,
        accountId: rule.accountId,
        categoryId: rule.categoryId,
        autopayId: rule.id,
        note,
        tags: []
    };
}

/* ==============================
   #Состояние автоплатежа
   ============================== */
/**
 * Что показывать: «archived» (в архиве), «finished» (график закончился), «paused» (на паузе) или «active».
 * Архивность и статус хранятся отдельно, чтобы вернуть автоплатёж из архива таким, каким он был.
 */
export function getAutopayPhase(rule) {
    if (rule.archived) return "archived";
    if (!rule.nextDate) return "finished";
    if (rule.status === "paused") return "paused";
    return "active";
}

/* ==============================
   #Подписи
   ============================== */
/** «Каждый месяц», «Каждые 2 недели», «Каждые 10 дней». */
export function describeFrequency(rule) {
    const once = { day: "Каждый день", week: "Каждую неделю", month: "Каждый месяц", year: "Каждый год" };
    if (rule.every === 1) return once[rule.unit] ?? "";
    const forms = {
        day: ["день", "дня", "дней"],
        week: ["неделю", "недели", "недель"],
        month: ["месяц", "месяца", "месяцев"],
        year: ["год", "года", "лет"]
    }[rule.unit];
    return forms ? `Каждые ${rule.every} ${plural(rule.every, forms)}` : "";
}

/* ==============================
   #Проверка формы
   ============================== */
/**
 * draft: { name, note, type, amountMinor, accountId, categoryId, unit, every, startDate, endDate }.
 * ctx: { accounts, categoriesById, today, editing } — editing — правка существующего автоплатежа:
 * ему разрешено остаться на архивном аккаунте, скрытой категории и на прежней дате начала.
 * Возвращает { поле: текст ошибки }.
 */
export function validateAutopayDraft(draft, { accounts, categoriesById, today, editing = null }) {
    const errors = {};
    const accountsById = new Map(accounts.map((account) => [account.id, account]));
    const name = String(draft.name ?? "").trim();

    if (!name) errors.name = "Введите название.";
    else if (name.length > NAME_MAX) errors.name = `Название — не длиннее ${NAME_MAX} символов.`;
    if (String(draft.note ?? "").length > NOTE_MAX) errors.note = `Комментарий — не длиннее ${NOTE_MAX} символов.`;

    if (!AUTOPAY_TYPES.includes(draft.type)) errors.type = "Выберите вид: расход или доход.";
    if (!Number.isInteger(draft.amountMinor) || draft.amountMinor <= 0 || draft.amountMinor > MAX_MINOR) {
        errors.amount = "Введите сумму больше нуля.";
    }

    const account = accountsById.get(draft.accountId);
    if (!account || (account.archived && draft.accountId !== editing?.accountId)) errors.accountId = "Выберите аккаунт.";
    else if (editing && account.currency !== editing.currency) errors.accountId = "Валюта аккаунта должна совпадать с валютой автоплатежа.";

    const category = categoriesById.get(draft.categoryId);
    if (!category) errors.categoryId = "Выберите категорию.";
    else if (category.type !== draft.type) errors.categoryId = "Категория другого вида.";
    else if (draft.categoryId !== editing?.categoryId && (category.archived || category.hidden)) errors.categoryId = "Эта категория в архиве или скрыта.";

    const meta = unitMeta(draft.unit);
    if (!meta) errors.unit = "Выберите, как часто повторять.";
    else if (!Number.isInteger(draft.every) || draft.every < 1 || draft.every > meta.max) {
        errors.every = `Введите число от 1 до ${meta.max}.`;
    }

    if (!isValidDateString(draft.startDate)) {
        errors.startDate = "Выберите дату начала.";
    } else {
        const keepStart = editing && draft.startDate === editing.startDate;
        if (!keepStart && daysBetween(draft.startDate, today) > MAX_BACKFILL_DAYS) {
            errors.startDate = "Начало не может быть раньше, чем год назад.";
        }
    }

    if (draft.endDate) {
        if (!isValidDateString(draft.endDate)) errors.endDate = "Выберите дату окончания.";
        else if (!errors.startDate && draft.endDate < draft.startDate) errors.endDate = "Окончание не может быть раньше начала.";
    }
    return errors;
}

/** Готовит запись к сохранению: только поля графика и платежа, остальное (курсор, счётчики) добавляет сервис. */
export function toStoredAutopay(draft) {
    return {
        name: String(draft.name).replace(/\s+/g, " ").trim(),
        note: String(draft.note ?? "").trim(),
        type: draft.type,
        amountMinor: draft.amountMinor,
        accountId: draft.accountId,
        categoryId: draft.categoryId,
        unit: draft.unit,
        every: draft.every,
        startDate: draft.startDate,
        endDate: draft.endDate || null
    };
}

/* ==============================
   #Подсказки в форме
   ============================== */
/** Сколько операций создастся сразу, если начало графика в прошлом (для новой записи). */
export function countBackfill(draft, today) {
    if (!hasValidSchedule(draft) || draft.startDate > today) return 0;
    return listOccurrences({ ...draft, endDate: draft.endDate || null }, draft.startDate, today, { limit: 1000 }).length;
}

/** Ближайшие `count` платежей начиная с сегодняшнего дня (для подсказки «Дальше: …»). */
export function previewDates(draft, today, count = 3) {
    if (!hasValidSchedule(draft)) return [];
    const rule = { ...draft, endDate: draft.endDate || null };
    const from = draft.startDate > today ? draft.startDate : today;
    return listOccurrences(rule, from, addDays(from, 366 * 10), { limit: count });
}

/* ==============================
   #Фильтры и порядок
   ============================== */
/**
 * Вкладки: «active» — действующие, «paused» — на паузе, «archive» — в архиве и завершённые.
 * Поиск — по названию, комментарию, названиям аккаунта и категории.
 */
export function filterAutopays(list, { tab, query = "" }, { accountsById = new Map(), categoriesById = new Map() } = {}) {
    const text = String(query).trim().toLocaleLowerCase("ru");
    return list.filter((rule) => {
        const phase = getAutopayPhase(rule);
        const inTab = tab === "archive" ? phase === "archived" || phase === "finished" : phase === tab;
        if (!inTab) return false;
        if (!text) return true;
        const haystack = [rule.name, rule.note, accountsById.get(rule.accountId)?.name, categoriesById.get(rule.categoryId)?.name]
            .filter(Boolean).join(" ").toLocaleLowerCase("ru");
        return haystack.includes(text);
    });
}

/** Порядок: сначала те, у кого платёж ближе; без даты (завершённые) — в конце, по названию. */
export function sortAutopays(list) {
    return [...list].sort((a, b) => {
        if (a.nextDate && b.nextDate && a.nextDate !== b.nextDate) return a.nextDate.localeCompare(b.nextDate);
        if (Boolean(a.nextDate) !== Boolean(b.nextDate)) return a.nextDate ? -1 : 1;
        return a.name.localeCompare(b.name, "ru");
    });
}

/* ==============================
   #Взгляд вперёд
   ============================== */
/**
 * Ближайшие платежи действующих автоплатежей на `days` дней вперёд, начиная с сегодняшнего дня:
 * [{ date, rule }], по дате. Платежи, которые ещё не превратились в операции (курсор в прошлом), здесь не считаются:
 * они появятся в «Операциях» сразу при открытии приложения.
 */
export function upcomingPayments(rules, today, { days = 30, limit = 20 } = {}) {
    const to = addDays(today, days);
    const items = [];
    for (const rule of rules) {
        if (getAutopayPhase(rule) !== "active") continue;
        const from = rule.nextDate > today ? rule.nextDate : today;
        for (const date of listOccurrences(rule, from, to, { limit })) items.push({ date, rule });
    }
    items.sort((a, b) => a.date.localeCompare(b.date) || a.rule.name.localeCompare(b.rule.name, "ru"));
    return items.slice(0, limit);
}

/**
 * Сколько автоплатежи дают за месяц: { expenseMinor, incomeMinor, count } в одной валюте.
 * Считаются действующие и завершённые автоплатежи (и уже созданные операции этого месяца, и будущие);
 * на паузе и в архиве — нет. month — от 1 до 12.
 */
export function summarizeMonth(rules, { year, month }, currency) {
    const from = `${year}-${pad(month)}-01`;
    const to = `${year}-${pad(month)}-${pad(daysInMonth(year, month))}`;
    const result = { expenseMinor: 0, incomeMinor: 0, count: 0 };
    for (const rule of rules) {
        const phase = getAutopayPhase(rule);
        if ((phase !== "active" && phase !== "finished") || rule.currency !== currency) continue;
        const times = listOccurrences(rule, from, to).length;
        if (!times) continue;
        result.count += times;
        if (rule.type === "income") result.incomeMinor += times * rule.amountMinor;
        else result.expenseMinor += times * rule.amountMinor;
    }
    return result;
}
