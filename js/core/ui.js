/* ==============================
   #Описание
   ============================== */
/*
 * Общие элементы интерфейса: всплывающие уведомления (toast), модальные окна и
 * окно подтверждения. Окна построены на встроенном элементе <dialog>: он сам
 * удерживает фокус внутри, закрывается по Esc и затемняет страницу.
 *
 * Экспортирует: showToast, openModal, confirmDialog.
 * Зависит от: core/icons.js, utils/html.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "./icons.js";
import { escapeHtml } from "../utils/html.js";

/* ==============================
   #Уведомления
   ============================== */
function getToastRoot() {
    let root = document.getElementById("toast-root");
    if (!root) {
        root = document.createElement("div");
        root.id = "toast-root";
        root.className = "toast-root";
        root.setAttribute("aria-live", "polite");
        document.body.append(root);
    }
    return root;
}

/** type: "info" | "success" | "error". Текст вставляется как текст, не как HTML. */
export function showToast(message, { type = "info", duration = 5000 } = {}) {
    const toast = document.createElement("div");
    toast.className = `toast toast--${type}`;
    toast.textContent = message;
    getToastRoot().append(toast);
    setTimeout(() => toast.remove(), duration);
}

/* ==============================
   #Модальное окно
   ============================== */
let modalCounter = 0;

/**
 * Открывает окно с заголовком и содержимым.
 * bodyHtml — готовая разметка (данные пользователя в ней уже должны быть экранированы).
 * onMount(dialog, close) вызывается после показа: там навешиваем обработчики.
 * onClose() вызывается при любом закрытии (крестик, Esc, клик по фону, close()).
 * Возвращает { element, close }.
 */
export function openModal({ title, bodyHtml, onMount, onClose, size = "m" }) {
    const titleId = `modal-title-${++modalCounter}`;
    const dialog = document.createElement("dialog");
    dialog.className = `modal modal--${size}`;
    dialog.setAttribute("aria-labelledby", titleId);
    dialog.innerHTML = `
        <div class="modal__box">
            <header class="modal__head">
                <h2 class="modal__title" id="${titleId}">${escapeHtml(title)}</h2>
                <button type="button" class="icon-btn" data-modal-close aria-label="Закрыть">${icon("close", 20)}</button>
            </header>
            <div class="modal__body">${bodyHtml}</div>
        </div>`;
    document.body.append(dialog);

    const close = () => {
        if (dialog.open) dialog.close();
    };

    dialog.addEventListener("click", (event) => {
        // Клик по затемнённому фону приходит на сам <dialog>, а не на содержимое.
        if (event.target === dialog || event.target.closest("[data-modal-close]")) close();
    });
    dialog.addEventListener("close", () => {
        dialog.remove();
        onClose?.();
    });

    dialog.showModal();
    onMount?.(dialog, close);
    return { element: dialog, close };
}

/* ==============================
   #Подтверждение
   ============================== */
/** Спрашивает «Вы уверены?». Возвращает Promise<boolean>: true — подтвердили. */
export function confirmDialog({ title, message, confirmText = "Подтвердить", cancelText = "Отмена" }) {
    return new Promise((resolve) => {
        let answer = false;
        openModal({
            title,
            size: "s",
            bodyHtml: `
                <p class="modal__text">${escapeHtml(message)}</p>
                <div class="modal__actions">
                    <button type="button" class="btn btn--secondary" data-modal-close>${escapeHtml(cancelText)}</button>
                    <button type="button" class="btn btn--primary" data-confirm>${escapeHtml(confirmText)}</button>
                </div>`,
            onMount: (dialog, close) => {
                dialog.querySelector("[data-confirm]").addEventListener("click", () => {
                    answer = true;
                    close();
                });
                dialog.querySelector("[data-confirm]").focus();
            },
            onClose: () => resolve(answer)
        });
    });
}
