/* ==============================
   #Описание
   ============================== */
/*
 * Аккаунты (счета, на которых лежат деньги): наличные, зарплатный, накопления…
 * Банковских карт в проекте нет — только аккаунты.
 * Чистые функции без DOM и Firebase.
 *
 * Хранится в users/{uid}/accounts:
 *   name, icon, color, currency, archived,
 *   initialBalanceMinor — начальный остаток,
 *   balanceMinor — текущий остаток (меняется вместе с операциями).
 * Суммы — целые в минимальных единицах (копейки).
 *
 * Экспортирует: ACCOUNT_ICONS, ACCOUNT_COLORS, NAME_MAX, validateAccountDraft,
 * getActiveAccounts, getTotalBalance, getAccountsById.
 */

/* ==============================
   #Импорты
   ============================== */
import { MAX_MINOR } from "../utils/money.js";
import { CATEGORY_COLORS } from "./categories.model.js";

/* ==============================
   #Константы
   ============================== */
export const NAME_MAX = 40;

export const ACCOUNT_ICONS = Object.freeze(["💵", "🏦", "👛", "💼", "🏠", "📈", "🎯", "✈️", "💰", "🚗", "🎁", "🧰"]);

// Цвета те же, что у категорий: во всех графиках один и тот же набор.
export const ACCOUNT_COLORS = CATEGORY_COLORS;

/* ==============================
   #Проверка
   ============================== */
/** draft: { name, icon, color, initialBalanceMinor }. Возвращает { поле: текст ошибки }. */
export function validateAccountDraft(draft, accounts, { editingId = null } = {}) {
    const errors = {};
    const name = String(draft.name ?? "").replace(/\s+/g, " ").trim();

    if (name.length < 1 || name.length > NAME_MAX) {
        errors.name = `Введите название от 1 до ${NAME_MAX} символов.`;
    } else if (accounts.some((account) => account.id !== editingId && account.name.toLocaleLowerCase("ru") === name.toLocaleLowerCase("ru"))) {
        errors.name = "Аккаунт с таким названием уже есть (возможно, в архиве).";
    }
    if (!ACCOUNT_ICONS.includes(draft.icon)) errors.icon = "Выберите значок.";
    if (!ACCOUNT_COLORS.includes(draft.color)) errors.color = "Выберите цвет.";
    if (!Number.isInteger(draft.initialBalanceMinor) || Math.abs(draft.initialBalanceMinor) > MAX_MINOR) {
        errors.initialBalance = "Начальный остаток записан неверно.";
    }
    return errors;
}

/* ==============================
   #Выборки
   ============================== */
/** Аккаунты не из архива, в порядке создания. */
export function getActiveAccounts(accounts) {
    return accounts.filter((account) => !account.archived);
}

export function getAccountsById(accounts) {
    return new Map(accounts.map((account) => [account.id, account]));
}

/** Сумма остатков по неархивным аккаунтам одной валюты. */
export function getTotalBalance(accounts, currency) {
    return getActiveAccounts(accounts)
        .filter((account) => account.currency === currency)
        .reduce((sum, account) => sum + account.balanceMinor, 0);
}
