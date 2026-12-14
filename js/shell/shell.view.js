/* ==============================
   #Описание
   ============================== */
/*
 * Каркас приложения: разметка. Только шаблоны, без обработчиков (их навешивает shell.js).
 * Состав: боковое меню (компьютер), шапка с уведомлениями и меню профиля,
 * нижняя панель (телефон), область содержимого раздела.
 *
 * Экспортирует: renderShell.
 * Зависит от: core/icons.js, core/routes.js, utils/html.js, shell.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { ICONS, icon } from "../core/icons.js";
import { PAGES, buildHash } from "../core/routes.js";
import { escapeHtml } from "../utils/html.js";
import { getInitials, getSafePhotoUrl, splitSections } from "./shell.logic.js";

/* ==============================
   #Вспомогательные
   ============================== */
function renderNavLink(section) {
    return `
        <li>
            <a class="nav__link" href="${buildHash("section", section.id)}" data-route="section:${section.id}">
                ${icon(section.id, 20)}<span>${escapeHtml(section.title)}</span>
            </a>
        </li>`;
}

function renderAvatar({ name, email, photoUrl }) {
    const safeUrl = getSafePhotoUrl(photoUrl);
    const content = safeUrl
        ? `<img src="${escapeHtml(safeUrl)}" alt="" referrerpolicy="no-referrer">`
        : escapeHtml(getInitials(name, email));
    return `<span class="avatar" aria-hidden="true">${content}</span>`;
}

function renderProfileMenu({ name, email, photoUrl, privilegeLabel }) {
    const pageItems = PAGES.map((page) => `
        <a class="menu__item" role="menuitem" href="${buildHash("page", page.id)}" data-route="page:${page.id}">
            ${icon(page.id, 18)}<span>${escapeHtml(page.title)}</span>
        </a>`).join("");

    return `
        <div class="menu" id="profile-menu" role="menu" aria-label="Меню профиля" hidden>
            <div class="menu__head">
                ${renderAvatar({ name, email, photoUrl })}
                <div class="menu__who">
                    <p class="menu__name">${escapeHtml(name || email)}</p>
                    <p class="menu__email">${escapeHtml(email)}</p>
                    <span class="badge">${escapeHtml(privilegeLabel)}</span>
                </div>
            </div>
            <div class="menu__divider" role="separator"></div>
            ${pageItems}
            <div class="menu__divider" role="separator"></div>
            <button type="button" class="menu__item" role="menuitem" data-action="logout">
                ${icon("logout", 18)}<span>Выйти</span>
            </button>
        </div>`;
}

/* ==============================
   #Каркас
   ============================== */
/** data: { sections (только те, что входят в меню), primaryIds, name, email, photoUrl, privilegeLabel } */
export function renderShell(data) {
    const { primary, more } = splitSections(data.sections, data.primaryIds);

    const sideLinks = data.sections.map(renderNavLink).join("");

    const tabLinks = primary.map((section) => `
        <a class="tabbar__item" href="${buildHash("section", section.id)}" data-route="section:${section.id}">
            ${icon(section.id, 22)}<span>${escapeHtml(section.title)}</span>
        </a>`).join("");

    const moreLinks = more.map((section) => `
        <a class="menu__item" role="menuitem" href="${buildHash("section", section.id)}" data-route="section:${section.id}">
            ${icon(section.id, 18)}<span>${escapeHtml(section.title)}</span>
        </a>`).join("");

    return `
        <button type="button" class="skip-link" data-action="skip">Перейти к содержимому</button>
        <div class="shell">
            <aside class="shell__side">
                <a class="shell__brand" href="${buildHash("section", data.sections[0].id)}" aria-label="FP&amp;A — на главную">
                    <span class="shell__mark">${ICONS.logo}</span><span>FP&amp;A</span>
                </a>
                <nav class="nav" aria-label="Разделы">
                    <ul class="nav__list">${sideLinks}</ul>
                </nav>
            </aside>

            <header class="shell__header">
                <a class="shell__brand shell__brand--header" href="${buildHash("section", data.sections[0].id)}" aria-label="FP&amp;A — на главную">
                    <span class="shell__mark">${ICONS.logo}</span><span>FP&amp;A</span>
                </a>
                <div class="shell__actions">
                    <a class="icon-btn" href="${buildHash("section", "notifications")}" data-route="section:notifications" aria-label="Уведомления">
                        ${icon("notifications", 22)}
                        <span class="icon-btn__badge" data-unread hidden></span>
                    </a>
                    <div class="menu-root" data-menu-root>
                        <button type="button" class="avatar-btn" data-action="toggle-menu" data-menu="profile-menu"
                                aria-haspopup="menu" aria-expanded="false" aria-controls="profile-menu" aria-label="Меню профиля">
                            ${renderAvatar(data)}
                        </button>
                        ${renderProfileMenu(data)}
                    </div>
                </div>
            </header>

            <main class="shell__main" id="view" tabindex="-1"></main>

            <nav class="tabbar" aria-label="Разделы (нижняя панель)">
                ${tabLinks}
                <div class="menu-root tabbar__more" data-menu-root>
                    <button type="button" class="tabbar__item" data-action="toggle-menu" data-menu="more-menu" data-more
                            aria-haspopup="menu" aria-expanded="false" aria-controls="more-menu">
                        ${icon("more", 22)}<span>Ещё</span>
                    </button>
                    <div class="menu menu--up" id="more-menu" role="menu" aria-label="Другие разделы" hidden>
                        ${moreLinks}
                    </div>
                </div>
            </nav>
        </div>`;
}
