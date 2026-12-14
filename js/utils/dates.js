/* ==============================
   #Описание
   ============================== */
/*
 * Даты. Дата операции хранится строкой «ГГГГ-ММ-ДД» (по местному календарю):
 * так операция остаётся в своём дне при любом часовом поясе, а строки с датами
 * можно сравнивать и сортировать как обычный текст.
 *
 * Экспортирует: toDateString, parseDateString, todayString, isValidDateString,
 * addDays, daysBetween, monthRange, shiftMonth, formatMonthTitle, formatDayHeading, formatDayLong,
 * buildMonthGrid, getWeekdayLabels.
 */

/* ==============================
   #Константы
   ============================== */
const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const MONTHS_GENITIVE = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const WEEKDAYS_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];   // как в Date.getDay(): 0 — воскресенье

/* ==============================
   #Преобразования
   ============================== */
const pad = (number) => String(number).padStart(2, "0");

/** Date → «ГГГГ-ММ-ДД» по местному времени. */
export function toDateString(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** «ГГГГ-ММ-ДД» → Date (местная полночь) или null, если дата не существует (например, 2026-02-30). */
export function parseDateString(text) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ""));
    if (!match) return null;
    const [year, month, day] = match.slice(1).map(Number);
    const date = new Date(year, month - 1, day);
    const same = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
    return same ? date : null;
}

export function isValidDateString(text) {
    return parseDateString(text) !== null;
}

export function todayString(now = new Date()) {
    return toDateString(now);
}

/* ==============================
   #Дни
   ============================== */
const toUtcDay = (text) => {
    const date = parseDateString(text);
    return date ? Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) : NaN;
};

/** Сдвигает «ГГГГ-ММ-ДД» на n дней (можно отрицательное). */
export function addDays(dateText, days) {
    const date = parseDateString(dateText);
    if (!date) return dateText;
    return toDateString(new Date(date.getFullYear(), date.getMonth(), date.getDate() + days));
}

/** Сколько дней от a до b (b позже a — положительное). Считается по календарным дням, без влияния перехода на летнее время. */
export function daysBetween(a, b) {
    return Math.round((toUtcDay(b) - toUtcDay(a)) / 86400000);
}

/* ==============================
   #Месяцы
   ============================== */
/** month — от 1 до 12. Возвращает { from, to } — первый и последний день месяца. */
export function monthRange(year, month) {
    const last = new Date(year, month, 0).getDate();
    return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(last)}` };
}

/** Сдвигает { year, month } на delta месяцев (можно отрицательное). */
export function shiftMonth({ year, month }, delta) {
    const index = year * 12 + (month - 1) + delta;
    return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function formatMonthTitle(year, month) {
    return `${MONTHS[month - 1]} ${year}`;
}

/* ==============================
   #Подписи дней
   ============================== */
/** «Сегодня», «Вчера» или «5 октября, пн». */
export function formatDayHeading(dateText, today = todayString()) {
    if (dateText === today) return "Сегодня";
    const date = parseDateString(dateText);
    if (!date) return dateText;
    const yesterday = new Date(parseDateString(today));
    yesterday.setDate(yesterday.getDate() - 1);
    if (dateText === toDateString(yesterday)) return "Вчера";
    return formatDayLong(dateText);
}

/** «5 октября, пн» (в другом году добавляется год: «5 октября 2025, пн»). */
export function formatDayLong(dateText, currentYear = new Date().getFullYear()) {
    const date = parseDateString(dateText);
    if (!date) return dateText;
    const year = date.getFullYear() === currentYear ? "" : ` ${date.getFullYear()}`;
    return `${date.getDate()} ${MONTHS_GENITIVE[date.getMonth()]}${year}, ${WEEKDAYS_SHORT[date.getDay()]}`;
}

/* ==============================
   #Сетка месяца
   ============================== */
/** Подписи дней недели в порядке сетки. weekStart: 1 — с понедельника, 0 — с воскресенья. */
export function getWeekdayLabels(weekStart = 1) {
    return Array.from({ length: 7 }, (_, index) => WEEKDAYS_SHORT[(weekStart + index) % 7]);
}

/**
 * Недели месяца для календаря: массив недель, в каждой 7 дней
 * { date: «ГГГГ-ММ-ДД», day, inMonth }. Дни соседних месяцев добивают неполные недели.
 */
export function buildMonthGrid(year, month, weekStart = 1) {
    const first = new Date(year, month - 1, 1);
    const offset = (first.getDay() - weekStart + 7) % 7;
    const start = new Date(year, month - 1, 1 - offset);
    const daysInMonth = new Date(year, month, 0).getDate();
    const weeks = Math.ceil((offset + daysInMonth) / 7);

    return Array.from({ length: weeks }, (_, week) =>
        Array.from({ length: 7 }, (_, day) => {
            const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + week * 7 + day);
            return { date: toDateString(date), day: date.getDate(), inMonth: date.getMonth() === month - 1 && date.getFullYear() === year };
        }));
}
