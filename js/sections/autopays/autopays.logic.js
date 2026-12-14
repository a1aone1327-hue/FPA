/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Автоплатежи»: правила интерфейса без DOM и Firebase.
 * Проверяются в dev-tools/test-autopays.mjs.
 *
 * Экспортирует: TABS, DEFAULT_VIEW, getCategoryOptions, getAccountOptions, describeNext,
 * getRuleWarnings, getActions, getWriteErrorMessage.
 */

/* ==============================
   #Импорты
   ============================== */
import { daysBetween, formatDayLong } from "../../utils/dates.js";
import { getAutopayPhase } from "../../services/autopays.model.js";

/* ==============================
   #Константы
   ============================== */
export const TABS = Object.freeze([
    { id: "active", title: "Действуют" },
    { id: "paused", title: "На паузе" },
    { id: "archive", title: "Архив" }
]);

export const DEFAULT_VIEW = Object.freeze({ tab: "active", query: "" });

const plural = (n, forms) => {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return forms[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1];
    return forms[2];
};

/* ==============================
   #Варианты выбора в форме
   ============================== */
/**
 * Категории вида для выпадающего списка: [{ id, label }].
 * tree — результат getActiveCategories(type). keep — категория редактируемого автоплатежа:
 * если она в архиве или скрыта, остаётся в списке с пометкой.
 */
export function getCategoryOptions(tree, keep = null) {
    const options = [];
    for (const parent of tree) {
        options.push({ id: parent.id, label: `${parent.icon} ${parent.name}` });
        for (const child of parent.children) options.push({ id: child.id, label: `\u00a0\u00a0\u00a0${child.icon} ${child.name}` });
    }
    if (keep && !options.some((option) => option.id === keep.id)) {
        options.push({ id: keep.id, label: `${keep.icon} ${keep.name} (${keep.archived ? "в архиве" : "скрыта"})` });
    }
    return options;
}

/**
 * Аккаунты для выбора: действующие и (при правке) уже выбранный архивный.
 * currency — если задана (правка), показываем только аккаунты этой валюты: у автоплатежа она не меняется.
 */
export function getAccountOptions(accounts, { keepId = null, currency = null } = {}) {
    return accounts
        .filter((account) => (!account.archived || account.id === keepId) && (!currency || account.currency === currency))
        .map((account) => ({ id: account.id, label: `${account.icon} ${account.name}${account.archived ? " (в архиве)" : ""}`, currency: account.currency }));
}

/* ==============================
   #Подписи
   ============================== */
/** Когда следующий платёж: «Сегодня», «Завтра», «12 ноября, чт · через 3 дня». null, если платежей больше не будет. */
export function describeNext(rule, today) {
    if (!rule.nextDate) return null;
    const days = daysBetween(today, rule.nextDate);
    if (days <= 0) return "Сегодня";
    if (days === 1) return "Завтра";
    return `${formatDayLong(rule.nextDate)} · через ${days} ${plural(days, ["день", "дня", "дней"])}`;
}

/**
 * Предупреждения по автоплатежу: [{ text, tone }]. Показываются на карточке и объясняют,
 * почему операции могут не создаваться. Только для автоплатежей, которые ещё действуют.
 */
export function getRuleWarnings(rule, { accountsById, categoriesById }) {
    const phase = getAutopayPhase(rule);
    if (phase !== "active" && phase !== "paused") return [];

    const warnings = [];
    const account = accountsById.get(rule.accountId);
    if (!account) warnings.push({ tone: "over", text: "Аккаунт не найден: операции не создаются" });
    else if (account.archived) warnings.push({ tone: "over", text: "Аккаунт в архиве: операции не создаются" });

    const category = categoriesById.get(rule.categoryId);
    if (!category) warnings.push({ tone: "warn", text: "Категория не найдена" });
    else if (category.archived || category.hidden) warnings.push({ tone: "warn", text: category.archived ? "Категория в архиве" : "Категория скрыта" });
    return warnings;
}

/**
 * Какие кнопки действий у карточки: [{ action, title }].
 * Завершённые автоплатежи действий не имеют: их можно открыть и продлить датой окончания.
 */
export function getActions(rule) {
    switch (getAutopayPhase(rule)) {
        case "active": return [{ action: "pause", title: "Пауза" }, { action: "archive", title: "В архив" }];
        case "paused": return [{ action: "resume", title: "Возобновить" }, { action: "archive", title: "В архив" }];
        case "archived": return [{ action: "restore", title: "Вернуть" }];
        default: return [];
    }
}

/* ==============================
   #Ошибки
   ============================== */
export function getWriteErrorMessage(error) {
    switch (error?.code) {
        case "permission-denied":
            return "Нет прав на это действие. Если вы владелец, опубликуйте правила Firestore (файл firestore.rules).";
        case "unavailable":
            return "Нет соединения с базой данных. Проверьте интернет и повторите.";
        case "not-found":
            return "Автоплатёж уже удалён. Обновите страницу.";
        case "account-unavailable":
            return "Аккаунт автоплатежа в архиве или удалён: верните его из архива или выберите другой в настройках автоплатежа.";
        case "currency-mismatch":
            return "Валюта аккаунта не совпадает с валютой автоплатежа.";
        default:
            return "Не удалось сохранить. Попробуйте ещё раз.";
    }
}
