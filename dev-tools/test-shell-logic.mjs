/* ==============================
   #Описание
   ============================== */
/*
 * Проверка логики каркаса: адреса (core/routes.js) и shell.logic.js — без браузера.
 * Запуск из корня проекта:  node dev-tools/test-shell-logic.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import { DEFAULT_SECTION, MOBILE_PRIMARY, PAGES, SECTIONS, buildHash, findEntry, getNavSections, parseHash } from "../js/core/routes.js";
import { getInitials, getSafePhotoUrl, splitSections } from "../js/shell/shell.logic.js";

/* ==============================
   #Проверки
   ============================== */
let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

check("в приложении 9 разделов и 3 страницы профиля", () => {
    assert.equal(SECTIONS.length, 9);
    assert.deepEqual(PAGES.map((page) => page.id), ["profile", "faq", "techsupport"]);
});
check("id разделов не повторяются", () => {
    const ids = [...SECTIONS, ...PAGES].map((entry) => entry.id);
    assert.equal(new Set(ids).size, ids.length);
});
check("адрес раздела и страницы разбирается", () => {
    assert.deepEqual(parseHash("#/budget"), { kind: "section", id: "budget" });
    assert.deepEqual(parseHash("#/page/faq"), { kind: "page", id: "faq" });
});
check("непонятный адрес ведёт на главную", () => {
    for (const hash of ["", "#", "#/", "#/nope", "#/page/nope", "#/page", "#/budget/extra", "#/page/faq/extra"]) {
        assert.deepEqual(parseHash(hash), { kind: "section", id: DEFAULT_SECTION }, hash);
    }
});
check("buildHash и parseHash взаимно обратны", () => {
    for (const entry of SECTIONS) assert.deepEqual(parseHash(buildHash("section", entry.id)), { kind: "section", id: entry.id });
    for (const entry of PAGES) assert.deepEqual(parseHash(buildHash("page", entry.id)), { kind: "page", id: entry.id });
});
check("findEntry находит запись", () => {
    assert.equal(findEntry({ kind: "section", id: "debts" }).title, "Кредиты и долги");
    assert.equal(findEntry({ kind: "page", id: "techsupport" }).title, "Тех. поддержка");
});
check("в меню 8 разделов: «Уведомления» открываются только колокольчиком", () => {
    const nav = getNavSections();
    assert.equal(nav.length, 8);
    assert.ok(!nav.some((section) => section.id === "notifications"));
    assert.deepEqual(parseHash("#/notifications"), { kind: "section", id: "notifications" });
});
check("«Календарь» — не раздел; старый адрес ведёт в «Операции»", () => {
    assert.ok(!SECTIONS.some((section) => section.id === "calendar"));
    assert.deepEqual(parseHash("#/calendar"), { kind: "section", id: "transactions" });
});
check("в нижней панели телефона 4 раздела, остальные в «Ещё»", () => {
    const { primary, more } = splitSections(getNavSections(), MOBILE_PRIMARY);
    assert.equal(primary.length, 4);
    assert.deepEqual(more.map((section) => section.id), ["goals", "autopays", "debts", "categories"]);
});
check("инициалы аватара", () => {
    assert.equal(getInitials("Анна Петрова", "a@b.co"), "АП");
    assert.equal(getInitials("анна", "a@b.co"), "А");
    assert.equal(getInitials("", "zed@b.co"), "Z");
    assert.equal(getInitials("", ""), "?");
});
check("фото аватара: только https", () => {
    assert.equal(getSafePhotoUrl("https://lh3.googleusercontent.com/a"), "https://lh3.googleusercontent.com/a");
    assert.equal(getSafePhotoUrl("javascript:alert(1)"), "");
    assert.equal(getSafePhotoUrl("http://x/y.png"), "");
    assert.equal(getSafePhotoUrl(null), "");
});

console.log(`\nПройдено проверок: ${passed}`);
