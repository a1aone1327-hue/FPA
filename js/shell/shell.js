/* ==============================
   #Описание
   ============================== */
/*
 * Каркас приложения: боковое меню, шапка, нижняя панель, меню профиля и
 * область, куда роутер выводит раздел или страницу. Подсвечивает текущий пункт.
 *
 * Экспортирует: init(container), destroy().
 * Зависит от: core/routes.js, core/router.js, core/store.js, core/auth.js,
 * core/privileges.js, shell.view.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { logout } from "../core/auth.js";
import { getPrivilegeLabel } from "../core/privileges.js";
import { startRouter, stopRouter } from "../core/router.js";
import { MOBILE_PRIMARY, getNavSections } from "../core/routes.js";
import { getState } from "../core/store.js";
import { renderShell } from "./shell.view.js";

/* ==============================
   #Состояние
   ============================== */
let root = null;

/* ==============================
   #Меню
   ============================== */
function getMenuRoots() {
    return root ? [...root.querySelectorAll("[data-menu-root]")] : [];
}

function closeMenus({ restoreFocus = false } = {}) {
    for (const menuRoot of getMenuRoots()) {
        const button = menuRoot.querySelector("[data-menu]");
        const menu = menuRoot.querySelector(".menu");
        if (menu.hidden) continue;
        menu.hidden = true;
        button.setAttribute("aria-expanded", "false");
        if (restoreFocus) button.focus();
    }
}

function toggleMenu(button) {
    const menu = root.querySelector(`#${button.dataset.menu}`);
    const willOpen = menu.hidden;
    closeMenus();
    if (!willOpen) return;
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    menu.querySelector("[role='menuitem']")?.focus();
}

/* ==============================
   #Подсветка текущего пункта
   ============================== */
function updateActive(route, entry) {
    const key = `${route.kind}:${route.id}`;
    for (const link of root.querySelectorAll("[data-route]")) {
        if (link.dataset.route === key) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    }
    // Если открыт раздел из «Ещё», подсвечиваем саму кнопку «Ещё».
    const inMore = route.kind === "section" && getNavSections().some((section) => section.id === route.id) && !MOBILE_PRIMARY.includes(route.id);
    root.querySelector("[data-more]")?.classList.toggle("is-active", inMore);
    document.title = `${entry.title} — FP&A`;
    closeMenus();
}

/* ==============================
   #Обработчики
   ============================== */
function handleClick(event) {
    const actionTarget = event.target.closest("[data-action]");
    if (actionTarget) {
        switch (actionTarget.dataset.action) {
            case "toggle-menu": toggleMenu(actionTarget); return;
            case "logout": logout(); return;
            case "skip": root.querySelector("#view").focus(); return;
        }
    }
    // Клик мимо меню закрывает его.
    if (!event.target.closest("[data-menu-root]")) closeMenus();
    // Выбор пункта меню тоже закрывает его.
    else if (event.target.closest(".menu__item")) closeMenus();
}

function handleKeydown(event) {
    if (event.key === "Escape") closeMenus({ restoreFocus: true });
}

/* ==============================
   #Экспорт
   ============================== */
export function init(container) {
    destroy();
    root = container;
    const { user, profile } = getState();

    root.innerHTML = renderShell({
        sections: getNavSections(),
        primaryIds: MOBILE_PRIMARY,
        name: profile?.displayName || user?.displayName || "",
        email: profile?.email || user?.email || "",
        photoUrl: profile?.photoURL || user?.photoURL || "",
        privilegeLabel: getPrivilegeLabel(profile)
    });

    root.addEventListener("click", handleClick);
    document.addEventListener("keydown", handleKeydown);
    startRouter({ container: root.querySelector("#view"), onChange: updateActive });
}

export function destroy() {
    if (!root) return;
    stopRouter();
    root.removeEventListener("click", handleClick);
    document.removeEventListener("keydown", handleKeydown);
    root.innerHTML = "";
    root = null;
}
