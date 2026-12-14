/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Категории»: окно добавления и редактирования категории.
 *
 * Экспортирует: openCategoryForm.
 * Зависит от: core/ui.js, utils/html.js, services/categories.model.js, categories.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { openModal } from "../../core/ui.js";
import { escapeHtml } from "../../utils/html.js";
import {
    CATEGORY_COLORS,
    CATEGORY_ICONS,
    NAME_MAX,
    getTypeTitle,
    normalizeName,
    validateDraft
} from "../../services/categories.model.js";
import { getParentOptions } from "./categories.logic.js";

/* ==============================
   #Константы
   ============================== */
const COLOR_NAMES = [
    "Красный", "Оранжевый", "Жёлтый", "Зелёный", "Бирюзовый", "Синий",
    "Индиго", "Фиолетовый", "Розовый", "Коричневый", "Серый", "Изумрудный"
];

/* ==============================
   #Разметка формы
   ============================== */
function renderIconPicker(selected) {
    const options = CATEGORY_ICONS.map((emoji) => `
        <label class="pick">
            <input type="radio" class="sr-only" name="icon" value="${escapeHtml(emoji)}" ${emoji === selected ? "checked" : ""}>
            <span class="pick__face">${escapeHtml(emoji)}</span>
        </label>`).join("");
    return `<fieldset class="field fieldset"><legend class="field__label">Значок</legend>
        <div class="picker" role="radiogroup">${options}</div>
        <p class="field__error" data-error="icon" hidden></p></fieldset>`;
}

function renderColorPicker(selected) {
    const options = CATEGORY_COLORS.map((color, index) => `
        <label class="pick pick--color">
            <input type="radio" class="sr-only" name="color" value="${color}" aria-label="${COLOR_NAMES[index]}" ${color === selected ? "checked" : ""}>
            <span class="pick__face" style="--chip-color: ${color}"></span>
        </label>`).join("");
    return `<fieldset class="field fieldset"><legend class="field__label">Цвет</legend>
        <div class="picker" role="radiogroup">${options}</div>
        <p class="field__error" data-error="color" hidden></p></fieldset>`;
}

function renderParentSelect(options, selectedId, locked) {
    const items = options.map((item) =>
        `<option value="${escapeHtml(item.id)}" ${item.id === selectedId ? "selected" : ""}>${escapeHtml(item.icon)} ${escapeHtml(item.name)}</option>`).join("");
    return `
        <div class="field">
            <label class="field__label" for="cat-parent">Родительская категория</label>
            <select class="input" id="cat-parent" name="parentId" ${locked ? "disabled" : ""}>
                <option value="">Без родителя (основная)</option>
                ${items}
            </select>
            ${locked ? `<p class="field__hint">У этой категории есть подкатегории, поэтому она остаётся основной.</p>` : ""}
            <p class="field__error" data-error="parentId" hidden></p>
        </div>`;
}

/* ==============================
   #Основные функции
   ============================== */
/**
 * Открывает окно. Параметры:
 *   mode: "create" | "edit";  item — редактируемая категория (для edit);
 *   defaults: { name, type, parentId, icon, color };  list — все категории;
 *   isAdmin — можно ли создавать базовые;  defaultSource — "user" | "base" для новой;
 *   onSubmit(draft) — async: сохраняет; если бросит ошибку, она показывается в окне.
 */
export function openCategoryForm({ mode, item = null, defaults, list, isAdmin, defaultSource = "user", onSubmit }) {
    const editing = mode === "edit";
    const source = editing ? item.source : defaultSource;
    const hasChildren = editing && list.some((entry) => entry.parentId === item.id);
    const values = editing ? { ...defaults, name: item.name, icon: item.icon, color: item.color, parentId: item.parentId } : defaults;
    const parentOptions = getParentOptions(list, defaults.type, { source: editing ? source : "user", editingId: editing ? item.id : null });

    const baseNote = editing && source === "base"
        ? `<p class="alert alert--info">Это базовая категория: изменения увидят все пользователи.</p>`
        : "";
    const baseToggle = !editing && isAdmin
        ? `<label class="checkbox"><input type="checkbox" name="isBase" ${defaultSource === "base" ? "checked" : ""}><span>Базовая категория (увидят все пользователи)</span></label>`
        : "";

    const bodyHtml = `
        <form class="cat-form" novalidate>
            <div class="cat-form__preview" aria-hidden="true">
                <span class="chip" data-preview-chip style="--chip-color: ${escapeHtml(values.color)}">${escapeHtml(values.icon)}</span>
                <span class="cat-form__preview-name" data-preview-name></span>
            </div>
            ${baseNote}
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            <div class="field">
                <label class="field__label" for="cat-name">Название</label>
                <input class="input" id="cat-name" name="name" type="text" maxlength="${NAME_MAX}" autocomplete="off" value="${escapeHtml(values.name)}">
                <p class="field__hint">Вид: ${escapeHtml(getTypeTitle(defaults.type))}</p>
                <p class="field__error" data-error="name" hidden></p>
            </div>
            ${renderParentSelect(parentOptions, values.parentId, hasChildren)}
            ${renderIconPicker(values.icon)}
            ${renderColorPicker(values.color)}
            ${baseToggle}
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>${editing ? "Сохранить" : "Добавить"}</span></button>
            </div>
        </form>`;

    return openModal({
        title: editing ? "Изменить категорию" : (defaults.parentId ? "Новая подкатегория" : "Новая категория"),
        bodyHtml,
        onMount: (dialog, close) => bindForm(dialog, close, { editing, item, source, defaults, list, isAdmin, hasChildren, onSubmit })
    });
}

/* ==============================
   #Обработчики формы
   ============================== */
function bindForm(dialog, close, { editing, item, source, defaults, list, isAdmin, hasChildren, onSubmit }) {
    const form = dialog.querySelector("form");
    const chip = dialog.querySelector("[data-preview-chip]");
    const previewName = dialog.querySelector("[data-preview-name]");
    const alertSlot = dialog.querySelector('[data-slot="alert"]');
    const submit = form.querySelector('[type="submit"]');
    let busy = false;

    const readDraft = () => ({
        name: form.name.value,
        type: defaults.type,
        parentId: hasChildren ? null : (form.parentId.value || null),
        icon: form.icon.value,
        color: form.color.value,
        source: editing ? source : (isAdmin && form.isBase?.checked ? "base" : "user")
    });

    const paintPreview = () => {
        const draft = readDraft();
        chip.textContent = draft.icon || "❓";
        chip.style.setProperty("--chip-color", draft.color || CATEGORY_COLORS[5]);
        previewName.textContent = normalizeName(draft.name) || "Название категории";
    };

    const showErrors = (errors) => {
        form.querySelectorAll("[data-error]").forEach((element) => {
            const message = errors[element.dataset.error] || "";
            element.textContent = message;
            element.hidden = !message;
        });
        const nameInput = form.name;
        if (errors.name) nameInput.setAttribute("aria-invalid", "true");
        else nameInput.removeAttribute("aria-invalid");
        if (errors.name) nameInput.focus();
    };

    form.addEventListener("input", paintPreview);
    form.addEventListener("change", paintPreview);
    paintPreview();

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy) return;

        const draft = readDraft();
        const errors = validateDraft(draft, list, { editingId: editing ? item.id : null });
        showErrors(errors);
        if (Object.keys(errors).length) return;

        busy = true;
        submit.disabled = true;
        submit.setAttribute("aria-busy", "true");
        alertSlot.innerHTML = "";
        try {
            await onSubmit({ ...draft, name: normalizeName(draft.name) });
            close();
        } catch (error) {
            busy = false;
            submit.disabled = false;
            submit.removeAttribute("aria-busy");
            alertSlot.innerHTML = `<div class="alert alert--error" role="alert">${escapeHtml(error?.userMessage || "Не удалось сохранить. Попробуйте ещё раз.")}</div>`;
        }
    });

    form.name.focus();
}
