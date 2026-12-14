/* ==============================
   #Описание
   ============================== */
/*
 * Проверка core/data-paths.js: пути к данным в Firestore собираются только здесь.
 * 1) Пути остались прежними (users/{uid}/...), поэтому правила и уже сохранённые данные не затронуты.
 * 2) Сторож: ни один файл в js/ кроме data-paths.js не собирает путь "users" вручную.
 * Запуск из корня проекта:  node dev-tools/test-data-paths.mjs
 */

/* ==============================
   #Подготовка
   ============================== */
import "./fake-firebase/register.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const { dataCollection, dataDoc, dataSubcollection, profileDoc, sharedDoc } = await import("../js/core/data-paths.js");

let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

/* ==============================
   #Проверки
   ============================== */
check("профиль пользователя — users/{uid}", () => {
    assert.equal(profileDoc("u1").path, "users/u1");
});

check("коллекции данных — users/{uid}/{название}", () => {
    for (const name of ["accounts", "transactions", "categories", "goals", "budgets", "autopays"]) {
        assert.equal(dataCollection("u1", name).path, `users/u1/${name}`);
    }
});

check("документ данных — users/{uid}/{название}/{id}", () => {
    assert.equal(dataDoc("u1", "accounts", "a1").path, "users/u1/accounts/a1");
    assert.equal(dataDoc("u1", "budgets", "2026-10").path, "users/u1/budgets/2026-10");
});

check("документ без id получает новый случайный id в нужной коллекции", () => {
    const first = dataDoc("u1", "autopays");
    const second = dataDoc("u1", "autopays");
    assert.match(first.path, /^users\/u1\/autopays\/[a-z0-9]{20}$/);
    assert.notEqual(first.path, second.path);
});

check("подколлекция документа — users/{uid}/{название}/{id}/{подколлекция}", () => {
    assert.equal(dataSubcollection("u1", "credits", "k1", "payments").path, "users/u1/credits/k1/payments");
});

check("общий документ приложения не лежит в данных пользователя", () => {
    assert.equal(sharedDoc("settings", "baseCategories").path, "settings/baseCategories");
});

check("данные разных владельцев не пересекаются", () => {
    assert.notEqual(dataCollection("u1", "goals").path, dataCollection("u2", "goals").path);
});

check("сторож: никто, кроме data-paths.js, не собирает пути к данным вручную", () => {
    const root = new URL("../js", import.meta.url).pathname;
    const offenders = [];
    const walk = (dir) => {
        for (const entry of readdirSync(dir)) {
            const path = join(dir, entry);
            if (statSync(path).isDirectory()) { walk(path); continue; }
            if (!path.endsWith(".js") || path.endsWith(join("core", "data-paths.js")) || path.includes(join("core", "sdk"))) continue;
            // Комментарии не считаем: в них путь можно описывать словами.
            const code = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
            if (/\bdb\s*,\s*["']users["']/.test(code) || /\bcollection\(\s*db\b/.test(code) || /\bdoc\(\s*db\b/.test(code)) offenders.push(relative(root, path));
        }
    };
    walk(root);
    assert.deepEqual(offenders, [], `пути надо брать из core/data-paths.js: ${offenders.join(", ")}`);
});

console.log(`\nГотово: ${passed} проверок прошли.`);
