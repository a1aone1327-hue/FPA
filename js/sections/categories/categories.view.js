/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Категории»: разметка списка. Только шаблоны, без обработчиков
 * (их навешивает categories.js). Меню строк построены на общем компоненте .menu:
 * открывает и закрывает их каркас приложения (js/shell).
 *
 * Экспортирует: renderCategories.
 * Зависит от: core/icons.js, utils/html.js, services/categories.model.js, categories.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { CATEGORY_TYPES } from "../../services/categories.model.js";
import { getRowActions } from "./categories.logic.js";

/* ==============================
   #Строка категории
   ============================== */
function renderBadges(item) {
    const badges = [];
    // Большинство категорий — базовые, поэтому помечаем меньшинство: свои.
    if (item.source === "user") badges.push("Своя");
    if (item.hidden) badges.push("Скрыта");
    if (item.archived) badges.push("В архиве");
    return badges.map((text) => `<span class="badge badge--muted">${text}</span>`).join("");
}

function renderMenu(item, isAdmin) {
    const actions = getRowActions(item, { isAdmin });
    if (!actions.length) return "";
    const menuId = `cat-menu-${escapeHtml(item.id)}`;
    const items = actions.map((action) => `
        <button type="button" class="menu__item" role="menuitem"
                data-action="row-action" data-op="${action.op}" data-id="${escapeHtml(item.id)}">
            ${icon(action.icon, 18)}<span>${action.label}</span>
        </button>`).join("");

    return `
        <div class="menu-root" data-menu-root>
            <button type="button" class="icon-btn" data-action="toggle-menu" data-menu="${menuId}"
                    aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}"
                    aria-label="Действия: ${escapeHtml(item.name)}">${icon("more", 20)}</button>
            <div class="menu" id="${menuId}" role="menu" hidden>${items}</div>
        </div>`;
}

function renderRow(item, isAdmin) {
    const inactive = item.archived || item.hidden;
    return `
        <div class="cat-row${inactive ? " is-inactive" : ""}" style="--chip-color: ${escapeHtml(item.color)}">
            <span class="chip" aria-hidden="true">${escapeHtml(item.icon)}</span>
            <div class="cat-row__text">
                <span class="cat-row__name">${escapeHtml(item.name)}</span>
                <span class="cat-row__meta">${renderBadges(item)}</span>
            </div>
            ${renderMenu(item, isAdmin)}
        </div>`;
}

function renderNode({ item, children }, isAdmin) {
    const childrenHtml = children.length
        ? `<ul class="cat-list cat-list--children">${children.map((child) => `<li class="cat-item">${renderRow(child, isAdmin)}</li>`).join("")}</ul>`
        : "";
    return `<li class="cat-item">${renderRow(item, isAdmin)}${childrenHtml}</li>`;
}

/* ==============================
   #Содержимое
   ============================== */
function renderBody({ status, error, tree, type, showInactive }, isAdmin) {
    if (status === "loading" || status === "idle") {
        return `<div class="empty-state" role="status"><p class="empty-state__text">Загружаем категории…</p></div>`;
    }
    if (status === "error") {
        const message = error?.code === "permission-denied"
            ? "Нет доступа к базе данных. Опубликуйте правила Firestore (файл firestore.rules) и обновите страницу."
            : "Не удалось загрузить категории. Проверьте интернет и обновите страницу.";
        return `<div class="empty-state" role="alert"><p class="empty-state__title">Категории не загрузились</p><p class="empty-state__text">${message}</p></div>`;
    }
    if (!tree.length) {
        return `
            <div class="empty-state">
                <p class="empty-state__title">В этом списке пока нет категорий</p>
                <p class="empty-state__text">${showInactive ? "" : "Если вы скрывали базовые категории, включите «Показать скрытые и архивные». "}Можно добавить свою.</p>
                <button type="button" class="btn btn--primary" data-action="add">${icon("plus", 18)}<span>Добавить категорию</span></button>
            </div>`;
    }
    return `<ul class="cat-list" aria-label="${escapeHtml(CATEGORY_TYPES.find((entry) => entry.id === type)?.title ?? "")}">${tree.map((node) => renderNode(node, isAdmin)).join("")}</ul>`;
}

/* ==============================
   #Экспорт
   ============================== */
/**
 * model: { status, error, type, counts, tree, showInactive }
 * Возвращает разметку всего раздела.
 */
export function renderCategories(model, isAdmin) {
    const tabs = CATEGORY_TYPES.map((entry) => `
        <button type="button" class="tabs__tab" role="tab" id="cat-tab-${entry.id}"
                aria-selected="${entry.id === model.type}" aria-controls="cat-panel"
                data-action="tab" data-type="${entry.id}" tabindex="${entry.id === model.type ? 0 : -1}">
            <span>${entry.title}</span>
            <span class="tabs__count">${model.counts?.[entry.id] ?? 0}</span>
        </button>`).join("");

    return `
        <div class="view cat">
            <header class="view__head view__head--spread">
                <h1 class="view__title">Категории</h1>
                <button type="button" class="btn btn--primary" data-action="add">${icon("plus", 18)}<span>Добавить категорию</span></button>
            </header>

            <div class="tabs" role="tablist" aria-label="Вид категорий">${tabs}</div>

            <div class="cat__toolbar">
                <label class="checkbox">
                    <input type="checkbox" data-action="toggle-inactive" ${model.showInactive ? "checked" : ""}>
                    <span>Показать скрытые и архивные</span>
                </label>
                ${isAdmin ? `<span class="badge">Вы ADMIN: базовые категории можно менять</span>` : ""}
            </div>

            <div id="cat-panel" role="tabpanel" aria-labelledby="cat-tab-${model.type}">${renderBody(model, isAdmin)}</div>
        </div>`;
}
