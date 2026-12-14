/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Категории»: базовые и свои категории доходов, расходов и долгов,
 * два уровня (категория и подкатегория), скрытие базовых у себя,
 * архив вместо удаления. ADMIN дополнительно меняет базовые категории.
 *
 * Экспортирует: init(container, context), destroy().
 * Зависит от: services/categories.service.js, services/categories.model.js,
 * core/ui.js, core/store.js, core/privileges.js, categories.view.js,
 * categories.modals.js, categories.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { PRIVILEGE, hasPrivilege } from "../../core/privileges.js";
import { getState } from "../../core/store.js";
import { confirmDialog, showToast } from "../../core/ui.js";
import {
    createCategory,
    getCategoryState,
    setBaseCategoryHidden,
    setCategoriesArchived,
    subscribeCategories,
    updateCategory
} from "../../services/categories.service.js";
import { CATEGORY_TYPES } from "../../services/categories.model.js";
import { buildRows, countActive, getDefaults, getWriteErrorMessage } from "./categories.logic.js";
import { openCategoryForm } from "./categories.modals.js";
import { renderCategories } from "./categories.view.js";

/* ==============================
   #Состояние
   ============================== */
let root = null;
let unsubscribe = null;
let openForm = null;
let lastHtml = "";   // последняя показанная разметка: если она не изменилась, DOM не трогаем

// Выбранная вкладка и переключатель помним, пока открыта страница: так при возврате в раздел всё на месте.
const view = { type: "expense", showInactive: false };

/* ==============================
   #Вспомогательные
   ============================== */
function isAdmin() {
    return hasPrivilege(getState().profile, PRIVILEGE.ADMIN);
}

/** Превращает ошибку Firestore в ошибку с понятным текстом (userMessage). */
function explain(error) {
    console.error("[categories]", error);
    return Object.assign(new Error(error?.message), { userMessage: getWriteErrorMessage(error) });
}

/* ==============================
   #Отрисовка
   ============================== */
function render() {
    if (!root) return;
    const state = getCategoryState();
    const ready = state.status === "ready";

    const model = {
        status: state.status,
        error: state.error,
        type: view.type,
        showInactive: view.showInactive,
        counts: ready ? countActive(state.list, CATEGORY_TYPES.map((entry) => entry.id)) : {},
        tree: ready ? buildRows(state.list, view.type, { showInactive: view.showInactive }) : []
    };

    // Firestore присылает снимок и при изменениях, которые на вид ничего не меняют
    // (подтверждение записи сервером). Тогда не перерисовываем: иначе закрылось бы открытое меню.
    const html = renderCategories(model, isAdmin());
    if (html === lastHtml) return;
    lastHtml = html;

    // Сохраняем положение прокрутки: список перерисовывается при каждом изменении в базе.
    const scrollY = window.scrollY;
    root.innerHTML = html;
    window.scrollTo(0, scrollY);
}

/* ==============================
   #Окно категории
   ============================== */
function openCreate({ parentId = null, source = "user" } = {}) {
    const state = getCategoryState();
    const parent = parentId ? state.byId.get(parentId) : null;
    openForm = openCategoryForm({
        mode: "create",
        defaults: getDefaults(parent?.type ?? view.type, { parentId }),
        list: state.list,
        isAdmin: isAdmin(),
        defaultSource: source,
        onSubmit: async (draft) => {
            try {
                await createCategory(draft.source, draft);
                showToast("Категория добавлена.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    });
}

function openEdit(item) {
    const state = getCategoryState();
    openForm = openCategoryForm({
        mode: "edit",
        item,
        defaults: getDefaults(item.type),
        list: state.list,
        isAdmin: isAdmin(),
        onSubmit: async (draft) => {
            try {
                await updateCategory(item, draft);
                showToast("Изменения сохранены.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    });
}

/* ==============================
   #Действия над строкой
   ============================== */
async function archive(item) {
    const { list } = getCategoryState();
    const children = list.filter((entry) => entry.parentId === item.id && !entry.archived);
    const message = children.length
        ? `Категория «${item.name}» уйдёт в архив вместе с подкатегориями (${children.length}). Старые операции сохранятся, но выбрать их в новых будет нельзя.`
        : `Категория «${item.name}» уйдёт в архив. Старые операции сохранятся, но выбрать её в новых будет нельзя. Из архива можно вернуть.`;
    const confirmed = await confirmDialog({ title: "Отправить в архив?", message, confirmText: "В архив" });
    if (!confirmed) return;
    await setCategoriesArchived([item, ...children], true);
    showToast("Категория в архиве.", { type: "success" });
}

async function restore(item) {
    const parent = item.parentId ? getCategoryState().byId.get(item.parentId) : null;
    if (parent?.archived) {
        showToast(`Сначала верните из архива основную категорию «${parent.name}».`, { type: "error" });
        return;
    }
    await setCategoriesArchived([item], false);
    showToast("Категория возвращена.", { type: "success" });
}

async function runRowAction(op, item) {
    switch (op) {
        case "edit": openEdit(item); break;
        case "add-child": openCreate({ parentId: item.id, source: isAdmin() ? item.source : "user" }); break;
        case "hide":
            await setBaseCategoryHidden(item.id, true);
            showToast("Категория скрыта. Вернуть: «Показать скрытые и архивные».");
            break;
        case "show":
            await setBaseCategoryHidden(item.id, false);
            showToast("Категория снова видна.", { type: "success" });
            break;
        case "archive": await archive(item); break;
        case "restore": await restore(item); break;
    }
}

/* ==============================
   #Обработчики
   ============================== */
function handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target || !root.contains(target)) return;

    switch (target.dataset.action) {
        case "tab":
            view.type = target.dataset.type;
            render();
            root.querySelector(`#cat-tab-${view.type}`)?.focus();
            break;
        case "add":
            openCreate();
            break;
        case "row-action": {
            const item = getCategoryState().byId.get(target.dataset.id);
            if (!item) return;
            runRowAction(target.dataset.op, item).catch((error) => {
                showToast(explain(error).userMessage, { type: "error" });
            });
            break;
        }
    }
}

function handleChange(event) {
    if (event.target.matches('[data-action="toggle-inactive"]')) {
        view.showInactive = event.target.checked;
        render();
        root.querySelector('[data-action="toggle-inactive"]')?.focus();
    }
}

// Стрелки влево и вправо переключают вкладки, как принято для tablist.
function handleKeydown(event) {
    if (!event.target.matches('[role="tab"]') || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const ids = CATEGORY_TYPES.map((entry) => entry.id);
    const shift = event.key === "ArrowRight" ? 1 : -1;
    view.type = ids[(ids.indexOf(view.type) + shift + ids.length) % ids.length];
    render();
    root.querySelector(`#cat-tab-${view.type}`)?.focus();
}

/* ==============================
   #Экспорт
   ============================== */
export function init(container) {
    destroy();
    root = container;
    lastHtml = "";
    root.addEventListener("click", handleClick);
    root.addEventListener("change", handleChange);
    root.addEventListener("keydown", handleKeydown);
    unsubscribe = subscribeCategories(render);
    render();
}

export function destroy() {
    if (!root) return;
    unsubscribe?.();
    unsubscribe = null;
    openForm?.close();
    openForm = null;
    root.removeEventListener("click", handleClick);
    root.removeEventListener("change", handleChange);
    root.removeEventListener("keydown", handleKeydown);
    root.innerHTML = "";
    root = null;
}
