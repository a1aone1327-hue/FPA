/* ==============================
   #Описание
   ============================== */
/*
 * Страница входа: разметка. Только шаблоны (строки HTML), без обработчиков —
 * их навешивает auth.js.
 *
 * Экспортирует: renderAuthShell, renderPanel.
 * Зависит от: core/icons.js, utils/html.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { ICONS } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { MAX_NAME_LENGTH, MIN_PASSWORD_LENGTH } from "./auth.logic.js";

/* ==============================
   #Вспомогательные
   ============================== */
/** Обёртка поля: подпись, поле, подсказка и место под ошибку. */
function renderField({ name, label, type = "text", autocomplete, value = "", hint = "", labelExtra = "", attrs = "" }) {
    const id = `auth-${name}`;
    const hintHtml = hint ? `<p class="field__hint" id="${id}-hint">${escapeHtml(hint)}</p>` : "";
    return `
        <div class="field" data-field="${name}">
            <div class="field__row">
                <label class="field__label" for="${id}">${escapeHtml(label)}</label>
                ${labelExtra}
            </div>
            <input class="input" id="${id}" name="${name}" type="${type}" autocomplete="${autocomplete}"
                   value="${escapeHtml(value)}" aria-describedby="${id}-error${hint ? ` ${id}-hint` : ""}" ${attrs}>
            ${hintHtml}
            <p class="field__error" id="${id}-error" data-error hidden></p>
        </div>`;
}

function renderPasswordField({ name, label, autocomplete, hint = "", labelExtra = "" }) {
    const id = `auth-${name}`;
    const hintHtml = hint ? `<p class="field__hint" id="${id}-hint">${escapeHtml(hint)}</p>` : "";
    return `
        <div class="field" data-field="${name}">
            <div class="field__row">
                <label class="field__label" for="${id}">${escapeHtml(label)}</label>
                ${labelExtra}
            </div>
            <div class="input-group">
                <input class="input" id="${id}" name="${name}" type="password" autocomplete="${autocomplete}"
                       aria-describedby="${id}-error${hint ? ` ${id}-hint` : ""}">
                <button type="button" class="input-group__btn" data-action="toggle-password"
                        aria-label="Показать пароль" aria-pressed="false">${ICONS.eye}</button>
            </div>
            ${hintHtml}
            <p class="field__error" id="${id}-error" data-error hidden></p>
        </div>`;
}

function renderHead(title, lead) {
    return `
        <header class="auth-head">
            <h1 class="auth-title" id="auth-title">${title}</h1>
            <p class="auth-lead">${lead}</p>
        </header>`;
}

function renderGoogleButton(label) {
    return `
        <button type="button" class="btn btn--secondary btn--block auth-google" data-action="google">
            <span class="auth-google__icon">${ICONS.google}</span>
            <span data-label>${label}</span>
        </button>`;
}

const ALERT_SLOT = `<div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>`;

/* ==============================
   #Левая панель
   ============================== */
/** Каркас страницы: панель с графиком «план и факт» и пустое место под форму. */
export function renderAuthShell() {
    return `
        <div class="auth">
            <section class="auth__hero">
                <div class="auth-brand">
                    <span class="auth-brand__mark">${ICONS.logo}</span>
                    <span>FP&amp;A</span>
                </div>

                <svg class="auth-chart" viewBox="0 0 560 300" role="img"
                     aria-label="График: линия факта расходится с пунктирной линией плана">
                    <g class="auth-chart__grid-group">
                        <line class="auth-chart__grid" x1="0" y1="40" x2="560" y2="40"/>
                        <line class="auth-chart__grid" x1="0" y1="105" x2="560" y2="105"/>
                        <line class="auth-chart__grid" x1="0" y1="170" x2="560" y2="170"/>
                        <line class="auth-chart__grid" x1="0" y1="235" x2="560" y2="235"/>
                        <line class="auth-chart__grid" x1="0" y1="290" x2="560" y2="290"/>
                    </g>
                    <path class="auth-chart__plan" d="M8 244 C80 232 130 200 200 184 S320 134 380 108 S424 86 440 80"/>
                    <path class="auth-chart__fact" pathLength="1" d="M8 244 C80 236 132 214 200 206 S320 178 380 160 S424 146 440 140"/>
                    <g class="auth-chart__reveal">
                        <circle class="auth-chart__dot-plan" cx="440" cy="80" r="5"/>
                        <circle class="auth-chart__dot-fact" cx="440" cy="140" r="5.5"/>
                        <path class="auth-chart__gap" d="M456 80 V140 M452 80 H460 M452 140 H460"/>
                        <text class="auth-chart__label" x="472" y="85">план</text>
                        <text class="auth-chart__label auth-chart__label--muted" x="472" y="115">отклонение</text>
                        <text class="auth-chart__label" x="472" y="145">факт</text>
                    </g>
                </svg>

                <div class="auth-pitch">
                    <p class="auth-pitch__title">Сравнивайте план с тем, что вышло на самом деле</p>
                    <p class="auth-pitch__text">Бюджет, цели и платежи в одном месте. Прогноз на конец месяца считается сам.</p>
                </div>
            </section>

            <main class="auth__panel" id="auth-panel" tabindex="-1"></main>
        </div>`;
}

/* ==============================
   #Правая панель
   ============================== */
function renderLogin({ email }) {
    return `
        ${renderHead("Вход в аккаунт", "Войдите, чтобы продолжить работу с бюджетом.")}
        <div class="auth-stack">
            ${renderGoogleButton("Войти через Google")}
            <div class="divider">или по email</div>
            <form class="auth-form" data-form="login" novalidate>
                ${ALERT_SLOT}
                ${renderField({ name: "email", label: "Email", type: "email", autocomplete: "username", value: email, attrs: 'inputmode="email" autocapitalize="off" spellcheck="false"' })}
                ${renderPasswordField({
                    name: "password",
                    label: "Пароль",
                    autocomplete: "current-password",
                    labelExtra: `<button type="button" class="link" data-action="switch-mode" data-mode="reset">Забыли пароль?</button>`
                })}
                <label class="checkbox">
                    <input type="checkbox" name="remember" checked>
                    <span>Запомнить меня на этом устройстве</span>
                </label>
                <button type="submit" class="btn btn--primary btn--block"><span data-label>Войти</span></button>
            </form>
        </div>
        <p class="auth-switch">Нет аккаунта?
            <button type="button" class="link" data-action="switch-mode" data-mode="register">Зарегистрироваться</button>
        </p>`;
}

function renderRegister({ email }) {
    return `
        ${renderHead("Создание аккаунта", "Укажите имя, email и пароль — остальное настроите позже.")}
        <div class="auth-stack">
            ${renderGoogleButton("Продолжить через Google")}
            <div class="divider">или по email</div>
            <form class="auth-form" data-form="register" novalidate>
                ${ALERT_SLOT}
                ${renderField({ name: "name", label: "Имя", autocomplete: "name", attrs: `maxlength="${MAX_NAME_LENGTH}"` })}
                ${renderField({ name: "email", label: "Email", type: "email", autocomplete: "email", value: email, attrs: 'inputmode="email" autocapitalize="off" spellcheck="false"' })}
                ${renderPasswordField({
                    name: "password",
                    label: "Пароль",
                    autocomplete: "new-password",
                    hint: `Не короче ${MIN_PASSWORD_LENGTH} символов, с буквами и цифрами.`
                })}
                ${renderPasswordField({ name: "confirm", label: "Повторите пароль", autocomplete: "new-password" })}
                <button type="submit" class="btn btn--primary btn--block"><span data-label>Создать аккаунт</span></button>
            </form>
        </div>
        <p class="auth-switch">Уже есть аккаунт?
            <button type="button" class="link" data-action="switch-mode" data-mode="login">Войти</button>
        </p>`;
}

function renderReset({ email }) {
    return `
        ${renderHead("Сброс пароля", "Введите email аккаунта — отправим ссылку, по которой можно задать новый пароль.")}
        <form class="auth-form" data-form="reset" novalidate>
            ${ALERT_SLOT}
            ${renderField({ name: "email", label: "Email", type: "email", autocomplete: "username", value: email, attrs: 'inputmode="email" autocapitalize="off" spellcheck="false"' })}
            <button type="submit" class="btn btn--primary btn--block"><span data-label>Отправить ссылку</span></button>
        </form>
        <p class="auth-switch">
            <button type="button" class="link" data-action="switch-mode" data-mode="login">Вернуться ко входу</button>
        </p>`;
}

function renderVerify({ email }) {
    return `
        ${renderHead("Подтвердите email", `Мы отправили письмо на <span class="auth-email">${escapeHtml(email)}</span>. Откройте его и перейдите по ссылке — после этого откроется доступ к приложению.`)}
        <div class="auth-stack auth-stack--tight">
            ${ALERT_SLOT}
            <button type="button" class="btn btn--primary btn--block" data-action="check-verified"><span data-label>Я подтвердил email</span></button>
            <button type="button" class="btn btn--secondary btn--block" data-action="resend"><span data-label>Отправить письмо ещё раз</span></button>
        </div>
        <p class="auth-switch">Не тот email?
            <button type="button" class="link" data-action="logout">Выйти и войти в другой аккаунт</button>
        </p>`;
}

const PANELS = {
    login: renderLogin,
    register: renderRegister,
    reset: renderReset,
    verify: renderVerify
};

/* ==============================
   #Экспорт
   ============================== */
/** Содержимое правой панели для режима: login | register | reset | verify. */
export function renderPanel(mode, data) {
    return (PANELS[mode] || renderLogin)(data);
}
