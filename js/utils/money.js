/* ==============================
   #Описание
   ============================== */
/*
 * Деньги. Все суммы хранятся ЦЕЛЫМИ числами в минимальных единицах
 * (копейки, центы): 1234,56 ₽ — это 123456. Так нет ошибок округления дробных чисел.
 *
 * Экспортирует: MAX_MINOR, parseMoneyToMinor, parsePercent, formatPercent, formatMoney, formatAmount, formatCompact, minorToInput.
 */

/* ==============================
   #Константы
   ============================== */
// Верхняя граница суммы: около 10 млрд в основных единицах — с большим запасом, и далеко от предела точности чисел.
export const MAX_MINOR = 999_999_999_999;

const MINUS = "\u2212";   // настоящий минус, а не дефис

/* ==============================
   #Разбор ввода
   ============================== */
/**
 * Превращает текст, который ввёл человек, в целое число минимальных единиц.
 * Понимает пробелы между разрядами, запятую и точку: «1 234,56», «1234.5», «500».
 * Если есть и точка, и запятая, последняя считается десятичной, а первые — разделителями разрядов.
 * Возвращает { ok: true, value } или { ok: false, error }.
 */
export function parseMoneyToMinor(input, { allowNegative = false, allowZero = false } = {}) {
    let text = String(input ?? "").replace(/[\s\u00a0\u202f]/g, "");
    if (!text) return { ok: false, error: "Введите сумму." };

    let negative = false;
    if (text.startsWith("-") || text.startsWith(MINUS)) {
        negative = true;
        text = text.slice(1);
    }
    if (negative && !allowNegative) return { ok: false, error: "Сумма не может быть отрицательной." };

    const separators = text.match(/[.,]/g) ?? [];
    let whole = text;
    let fraction = "";

    if (separators.length) {
        const decimalIndex = Math.max(text.lastIndexOf("."), text.lastIndexOf(","));
        const bothKinds = new Set(separators).size === 2;

        if (separators.length === 1 || bothKinds) {
            // Последний знак — десятичный; всё, что левее, — разделители разрядов.
            whole = text.slice(0, decimalIndex).replace(/[.,]/g, "");
            fraction = text.slice(decimalIndex + 1);
        } else {
            // Один и тот же знак несколько раз («1.234.567») — это только разряды: в каждой группе по три цифры.
            const groups = text.split(separators[0]);
            if (!groups.slice(1).every((group) => group.length === 3)) {
                return { ok: false, error: "Сумма записана неверно. Пример: 1 234,56." };
            }
            whole = groups.join("");
        }
    }

    if (!/^\d*$/.test(whole) || !/^\d*$/.test(fraction) || (whole === "" && fraction === "")) {
        return { ok: false, error: "Сумма записана неверно. Пример: 1 234,56." };
    }
    if (fraction.length > 2) return { ok: false, error: "После запятой — не больше двух цифр." };

    const minor = Number(whole || "0") * 100 + Number(fraction.padEnd(2, "0") || "0");
    if (!Number.isSafeInteger(minor) || minor > MAX_MINOR) return { ok: false, error: "Слишком большая сумма." };
    if (minor === 0 && !allowZero) return { ok: false, error: "Сумма должна быть больше нуля." };
    return { ok: true, value: negative ? -minor : minor };
}

/* ==============================
   #Вывод
   ============================== */
function groupDigits(wholeText) {
    return wholeText.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
}

/** Число без знака валюты: «1 234,56». Копейки показываются, только если они есть. */
export function formatAmount(minor, { signed = false } = {}) {
    const abs = Math.abs(minor);
    const whole = Math.floor(abs / 100);
    const cents = abs % 100;
    const body = groupDigits(String(whole)) + (cents ? "," + String(cents).padStart(2, "0") : "");
    if (minor < 0) return MINUS + body;
    return signed && minor > 0 ? "+" + body : body;
}

const SYMBOLS = { RUB: "₽", USD: "$", EUR: "€" };

/** Сумма со знаком валюты: «1 234,56 ₽». Для незнакомой валюты пишется её код. */
export function formatMoney(minor, currency = "RUB", options = {}) {
    return `${formatAmount(minor, options)}\u00a0${SYMBOLS[currency] ?? currency}`;
}

/** Текст для поля ввода при редактировании: 123456 → «1234,56». */
export function minorToInput(minor) {
    const abs = Math.abs(minor);
    const cents = abs % 100;
    const text = String(Math.floor(abs / 100)) + (cents ? "," + String(cents).padStart(2, "0") : "");
    return minor < 0 ? "-" + text : text;
}

/* ==============================
   #Проценты
   ============================== */
/** «12,5» или «12.5» → 12.5. Больше нуля, не больше 100, до двух знаков после запятой. */
export function parsePercent(input) {
    const text = String(input ?? "").replace(/[\s\u00a0\u202f%]/g, "").replace(",", ".");
    if (!text) return { ok: false, error: "Введите процент." };
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return { ok: false, error: "Процент записан неверно. Пример: 12,5." };
    const value = Number(text);
    if (value <= 0 || value > 100) return { ok: false, error: "Процент — от 0,01 до 100." };
    return { ok: true, value };
}

/** 12.5 → «12,5 %»; 30 → «30 %». */
export function formatPercent(value) {
    return `${String(value).replace(".", ",")}\u00a0%`;
}

/** Короткая сумма для оси графика: 800, 35 тыс., 1,2 млн (без валюты). Минимальные единицы → рубли. */
export function formatCompact(minor) {
    const value = Math.abs(minor) / 100;
    const trim = (number) => String(Math.round(number * 10) / 10).replace(".", ",");
    if (value >= 1_000_000) return `${trim(value / 1_000_000)} млн`;
    if (value >= 1_000) return `${trim(value / 1_000)} тыс.`;
    return String(Math.round(value));
}
