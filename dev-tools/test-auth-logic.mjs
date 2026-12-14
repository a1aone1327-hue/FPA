/* ==============================
   #Описание
   ============================== */
/*
 * Проверка логики страницы входа (js/pages/auth/auth.logic.js) без браузера.
 * Запуск из корня проекта:  node dev-tools/test-auth-logic.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import {
    validateLogin, validateRegister, validateReset,
    getAuthErrorMessage, isSilentAuthError
} from "../js/pages/auth/auth.logic.js";

/* ==============================
   #Проверки
   ============================== */
let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

check("вход: пустые поля дают ошибки", () => {
    assert.deepEqual(Object.keys(validateLogin({ email: "", password: "" })), ["email", "password"]);
});
check("вход: корректные данные проходят", () => {
    assert.deepEqual(validateLogin({ email: " a@b.co ", password: "x" }), {});
});
check("email: без домена не проходит", () => {
    assert.ok(validateReset({ email: "a@b" }).email);
    assert.ok(validateReset({ email: "a b@c.ru" }).email);
    assert.deepEqual(validateReset({ email: "name@example.com" }), {});
});
check("регистрация: короткий пароль", () => {
    assert.ok(validateRegister({ name: "Ян", email: "a@b.co", password: "a1", confirm: "a1" }).password);
});
check("регистрация: пароль без цифры или без буквы", () => {
    assert.ok(validateRegister({ name: "Ян", email: "a@b.co", password: "abcdefgh", confirm: "abcdefgh" }).password);
    assert.ok(validateRegister({ name: "Ян", email: "a@b.co", password: "12345678", confirm: "12345678" }).password);
});
check("регистрация: кириллица считается буквами", () => {
    assert.deepEqual(validateRegister({ name: "Ян", email: "a@b.co", password: "пароль123", confirm: "пароль123" }), {});
});
check("регистрация: пароли не совпадают", () => {
    const errors = validateRegister({ name: "Ян", email: "a@b.co", password: "abcd1234", confirm: "abcd12345" });
    assert.deepEqual(Object.keys(errors), ["confirm"]);
});
check("регистрация: имя 1 символ и 41 символ", () => {
    assert.ok(validateRegister({ name: "Я", email: "a@b.co", password: "abcd1234", confirm: "abcd1234" }).name);
    assert.ok(validateRegister({ name: "я".repeat(41), email: "a@b.co", password: "abcd1234", confirm: "abcd1234" }).name);
});
check("ошибки Firebase: понятные тексты", () => {
    assert.match(getAuthErrorMessage({ code: "auth/invalid-credential" }), /Неверный email или пароль/);
    assert.match(getAuthErrorMessage({ code: "auth/email-already-in-use" }), /уже зарегистрирован/);
    assert.match(getAuthErrorMessage({ code: "auth/что-то-новое" }), /Попробуйте ещё раз/);
});
check("закрытое окно Google — тихая ошибка", () => {
    assert.equal(isSilentAuthError({ code: "auth/popup-closed-by-user" }), true);
    assert.equal(isSilentAuthError({ code: "auth/invalid-credential" }), false);
});

console.log(`\nПройдено проверок: ${passed}`);
