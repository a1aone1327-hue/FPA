/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Категории»: правила интерфейса без DOM и Firebase.
 * Проверяются в dev-tools/test-categories.mjs.
 *
 * Экспортирует: getRowActions, buildRows, countActive, getParentOptions,
 * getDefaults, getWriteErrorMessage, canManage.
 * Зависит от: services/categories.model.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { CATEGORY_COLORS, buildTree, isActive } from "../../services/categories.model.js";

/* ==============================
   #Константы
   ============================== */
const DEFAULT_ICON_BY_TYPE = { expense: "🛒", income: "💼", debt: "🏦" };

/* ==============================
   #Права
   ============================== */
/** Свои категории меняет владелец, базовые — только ADMIN. */
export function canManage(item, isAdmin) {
    return item.source === "user" || isAdmin;
}

/**
 * Пункты меню строки. Каждый: { op, label, icon }.
 * Скрывать у себя можно только базовые; в архив — те, что человек вправе менять.
 */
export function getRowActions(item, { isAdmin }) {
    const actions = [];
    const manage = canManage(item, isAdmin);
    const inactive = item.archived;

    if (!inactive && manage) actions.push({ op: "edit", label: "Изменить", icon: "edit" });
    if (!inactive && !item.hidden && !item.parentId) actions.push({ op: "add-child", label: "Добавить подкатегорию", icon: "subcategory" });
    if (item.source === "base" && !inactive) {
        actions.push(item.hidden
            ? { op: "show", label: "Показать у меня", icon: "eye" }
            : { op: "hide", label: "Скрыть у меня", icon: "eyeOff" });
    }
    if (manage) {
        actions.push(inactive
            ? { op: "restore", label: "Вернуть из архива", icon: "restore" }
            : { op: "archive", label: "В архив", icon: "archive" });
    }
    return actions;
}

/* ==============================
   #Списки
   ============================== */
/** Дерево вида для показа. showInactive = true добавляет скрытые и архивные. */
export function buildRows(list, type, { showInactive }) {
    return buildTree(list, type, { includeInactive: showInactive });
}

/** Сколько действующих категорий (с подкатегориями) в каждом виде — для чисел на вкладках. */
export function countActive(list, types) {
    const byId = new Map(list.map((item) => [item.id, item]));
    return Object.fromEntries(types.map((type) => [
        type,
        list.filter((item) => item.type === type && isActive(item, byId)).length
    ]));
}

/** Основные категории вида, под которые можно положить подкатегорию. */
export function getParentOptions(list, type, { source, editingId = null }) {
    const byId = new Map(list.map((item) => [item.id, item]));
    return list.filter((item) =>
        item.type === type &&
        !item.parentId &&
        item.id !== editingId &&
        isActive(item, byId) &&
        (source !== "base" || item.source === "base"));
}

/* ==============================
   #Форма
   ============================== */
/** Начальные значения формы. */
export function getDefaults(type, { parentId = null } = {}) {
    return {
        name: "",
        type,
        parentId,
        icon: DEFAULT_ICON_BY_TYPE[type] ?? "❓",
        color: CATEGORY_COLORS[5]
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
        default:
            return "Не удалось сохранить изменения. Попробуйте ещё раз.";
    }
}
