/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Операции»: правила интерфейса без DOM и Firebase.
 * Проверяются в dev-tools/test-transactions.mjs.
 *
 * Экспортирует: VIEWS, DEFAULT_FILTERS, hasActiveFilters, getCategoryOptions,
 * getAccountOptions, describeTransaction, getDefaultDate, getWriteErrorMessage,
 * loadViewPreference, saveViewPreference.
 */

/* ==============================
   #Импорты
   ============================== */
import { formatAmount } from "../../utils/money.js";
import { isDebtType, isGoalType } from "../../services/transactions.model.js";

/* ==============================
   #Константы
   ============================== */
// Виды показа операций. Чтобы добавить новый вид, достаточно записи здесь и функции отрисовки в transactions.view.js.
export const VIEWS = Object.freeze([
    { id: "list", title: "Список", icon: "list" },
    { id: "calendar", title: "Календарь", icon: "calendar" },
    { id: "categories", title: "По категориям", icon: "pie" }
]);

export const DEFAULT_FILTERS = Object.freeze({ type: "all", accountId: "", categoryId: "", query: "" });

const VIEW_STORAGE_KEY = "fpa:transactions:view";

/* ==============================
   #Фильтры
   ============================== */
export function hasActiveFilters(filters) {
    return filters.type !== "all" || Boolean(filters.accountId) || Boolean(filters.categoryId) || Boolean(String(filters.query).trim());
}

/* ==============================
   #Вид показа
   ============================== */
/** Выбранный вид помним между сессиями. Если хранилище недоступно (приватный режим), берём «Список». */
export function loadViewPreference(storage = globalThis.localStorage) {
    try {
        const saved = storage?.getItem(VIEW_STORAGE_KEY);
        return VIEWS.some((view) => view.id === saved) ? saved : "list";
    } catch {
        return "list";
    }
}

export function saveViewPreference(viewId, storage = globalThis.localStorage) {
    try {
        storage?.setItem(VIEW_STORAGE_KEY, viewId);
    } catch {
        // Хранилище недоступно — не страшно, вид просто не запомнится.
    }
}

/* ==============================
   #Варианты выбора в форме
   ============================== */
/**
 * Категории вида для выпадающего списка: [{ id, label, disabled? }].
 * tree — результат getActiveCategories(type). keep — категория редактируемой операции:
 * если она в архиве или скрыта, остаётся в списке с пометкой.
 */
export function getCategoryOptions(tree, keep = null) {
    const options = [];
    for (const parent of tree) {
        options.push({ id: parent.id, label: `${parent.icon} ${parent.name}` });
        for (const child of parent.children) options.push({ id: child.id, label: `\u00a0\u00a0\u00a0${child.icon} ${child.name}` });
    }
    if (keep && !options.some((option) => option.id === keep.id)) {
        const mark = keep.archived ? "в архиве" : "скрыта";
        options.push({ id: keep.id, label: `${keep.icon} ${keep.name} (${mark})` });
    }
    return options;
}

/** Аккаунты для выбора: действующие и (при редактировании) уже выбранные архивные. */
export function getAccountOptions(accounts, keepIds = []) {
    return accounts
        .filter((account) => !account.archived || keepIds.includes(account.id))
        .map((account) => ({ id: account.id, label: `${account.icon} ${account.name}${account.archived ? " (в архиве)" : ""}`, currency: account.currency }));
}

/** Дата новой операции: сегодня, если она в показанном месяце, иначе первое число месяца. */
export function getDefaultDate(period, today, selectedDay = null) {
    if (selectedDay) return selectedDay;
    const prefix = `${period.year}-${String(period.month).padStart(2, "0")}`;
    return today.startsWith(prefix) ? today : `${prefix}-01`;
}

/* ==============================
   #Описание строки операции
   ============================== */
/**
 * Что показать в строке списка: заголовок, подпись, сумма со знаком и её вид.
 * ctx: { categoriesById, accountsById }.
 */
export function describeTransaction(tx, { categoriesById, accountsById, goalsById = new Map(), debtsById = new Map() }) {
    const accountName = (id) => accountsById.get(id)?.name ?? "аккаунт удалён";
    const note = tx.note ? tx.note : "";
    const tags = (tx.tags ?? []).map((tag) => `#${tag}`).join(" ");

    if (isGoalType(tx.type)) {
        const goal = goalsById.get(tx.goalId);
        return {
            kind: "goal",
            title: tx.type === "goal_in" ? "Взнос в цель" : "Снятие с цели",
            subtitle: [`${goal?.name ?? "цель удалена"} · ${accountName(tx.accountId)}`, note, tags].filter(Boolean).join(" · "),
            amountText: formatAmount(tx.type === "goal_in" ? -tx.amountMinor : tx.amountMinor, { signed: true }),
            icon: goal?.icon ?? "🎯",
            color: goal?.color ?? null
        };
    }

    if (isDebtType(tx.type)) {
        const debt = debtsById.get(tx.debtId);
        const lent = debt?.direction === "lent";
        // Название зависит от стороны долга: дал или вернули (мне) / взял или вернул (я).
        const title = !debt ? "Операция по долгу"
            : tx.type === "debt_out" ? (lent ? "Дал в долг" : "Вернул долг")
                : (lent ? "Мне вернули долг" : "Взял в долг");
        return {
            kind: "debt",
            title,
            subtitle: [`${debt?.person ?? "долг удалён"} · ${accountName(tx.accountId)}`, note, tags].filter(Boolean).join(" · "),
            amountText: formatAmount(tx.type === "debt_in" ? tx.amountMinor : -tx.amountMinor, { signed: true }),
            icon: "🤝",
            color: null
        };
    }

    if (tx.type === "transfer") {
        return {
            kind: "transfer",
            title: "Перевод",
            subtitle: [`${accountName(tx.fromAccountId)} → ${accountName(tx.toAccountId)}`, note, tags].filter(Boolean).join(" · "),
            amountText: formatAmount(tx.amountMinor),
            icon: "↔️",
            color: null
        };
    }

    const category = categoriesById.get(tx.categoryId);
    return {
        kind: tx.type,
        title: category?.name ?? "Без категории",
        subtitle: [accountName(tx.accountId), note, tags].filter(Boolean).join(" · "),
        amountText: formatAmount(tx.type === "income" ? tx.amountMinor : -tx.amountMinor, { signed: true }),
        icon: category?.icon ?? "❓",
        color: category?.color ?? null,
        auto: Boolean(tx.autopayId),  // операция создана автоплатежом
        credit: Boolean(tx.creditId)  // платёж по кредиту: меняется в разделе «Кредиты и долги»
    };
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
            return "Операция уже удалена или аккаунт не найден. Обновите страницу.";
        case "goal-operation":
            return "Взносы в цели и снятия с целей меняются в разделе «Цели».";
        case "debt-operation":
            return "Операции по долгам меняются в разделе «Кредиты и долги», вкладка «Долги».";
        case "credit-operation":
            return "Платежи по кредитам отменяются в разделе «Кредиты и долги».";
        default:
            return "Не удалось сохранить. Попробуйте ещё раз.";
    }
}
