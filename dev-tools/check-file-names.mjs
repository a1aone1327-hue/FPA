/* ==============================
   #Описание
   ============================== */
/*
 * Проверяет, что в именах папок и файлов проекта нет слов, которые блокировщики
 * рекламы и приватности режут по адресу (analytics, tracking, ads …). Такой файл
 * у части пользователей просто не загрузится, и раздел не откроется.
 * Запуск из корня проекта:  node dev-tools/check-file-names.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import fs from "node:fs";
import path from "node:path";

/* ==============================
   #Константы
   ============================== */
const ROOT = path.resolve(import.meta.dirname, "..");
const SCAN_DIRS = ["js", "css", "dev-tools"];
const FORBIDDEN = /analytics|tracking|tracker|telemetry|banner|advert|(^|[-_.])ads?([-_.]|$)|pixel|beacon|adsense|doubleclick/i;

/* ==============================
   #Основные функции
   ============================== */
function walk(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return [full, ...(entry.isDirectory() ? walk(full) : [])];
    });
}

const bad = SCAN_DIRS
    .filter((dir) => fs.existsSync(path.join(ROOT, dir)))
    .flatMap((dir) => walk(path.join(ROOT, dir)))
    .filter((file) => FORBIDDEN.test(path.basename(file)))
    .map((file) => path.relative(ROOT, file));

if (bad.length) {
    console.error("Имена, которые могут блокироваться расширениями браузера:\n  " + bad.join("\n  "));
    process.exit(1);
}
console.log("Имена файлов и папок в порядке.");
