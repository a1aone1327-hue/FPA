/* ==============================
   #Описание
   ============================== */
/*
 * Страница входа и регистрации. Четыре режима одной страницы:
 *   login — вход, register — регистрация, reset — сброс пароля,
 *   verify — ожидание подтверждения email.
 * После успешного входа страница ничего не открывает сама: о входе узнаёт main.js
 * через onUserChanged и показывает следующий экран.
 *
 * Экспортирует: init(container, context), destroy().
 *   context: { mode, user, onVerified }.
 * Зависит от: core/auth.js, core/icons.js, auth.view.js, auth.logic.js, utils/html.js.
 */

/* ==============================
   #Импорты
   ============================== */
import {
    loginWithEmail,
    loginWithGoogle,
    logout,
    needsEmailVerification,
    registerWithEmail,
    reloadCurrentUser,
    resendVerificationEmail,
    sendResetEmail
} from "../../core/auth.js";
import { ICONS } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { renderAuthShell, renderPanel } from "./auth.view.js";
import {
    RESEND_COOLDOWN_SECONDS,
    getAuthErrorMessage,
    isSilentAuthError,
    validateLogin,
    validateRegister,
    validateReset
} from "./auth.logic.js";

/* ==============================
   #Состояние
   ============================== */
let root = null;
let context = {};
let state = null;
let cooldownTimer = null;

/* ==============================
   #Вспомогательные
   ============================== */
// Страница может закрыться, пока идёт запрос (например, после входа), поэтому root проверяем везде.
const $ = (selector) => root?.querySelector(selector) ?? null;

function setLabel(button, text) {
    const label = button.querySelector("[data-label]");
    if (label) label.textContent = text;
}

/** Блокирует кнопку и показывает индикатор, пока идёт запрос. */
function setBusy(button, busy) {
    if (!button || !state) return;
    state.busy = busy;
    button.disabled = busy;
    if (busy) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
}

function showAlert(type, message) {
    const slot = $('[data-slot="alert"]');
    if (!slot) return;
    const role = type === "error" ? "alert" : "status";
    slot.innerHTML = `<div class="alert alert--${type}" role="${role}">${escapeHtml(message)}</div>`;
}

function clearAlert() {
    const slot = $('[data-slot="alert"]');
    if (slot) slot.innerHTML = "";
}

function showFieldError(form, name, message) {
    const field = form.querySelector(`[data-field="${name}"]`);
    if (!field) return;
    const input = field.querySelector("input");
    const error = field.querySelector("[data-error]");
    error.textContent = message;
    error.hidden = !message;
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
}

/** Показывает ошибки полей и переводит фокус на первое проблемное. */
function showFieldErrors(form, errors) {
    form.querySelectorAll("[data-field]").forEach((field) => {
        showFieldError(form, field.dataset.field, errors[field.dataset.field] || "");
    });
    const firstInvalid = form.querySelector('[aria-invalid="true"]');
    if (firstInvalid) firstInvalid.focus();
}

/** Ошибка действия: тихие (закрытое окно Google) не показываем. */
function handleActionError(error) {
    if (isSilentAuthError(error)) return;
    console.warn("[auth]", error?.code || error);
    showAlert("error", getAuthErrorMessage(error));
}

/* Обратный отсчёт на кнопке (повторная отправка письма и т.п.). */
function stopCooldown() {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
}

function startCooldown(button, seconds, label) {
    stopCooldown();
    if (!root) return;
    let left = seconds;
    const paint = () => setLabel(button, `${label} (${left} с)`);
    button.disabled = true;
    paint();
    cooldownTimer = setInterval(() => {
        left -= 1;
        if (left <= 0) {
            stopCooldown();
            button.disabled = false;
            setLabel(button, label);
        } else {
            paint();
        }
    }, 1000);
}

/* ==============================
   #Режимы
   ============================== */
function renderMode(mode, { focus = true } = {}) {
    stopCooldown();
    state.mode = mode;
    const panel = $("#auth-panel");
    panel.innerHTML = renderPanel(mode, { email: state.email });
    if (!focus) return;
    const firstInput = panel.querySelector("input:not([type='checkbox'])");
    (firstInput || panel).focus();
}

/* ==============================
   #Основные функции
   ============================== */
async function submitLogin(form) {
    const data = {
        email: form.email.value,
        password: form.password.value,
        remember: form.remember.checked
    };
    const errors = validateLogin(data);
    showFieldErrors(form, errors);
    if (Object.keys(errors).length) return;

    clearAlert();
    const button = form.querySelector('[type="submit"]');
    setBusy(button, true);
    try {
        await loginWithEmail(data);
        // Дальше работает main.js: он получит пользователя и откроет нужный экран.
    } catch (error) {
        setBusy(button, false);
        handleActionError(error);
    }
}

async function submitRegister(form) {
    const data = {
        name: form.name.value,
        email: form.email.value,
        password: form.password.value,
        confirm: form.confirm.value
    };
    const errors = validateRegister(data);
    showFieldErrors(form, errors);
    if (Object.keys(errors).length) return;

    clearAlert();
    const button = form.querySelector('[type="submit"]');
    setBusy(button, true);
    try {
        await registerWithEmail(data);
    } catch (error) {
        setBusy(button, false);
        handleActionError(error);
    }
}

async function submitReset(form) {
    const data = { email: form.email.value };
    const errors = validateReset(data);
    showFieldErrors(form, errors);
    if (Object.keys(errors).length) return;

    clearAlert();
    const button = form.querySelector('[type="submit"]');
    setBusy(button, true);
    try {
        await sendResetEmail(data.email);
        // Ответ одинаковый, есть такой аккаунт или нет: так посторонний не узнает, кто у нас зарегистрирован.
        showAlert("success", "Если аккаунт с таким email есть, мы отправили на него ссылку для сброса пароля. Проверьте почту и папку «Спам».");
        setBusy(button, false);
        startCooldown(button, 30, "Отправить ещё раз");
    } catch (error) {
        setBusy(button, false);
        handleActionError(error);
    }
}

async function submitGoogle(button) {
    clearAlert();
    setBusy(button, true);
    try {
        await loginWithGoogle();
    } catch (error) {
        handleActionError(error);
    }
    setBusy(button, false);
}

async function checkVerified(button) {
    clearAlert();
    setBusy(button, true);
    try {
        const user = await reloadCurrentUser();
        if (user && !needsEmailVerification(user)) {
            context.onVerified?.();
            return;
        }
        showAlert("info", "Email пока не подтверждён. Откройте письмо, перейдите по ссылке и нажмите кнопку снова.");
    } catch (error) {
        handleActionError(error);
    }
    setBusy(button, false);
}

async function resendVerification(button) {
    clearAlert();
    setBusy(button, true);
    try {
        await resendVerificationEmail();
        showAlert("success", "Письмо отправлено. Проверьте почту и папку «Спам».");
        setBusy(button, false);
        startCooldown(button, RESEND_COOLDOWN_SECONDS, "Отправить письмо ещё раз");
    } catch (error) {
        setBusy(button, false);
        handleActionError(error);
    }
}

function togglePassword(button) {
    const input = button.closest(".input-group").querySelector("input");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.setAttribute("aria-pressed", String(show));
    button.setAttribute("aria-label", show ? "Скрыть пароль" : "Показать пароль");
    button.innerHTML = show ? ICONS.eyeOff : ICONS.eye;
}

/* ==============================
   #Обработчики
   ============================== */
function handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target || !root.contains(target) || target.disabled) return;

    switch (target.dataset.action) {
        case "switch-mode":
            renderMode(target.dataset.mode);
            break;
        case "google":
            if (!state.busy) submitGoogle(target);
            break;
        case "toggle-password":
            togglePassword(target);
            break;
        case "check-verified":
            if (!state.busy) checkVerified(target);
            break;
        case "resend":
            if (!state.busy) resendVerification(target);
            break;
        case "logout":
            logout();
            break;
    }
}

function handleSubmit(event) {
    event.preventDefault();
    if (state.busy) return;
    const form = event.target;
    switch (form.dataset.form) {
        case "login": submitLogin(form); break;
        case "register": submitRegister(form); break;
        case "reset": submitReset(form); break;
    }
}

function handleInput(event) {
    const input = event.target;
    if (input.name === "email") state.email = input.value;
    // Как только человек начал исправлять поле, ошибка под ним больше не нужна.
    if (input.getAttribute("aria-invalid") === "true") {
        const form = input.closest("form");
        if (form) showFieldError(form, input.name, "");
    }
}

// Письмо подтверждения открывают в другой вкладке: когда человек возвращается, проверяем сами.
function handleVisibility() {
    if (document.visibilityState !== "visible" || state?.mode !== "verify" || state.busy) return;
    reloadCurrentUser()
        .then((user) => {
            if (user && !needsEmailVerification(user)) context.onVerified?.();
        })
        .catch(() => {});
}

/* ==============================
   #Экспорт
   ============================== */
export function init(container, newContext = {}) {
    destroy();
    root = container;
    context = newContext;
    state = {
        mode: newContext.mode || "login",
        email: newContext.user?.email || "",
        busy: false
    };

    root.innerHTML = renderAuthShell();
    root.addEventListener("click", handleClick);
    root.addEventListener("submit", handleSubmit);
    root.addEventListener("input", handleInput);
    document.addEventListener("visibilitychange", handleVisibility);

    // Фокус при первом показе не ставим: на телефоне он сразу открыл бы клавиатуру.
    renderMode(state.mode, { focus: false });
}

export function destroy() {
    if (!root) return;
    stopCooldown();
    root.removeEventListener("click", handleClick);
    root.removeEventListener("submit", handleSubmit);
    root.removeEventListener("input", handleInput);
    document.removeEventListener("visibilitychange", handleVisibility);
    root.innerHTML = "";
    root = null;
    state = null;
    context = {};
}
