/* ==============================
   #Описание
   ============================== */
/*
 * Заготовка раздела или страницы: заголовок и пояснение, что содержимое
 * появится позже. Пока раздел не сделан, его файл создаёт модуль через эту
 * функцию; когда раздел делается по-настоящему, файл переписывается целиком.
 *
 * Экспортирует: createStubSection({ icon, title, description, back }).
 * Зависит от: core/icons.js, utils/html.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "./icons.js";
import { escapeHtml } from "../utils/html.js";

/* ==============================
   #Основные функции
   ============================== */
/** back = true добавляет кнопку «Назад» (для страниц профиля). */
export function createStubSection({ icon: iconName, title, description, back = false }) {
    let root = null;
    let context = {};

    function handleClick(event) {
        if (event.target.closest('[data-action="back"]')) context.goBack?.();
    }

    function destroy() {
        if (!root) return;
        root.removeEventListener("click", handleClick);
        root.innerHTML = "";
        root = null;
        context = {};
    }

    function init(container, newContext = {}) {
        destroy();
        root = container;
        context = newContext;
        root.innerHTML = `
            <div class="view">
                <header class="view__head">
                    ${back ? `<button type="button" class="btn btn--secondary view__back" data-action="back">${icon("back", 18)}<span>Назад</span></button>` : ""}
                    <h1 class="view__title">${escapeHtml(title)}</h1>
                </header>
                <div class="empty-state">
                    <span class="empty-state__icon">${icon(iconName, 32)}</span>
                    <p class="empty-state__title">Здесь пока пусто</p>
                    <p class="empty-state__text">${escapeHtml(description)} Раздел появится на одном из следующих шагов.</p>
                </div>
            </div>`;
        root.addEventListener("click", handleClick);
    }

    return { init, destroy };
}
