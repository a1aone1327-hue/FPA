/* ==============================
   #Описание
   ============================== */
/*
 * Проверка границ между слоями проекта (js/):
 *   1) раздел (js/sections/<имя>/) не импортирует другой раздел: общее живёт в services/, components/, utils/ или core/;
 *   2) services/, components/, utils/ и core/ не импортируют разделы (они ниже разделов по слоям).
 * Комментарии не считаются. Запуск из корня проекта:  node dev-tools/test-architecture.mjs
 */

/* ==============================
   #Подготовка
   ============================== */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const root = new URL("../js", import.meta.url).pathname;
const sectionsDir = join(root, "sections");
const sections = readdirSync(sectionsDir).filter((name) => statSync(join(sectionsDir, name)).isDirectory());

let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

function* walk(dir) {
    for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) yield* walk(path);
        else if (path.endsWith(".js")) yield path;
    }
}

/** Все относительные импорты файла: [{ from: путь файла, to: абсолютный путь цели }]. */
function importsOf(file) {
    const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const result = [];
    for (const match of code.matchAll(/(?:import|export)\s[^"']*?from\s*["'](\.[^"']+)["']|import\(\s*["'](\.[^"']+)["']\s*\)/g)) {
        result.push({ from: file, to: resolve(dirname(file), match[1] ?? match[2]) });
    }
    return result;
}

const sectionOf = (path) => {
    const parts = relative(sectionsDir, path).split(sep);
    return path.startsWith(sectionsDir + sep) ? parts[0] : null;
};

/* ==============================
   #Проверки
   ============================== */
check("в проекте есть разделы, и каждый лежит в своей папке", () => {
    assert.ok(sections.length >= 9, sections.join(", "));
    for (const name of ["dashboard", "analysis", "debts", "transactions", "budget"]) assert.ok(sections.includes(name), name);
});

check("раздел не импортирует другой раздел", () => {
    const offenders = [];
    for (const file of walk(sectionsDir)) {
        for (const { to } of importsOf(file)) {
            const target = sectionOf(to);
            if (target && target !== sectionOf(file)) offenders.push(`${relative(root, file)} → ${relative(root, to)}`);
        }
    }
    assert.deepEqual(offenders, [], `общее вынесите в services/, components/ или utils/:\n  ${offenders.join("\n  ")}`);
});

check("services, components, utils и core не импортируют разделы", () => {
    const offenders = [];
    for (const layer of ["services", "components", "utils", "core"]) {
        for (const file of walk(join(root, layer))) {
            for (const { to } of importsOf(file)) {
                if (to.startsWith(sectionsDir + sep) && !file.endsWith(join("core", "routes.js"))) offenders.push(`${relative(root, file)} → ${relative(root, to)}`);
            }
        }
    }
    assert.deepEqual(offenders, [], offenders.join("\n  "));
});

console.log(`\nГотово: ${passed} проверок прошли.`);
