/* ==============================
   #Описание
   ============================== */
/*
 * Страница входа: правила проверки полей и тексты ошибок Firebase.
 * Чистые функции без DOM и без Firebase — их проверяет dev-tools/test-auth-logic.mjs.
 *
 * Экспортирует: константы, validateLogin, validateRegister, validateReset,
 * getAuthErrorMessage, isSilentAuthError.
 */

/* ==============================
   #Константы
   ============================== */
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const MIN_NAME_LENGTH = 2;
export const MAX_NAME_LENGTH = 40;
export const RESEND_COOLDOWN_SECONDS = 60;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/* ==============================
   #Проверка отдельных полей
   ============================== */
/** Каждая функция возвращает текст ошибки или пустую строку, если всё в порядке. */
function checkEmail(email) {
    const value = String(email ?? "").trim();
    if (!value) return "Введите email.";
    if (!EMAIL_PATTERN.test(value)) return "Проверьте email: он должен выглядеть как name@example.com.";
    return "";
}

function checkName(name) {
    const length = String(name ?? "").trim().length;
    if (length < MIN_NAME_LENGTH || length > MAX_NAME_LENGTH) {
        return `Введите имя от ${MIN_NAME_LENGTH} до ${MAX_NAME_LENGTH} символов.`;
    }
    return "";
}

function checkNewPassword(password) {
    const value = String(password ?? "");
    if (!value) return "Придумайте пароль.";
    if (value.length < MIN_PASSWORD_LENGTH) return `Пароль — не короче ${MIN_PASSWORD_LENGTH} символов.`;
    if (value.length > MAX_PASSWORD_LENGTH) return `Пароль — не длиннее ${MAX_PASSWORD_LENGTH} символов.`;
    if (!/\p{L}/u.test(value) || !/\d/.test(value)) return "В пароле нужны и буквы, и цифры.";
    return "";
}

/* ==============================
   #Проверка форм
   ============================== */
/** Возвращает объект { имяПоля: текстОшибки }. Пустой объект — ошибок нет. */
function collect(checks) {
    const errors = {};
    for (const [field, message] of Object.entries(checks)) {
        if (message) errors[field] = message;
    }
    return errors;
}

export function validateLogin({ email, password }) {
    return collect({
        email: checkEmail(email),
        password: password ? "" : "Введите пароль."
    });
}

export function validateRegister({ name, email, password, confirm }) {
    return collect({
        name: checkName(name),
        email: checkEmail(email),
        password: checkNewPassword(password),
        confirm: !checkNewPassword(password) && password !== confirm ? "Пароли не совпадают." : ""
    });
}

export function validateReset({ email }) {
    return collect({ email: checkEmail(email) });
}

/* ==============================
   #Ошибки Firebase
   ============================== */
const SILENT_CODES = new Set(["auth/popup-closed-by-user", "auth/cancelled-popup-request"]);

const MESSAGES = {
    "auth/invalid-credential": "Неверный email или пароль.",
    "auth/invalid-login-credentials": "Неверный email или пароль.",
    "auth/wrong-password": "Неверный email или пароль.",
    "auth/user-not-found": "Неверный email или пароль.",
    "auth/invalid-email": "Проверьте email: он записан неверно.",
    "auth/user-disabled": "Этот аккаунт отключён. Обратитесь в тех. поддержку.",
    "auth/too-many-requests": "Слишком много попыток. Подождите несколько минут и повторите.",
    "auth/network-request-failed": "Нет соединения с интернетом. Проверьте сеть и повторите.",
    "auth/email-already-in-use": "Этот email уже зарегистрирован. Войдите или восстановите пароль.",
    "auth/weak-password": "Пароль слишком простой. Нужно не меньше 8 символов, буквы и цифры.",
    "auth/operation-not-allowed": "Этот способ входа не включён. В консоли Firebase: Authentication → Способ входа.",
    "auth/popup-blocked": "Браузер заблокировал окно входа. Разрешите всплывающие окна и повторите.",
    "auth/account-exists-with-different-credential": "Аккаунт с этим email уже есть. Войдите тем способом, которым регистрировались.",
    "auth/unauthorized-domain": "Этот адрес сайта не разрешён для входа. В консоли Firebase: Authentication → Настройки → Авторизованные домены."
};

/** Ошибки, которые не нужно показывать (пользователь сам закрыл окно Google). */
export function isSilentAuthError(error) {
    return SILENT_CODES.has(error?.code);
}

export function getAuthErrorMessage(error) {
    return MESSAGES[error?.code] || "Не удалось выполнить действие. Попробуйте ещё раз.";
}
