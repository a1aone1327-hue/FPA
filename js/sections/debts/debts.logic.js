/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Кредиты и долги»: правила интерфейса без DOM и Firebase.
 * Проверяются в dev-tools/test-credits.mjs и dev-tools/test-debts-logic.mjs.
 *
 * Экспортирует: TABS, DEFAULT_VIEW, MODES, getCategoryOptions, getAccountOptions, describeNextPayment,
 * getCreditBadges, formatTerm, getPaymentAccountOptions, getWriteErrorMessage.
 */

/* ==============================
   #Импорты
   ============================== */
import { daysBetween, formatDayLong } from "../../utils/dates.js";
import { getOverdueDays, nextPaymentDate } from "../../services/credits.model.js";

/* ==============================
   #Константы
   ============================== */
export const TABS = Object.freeze([
    { id: "active", title: "Действуют" },
    { id: "closed", title: "Закрытые и архив" }
]);

export const DEFAULT_VIEW = Object.freeze({ tab: "active" });

/** Что делать с графиком после досрочного погашения. */
export const MODES = Object.freeze([
    { id: "term", title: "Сократить срок", hint: "Платёж прежний, кредит закончится раньше" },
    { id: "payment", title: "Уменьшить платёж", hint: "Срок прежний, платёж станет меньше" }
]);

const plural = (n, forms) => {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return forms[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1];
    return forms[2];
};

/* ==============================
   #Варианты выбора
   ============================== */
/**
 * Категории вида «кредиты и долги» для списка: [{ id, label }].
 * tree — результат getActiveCategories("debt"); keep — категория редактируемого кредита (если она в архиве или скрыта).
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
 * currency — если задана, только аккаунты этой валюты (валюта кредита не меняется).
 */
export function getAccountOptions(accounts, { keepId = null, currency = null } = {}) {
    return accounts
        .filter((account) => (!account.archived || account.id === keepId) && (!currency || account.currency === currency))
        .map((account) => ({ id: account.id, label: `${account.icon} ${account.name}${account.archived ? " (в архиве)" : ""}`, currency: account.currency }));
}

/** Аккаунты, с которых можно внести платёж: действующие, валюты кредита. Первым — аккаунт кредита, если он годится. */
export function getPaymentAccountOptions(accounts, credit) {
    const options = getAccountOptions(accounts, { currency: credit.currency });
    return [...options.filter((option) => option.id === credit.accountId), ...options.filter((option) => option.id !== credit.accountId)];
}

/* ==============================
   #Подписи
   ============================== */
/** «12 мес.» → «1 год»; «14» → «1 год 2 мес.»; «6» → «6 месяцев». */
export function formatTerm(months) {
    const years = Math.floor(months / 12);
    const rest = months % 12;
    const parts = [];
    if (years) parts.push(`${years} ${plural(years, ["год", "года", "лет"])}`);
    if (rest || !years) parts.push(`${rest} ${plural(rest, ["месяц", "месяца", "месяцев"])}`);
    return parts.join(" ");
}

/** Когда ближайший платёж: «Просрочен на 3 дня», «Сегодня», «Завтра», «12 ноября, чт · через 5 дней». null, если кредит закрыт. */
export function describeNextPayment(credit, today) {
    const date = nextPaymentDate(credit);
    if (!date) return null;
    const overdue = getOverdueDays(credit, today);
    if (overdue) return `Просрочен на ${overdue} ${plural(overdue, ["день", "дня", "дней"])}`;
    const days = daysBetween(today, date);
    if (days === 0) return "Сегодня";
    if (days === 1) return "Завтра";
    return `${formatDayLong(date)} · через ${days} ${plural(days, ["день", "дня", "дней"])}`;
}

/**
 * Значки состояния кредита: [{ text, tone }]. tone: «over» (красный), «warn», «muted».
 * Предупреждения об аккаунте — только для действующих кредитов.
 */
export function getCreditBadges(credit, today, accountsById) {
    const badges = [];
    if (credit.status === "closed") badges.push({ tone: "muted", text: "Закрыт" });
    if (credit.archived) badges.push({ tone: "muted", text: "В архиве" });
    if (credit.status === "active" && !credit.archived) {
        const overdue = getOverdueDays(credit, today);
        if (overdue) badges.push({ tone: "over", text: `Просрочка ${overdue} ${plural(overdue, ["день", "дня", "дней"])}` });
        const account = accountsById.get(credit.accountId);
        if (!account) badges.push({ tone: "warn", text: "Аккаунт не найден" });
        else if (account.archived) badges.push({ tone: "warn", text: "Аккаунт в архиве" });
    }
    return badges;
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
            return "Кредит уже удалён. Обновите страницу.";
        case "account-unavailable":
            return "Аккаунт в архиве или удалён. Выберите другой аккаунт.";
        case "currency-mismatch":
            return "Валюта аккаунта не совпадает с валютой кредита.";
        case "credit-closed":
            return "Кредит уже закрыт.";
        case "nothing-to-undo":
            return "Платежей для отмены нет.";
        default:
            return "Не удалось сохранить. Попробуйте ещё раз.";
    }
}
