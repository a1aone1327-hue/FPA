/* ==============================
   #Описание
   ============================== */
/*
 * Цели накопления: правила и расчёты без DOM и Firebase. Нужны разделу «Цели»
 * и разделам, где цели показываются (операции, главная, аналитика).
 *
 * Цель хранится в users/{uid}/goals:
 *   name, note, icon, color, currency,
 *   targetMinor — сколько нужно накопить, savedMinor — сколько уже на цели,
 *   deadline — срок «ГГГГ-ММ-ДД» или null,
 *   status — "active" | "achieved" (достигнутой цель становится сама, когда накоплено не меньше цели),
 *   achievedAt — день достижения или null, archived — в архиве.
 * Деньги на цель кладёт и снимает раздел «Цели»: каждое движение — операция типа goal_in / goal_out,
 * которая сразу меняет остаток аккаунта и накопленное на цели.
 *
 * Экспортирует: GOAL_ICONS, GOAL_COLORS, NAME_MAX, NOTE_MAX, computeStatus, getGoalPhase, getProgress,
 * requiredPerMonth, forecastCompletion, planVerdict, validateGoalDraft, validateMove,
 * summarizeGoals, sortGoals, filterGoals.
 */

/* ==============================
   #Импорты
   ============================== */
import { MAX_MINOR, formatMoney } from "../utils/money.js";
import { addDays, daysBetween, isValidDateString } from "../utils/dates.js";
import { CATEGORY_COLORS } from "./categories.model.js";

/* ==============================
   #Константы
   ============================== */
export const NAME_MAX = 60;
export const NOTE_MAX = 200;

export const GOAL_ICONS = Object.freeze(["🎯", "🏠", "🚗", "✈️", "🏖️", "💻", "📱", "🎓", "💍", "👶", "🛡️", "🎁", "📈", "🏦", "🎸", "🐾"]);
export const GOAL_COLORS = CATEGORY_COLORS;

const PACE_WINDOW_DAYS = 90;     // темп накопления считаем по последним 90 дням
const PACE_MIN_DAYS = 7;         // но не меньше недели, чтобы один взнос не давал смешной прогноз
const MAX_FORECAST_DAYS = 3650;  // дальше десяти лет прогноз не показываем
const DAYS_IN_MONTH = 30.4375;

/* ==============================
   #Состояние цели
   ============================== */
/** Цель достигнута, когда накоплено не меньше нужного. */
export function computeStatus(savedMinor, targetMinor) {
    return savedMinor >= targetMinor ? "achieved" : "active";
}

/**
 * Что показывать про цель: "achieved" (достигнута), "overdue" (срок прошёл, а цель не достигнута)
 * или "active". Архивность — отдельное свойство goal.archived.
 */
export function getGoalPhase(goal, today) {
    if (goal.status === "achieved") return "achieved";
    if (goal.deadline && goal.deadline < today) return "overdue";
    return "active";
}

/** Доля накопленного: ratio от 0 до 1 (сверху обрезается), percent — целое от 0 до 100. */
export function getProgress(goal) {
    const ratio = goal.targetMinor > 0 ? Math.min(1, Math.max(0, goal.savedMinor / goal.targetMinor)) : 0;
    return { ratio, percent: Math.floor(ratio * 100) };
}

/* ==============================
   #План: сколько откладывать и когда успеем
   ============================== */
/**
 * Сколько откладывать в месяц, чтобы успеть к сроку. Только для цели со сроком, которая не достигнута
 * и срок не прошёл. Меньше месяца до срока — считаем как за месяц (то есть нужна вся оставшаяся сумма).
 */
export function requiredPerMonth(goal, today) {
    const remaining = goal.targetMinor - goal.savedMinor;
    if (!goal.deadline || remaining <= 0 || goal.deadline < today) return null;
    const months = Math.max(daysBetween(today, goal.deadline) / DAYS_IN_MONTH, 1);
    return Math.ceil(remaining / months);
}

/**
 * Прогноз: когда накопим при текущем темпе. operations — операции этой цели (goal_in / goal_out),
 * today — сегодня, createdDate — день создания цели («ГГГГ-ММ-ДД», чтобы у новой цели темп считался
 * по её возрасту, а не по 90 дням). Возвращает { date, days } или null, если темпа нет.
 */
export function forecastCompletion(goal, operations, today, createdDate = null) {
    const remaining = goal.targetMinor - goal.savedMinor;
    if (remaining <= 0) return null;

    let windowStart = addDays(today, -(PACE_WINDOW_DAYS - 1));
    if (createdDate && createdDate > windowStart) windowStart = createdDate;
    const span = Math.max(PACE_MIN_DAYS, daysBetween(windowStart, today) + 1);

    const net = operations
        .filter((op) => op.date >= windowStart && op.date <= today)
        .reduce((sum, op) => sum + (op.type === "goal_in" ? op.amountMinor : op.type === "goal_out" ? -op.amountMinor : 0), 0);
    if (net <= 0) return null;

    const perDay = net / span;
    const days = Math.ceil(remaining / perDay);
    if (days > MAX_FORECAST_DAYS) return null;
    return { date: addDays(today, days), days };
}

/**
 * Итог плана для экрана: { state, ... }.
 *   achieved — достигнута; overdue — срок прошёл; on-track — по текущему темпу успеваем к сроку;
 *   behind — не успеваем (delayDays — на сколько дней позже срока); forecast — срока нет, прогноз есть;
 *   no-pace — прогноза нет (мало взносов).
 */
export function planVerdict(goal, operations, today, createdDate = null) {
    if (goal.status === "achieved") return { state: "achieved" };
    if (goal.deadline && goal.deadline < today) return { state: "overdue" };

    const forecast = forecastCompletion(goal, operations, today, createdDate);
    if (!forecast) return { state: "no-pace" };
    if (!goal.deadline) return { state: "forecast", forecast };
    if (forecast.date <= goal.deadline) return { state: "on-track", forecast };
    return { state: "behind", forecast, delayDays: daysBetween(goal.deadline, forecast.date) };
}

/* ==============================
   #Проверка
   ============================== */
/**
 * draft: { name, note, targetMinor, deadline, icon, color }. goals — все цели; editingId — редактируемая;
 * today — сегодня. Срок нельзя поставить в прошлом (у редактируемой цели он может остаться прежним).
 */
export function validateGoalDraft(draft, goals, { editingId = null, today, keepDeadline = null }) {
    const errors = {};
    const name = String(draft.name ?? "").replace(/\s+/g, " ").trim();

    if (name.length < 1 || name.length > NAME_MAX) errors.name = `Введите название от 1 до ${NAME_MAX} символов.`;
    else if (goals.some((goal) => goal.id !== editingId && goal.name.toLocaleLowerCase("ru") === name.toLocaleLowerCase("ru"))) {
        errors.name = "Цель с таким названием уже есть (возможно, в архиве).";
    }
    if (String(draft.note ?? "").length > NOTE_MAX) errors.note = `Описание — не длиннее ${NOTE_MAX} символов.`;
    if (!Number.isInteger(draft.targetMinor) || draft.targetMinor <= 0 || draft.targetMinor > MAX_MINOR) errors.target = "Введите сумму больше нуля.";
    if (!GOAL_ICONS.includes(draft.icon)) errors.icon = "Выберите значок.";
    if (!GOAL_COLORS.includes(draft.color)) errors.color = "Выберите цвет.";

    if (draft.deadline) {
        if (!isValidDateString(draft.deadline)) errors.deadline = "Выберите дату.";
        else if (draft.deadline < today && draft.deadline !== keepDeadline) errors.deadline = "Срок не может быть в прошлом.";
    }
    return errors;
}

/**
 * Взнос в цель или снятие с цели.
 *   move: { kind: "in" | "out", amountMinor, accountId, date }; goal; accountsById (Map).
 * Взнос — не больше остатка до цели и не больше денег на аккаунте; снятие — не больше накопленного.
 */
export function validateMove(move, { goal, accountsById }) {
    const errors = {};
    const account = accountsById.get(move.accountId);
    const remaining = goal.targetMinor - goal.savedMinor;

    if (goal.archived) errors.amount = "Цель в архиве: сначала верните её из архива.";
    else if (!Number.isInteger(move.amountMinor) || move.amountMinor <= 0 || move.amountMinor > MAX_MINOR) errors.amount = "Введите сумму больше нуля.";
    else if (move.kind === "in") {
        if (remaining <= 0) errors.amount = "Цель уже достигнута.";
        else if (move.amountMinor > remaining) errors.amount = `До цели осталось ${formatMoney(remaining, goal.currency)}.`;
    } else if (move.amountMinor > goal.savedMinor) {
        errors.amount = `На цели накоплено только ${formatMoney(goal.savedMinor, goal.currency)}.`;
    }

    if (!account || account.archived) errors.accountId = "Выберите аккаунт.";
    else if (account.currency !== goal.currency) errors.accountId = "Валюта аккаунта и цели не совпадает.";
    else if (!errors.amount && move.kind === "in" && move.amountMinor > account.balanceMinor) {
        errors.amount = `На аккаунте только ${formatMoney(account.balanceMinor, account.currency)}.`;
    }

    if (!isValidDateString(move.date)) errors.date = "Выберите дату.";
    return errors;
}

/* ==============================
   #Список и итоги
   ============================== */
/** Итоги по действующим (не архивным) целям. */
export function summarizeGoals(goals, today) {
    const active = goals.filter((goal) => !goal.archived);
    const savedTotal = active.reduce((sum, goal) => sum + goal.savedMinor, 0);
    const targetTotal = active.reduce((sum, goal) => sum + goal.targetMinor, 0);
    return {
        count: active.length,
        achieved: active.filter((goal) => goal.status === "achieved").length,
        savedTotal,
        targetTotal,
        percent: targetTotal ? Math.min(100, Math.floor((savedTotal / targetTotal) * 100)) : 0,
        perMonthTotal: active.reduce((sum, goal) => sum + (requiredPerMonth(goal, today) ?? 0), 0)
    };
}

/** sort: "progress" (больше накоплено — выше), "deadline" (ближайший срок первым, без срока в конце), "name", "created" (новые выше). */
export function sortGoals(list, sort) {
    const copy = [...list];
    const progress = (goal) => (goal.targetMinor ? goal.savedMinor / goal.targetMinor : 0);
    switch (sort) {
        case "deadline":
            return copy.sort((a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") || a.name.localeCompare(b.name, "ru"));
        case "name":
            return copy.sort((a, b) => a.name.localeCompare(b.name, "ru"));
        case "created":
            return copy.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
        default:
            return copy.sort((a, b) => progress(b) - progress(a) || a.name.localeCompare(b.name, "ru"));
    }
}

/** tab: "active" (в работе), "achieved" (достигнутые), "archived" (архив). Поиск по названию и описанию. */
export function filterGoals(list, { tab, query = "" }) {
    const text = String(query).trim().toLocaleLowerCase("ru");
    return list.filter((goal) => {
        if (tab === "archived" ? !goal.archived : goal.archived) return false;
        if (tab === "active" && goal.status === "achieved") return false;
        if (tab === "achieved" && goal.status !== "achieved") return false;
        return !text || `${goal.name} ${goal.note ?? ""}`.toLocaleLowerCase("ru").includes(text);
    });
}
