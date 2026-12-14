/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Кредиты и долги», вкладка «Долги»: правила интерфейса без DOM и Firebase.
 * Проверяются в dev-tools/test-debts-logic.mjs.
 *
 * Экспортирует: getDebtBadges, describeDue, repayActionTitle, getRepayAccountOptions, getDebtErrorMessage.
 */

/* ==============================
   #Импорты
   ============================== */
import { daysBetween, formatDayLong } from "../../utils/dates.js";
import { getOverdueDays } from "../../services/debts.model.js";
import { getAccountOptions } from "./debts.logic.js";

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

/* ==============================
   #Подписи
   ============================== */
/** Надпись на кнопке погашения: кто возвращает деньги. */
export const repayActionTitle = (direction) => (direction === "lent" ? "Мне вернули" : "Я вернул");

/** Срок возврата: «Вернуть до 20 октября, вт · через 5 дней», «Просрочен на 3 дня», «Без срока». null у закрытого долга. */
export function describeDue(debt, today) {
    if (debt.status !== "active") return null;
    if (!debt.dueDate) return "Без срока";
    const overdue = getOverdueDays(debt, today);
    if (overdue) return `Просрочен на ${overdue} ${plural(overdue, ["день", "дня", "дней"])}`;
    const days = daysBetween(today, debt.dueDate);
    if (days === 0) return "Вернуть сегодня";
    if (days === 1) return "Вернуть завтра";
    return `Вернуть до ${formatDayLong(debt.dueDate)} · через ${days} ${plural(days, ["день", "дня", "дней"])}`;
}

/**
 * Значки состояния долга: [{ text, tone }]. Сторона долга показывается всегда; предупреждения об аккаунте —
 * только для действующих долгов с учётом денег на аккаунте.
 */
export function getDebtBadges(debt, today, accountsById) {
    const badges = [{ tone: debt.direction === "lent" ? "income" : "warn", text: debt.direction === "lent" ? "Мне должны" : "Я должен" }];
    if (debt.status === "closed") badges.push({ tone: "muted", text: "Закрыт" });
    if (debt.archived) badges.push({ tone: "muted", text: "В архиве" });
    if (debt.status === "active" && !debt.archived) {
        const overdue = getOverdueDays(debt, today);
        if (overdue) badges.push({ tone: "over", text: `Просрочка ${overdue} ${plural(overdue, ["день", "дня", "дней"])}` });
        if (debt.tracked) {
            const account = accountsById.get(debt.accountId);
            if (!account) badges.push({ tone: "warn", text: "Аккаунт не найден" });
            else if (account.archived) badges.push({ tone: "warn", text: "Аккаунт в архиве" });
        }
    }
    return badges;
}

/* ==============================
   #Варианты выбора
   ============================== */
/** Аккаунты, через которые можно провести погашение: действующие, валюты долга. Первым — аккаунт долга, если он годится. */
export function getRepayAccountOptions(accounts, debt) {
    const options = getAccountOptions(accounts, { currency: debt.currency });
    return [...options.filter((option) => option.id === debt.accountId), ...options.filter((option) => option.id !== debt.accountId)];
}

/* ==============================
   #Ошибки
   ============================== */
export function getDebtErrorMessage(error) {
    switch (error?.code) {
        case "permission-denied":
            return "Нет прав на это действие. Если вы владелец, опубликуйте правила Firestore (файл firestore.rules).";
        case "unavailable":
            return "Нет соединения с базой данных. Проверьте интернет и повторите.";
        case "not-found":
            return "Долг уже удалён. Обновите страницу.";
        case "account-unavailable":
            return "Аккаунт в архиве или удалён. Выберите другой аккаунт.";
        case "currency-mismatch":
            return "Валюта аккаунта не совпадает с валютой долга.";
        case "debt-closed":
            return "Долг уже закрыт.";
        case "invalid-amount":
            return "Сумма должна быть больше нуля и не больше остатка долга.";
        case "nothing-to-undo":
            return "Погашений для отмены нет.";
        case "has-payments":
            return "По долгу были погашения: сначала отмените их.";
        default:
            return "Не удалось сохранить. Попробуйте ещё раз.";
    }
}
