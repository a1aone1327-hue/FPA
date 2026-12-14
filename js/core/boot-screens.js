/* ==============================
   #Описание
   ============================== */
/*
 * Служебные экраны запуска: «Загружаем…» и «Не удалось загрузить профиль».
 * Нужны между входом в аккаунт и показом приложения.
 *
 * Экспортирует: showSplash, showLoadError, getLoadErrorMessage.
 * Зависит от: core/icons.js, utils/html.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { ICONS } from "./icons.js";
import { escapeHtml } from "../utils/html.js";

/* ==============================
   #Основные функции
   ============================== */
export function showSplash(root) {
    root.innerHTML = `
        <div class="splash splash--loading" role="status">
            <div class="splash__mark">${ICONS.logo}</div>
            <p class="splash__text">Загружаем…</p>
        </div>`;
}

/** Понятное сообщение по ошибке загрузки профиля из Firestore. */
export function getLoadErrorMessage(error) {
    switch (error?.code) {
        case "permission-denied":
            return "Нет доступа к базе данных. Опубликуйте правила Firestore (файл firestore.rules) и повторите.";
        case "unavailable":
            return "Нет соединения с базой данных. Проверьте интернет и повторите.";
        default:
            return "Не удалось загрузить профиль. Повторите попытку.";
    }
}

/** Экран ошибки с кнопками «Повторить» и «Выйти». */
export function showLoadError(root, { message, onRetry, onLogout }) {
    root.innerHTML = `
        <div class="splash" role="alert">
            <div class="splash__mark">${ICONS.logo}</div>
            <h1 class="splash__title">Профиль не загрузился</h1>
            <p class="splash__text">${escapeHtml(message)}</p>
            <div class="splash__actions">
                <button type="button" class="btn btn--primary" data-boot="retry">Повторить</button>
                <button type="button" class="btn btn--secondary" data-boot="logout">Выйти</button>
            </div>
        </div>`;
    root.querySelector('[data-boot="retry"]').addEventListener("click", onRetry);
    root.querySelector('[data-boot="logout"]').addEventListener("click", onLogout);
}
