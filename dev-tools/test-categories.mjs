/* ==============================
   #Описание
   ============================== */
/*
 * Проверка логики категорий без браузера: services/categories.model.js и
 * sections/categories/categories.logic.js.
 * Запуск из корня проекта:  node dev-tools/test-categories.mjs
 */

/* ==============================
   #Импорты
   ============================== */
import assert from "node:assert/strict";
import {
    CATEGORY_COLORS, CATEGORY_ICONS, buildTree, createDefaultBaseCategories,
    isActive, mergeCategories, normalizeName, validateDraft
} from "../js/services/categories.model.js";
import {
    canManage, countActive, getDefaults, getParentOptions, getRowActions, getWriteErrorMessage
} from "../js/sections/categories/categories.logic.js";

/* ==============================
   #Проверки
   ============================== */
let passed = 0;
function check(name, fn) {
    fn();
    passed += 1;
    console.log("  ✓", name);
}

const base = createDefaultBaseCategories();
const user = [
    { id: "u1", type: "expense", name: "Кошка", icon: "🐾", color: CATEGORY_COLORS[3], parentId: null, archived: false },
    { id: "u2", type: "expense", name: "Корм", icon: "🐾", color: CATEGORY_COLORS[3], parentId: "u1", archived: false },
    { id: "u3", type: "expense", name: "Такси ночью", icon: "🚕", color: CATEGORY_COLORS[0], parentId: "base-expense-transport", archived: false }
];
const list = (hiddenIds = [], users = user) => mergeCategories({ base, user: users, hiddenIds });

check("базовые категории: уникальные id, значки и цвета из наборов, родители существуют", () => {
    assert.equal(new Set(base.map((item) => item.id)).size, base.length);
    assert.ok(base.every((item) => CATEGORY_ICONS.includes(item.icon) && CATEGORY_COLORS.includes(item.color)));
    const ids = new Set(base.map((item) => item.id));
    assert.ok(base.every((item) => !item.parentId || ids.has(item.parentId)));
    assert.ok(base.every((item) => !item.parentId || !base.find((p) => p.id === item.parentId).parentId), "только два уровня");
});
check("объединение: базовые идут перед своими, источник и скрытие проставлены", () => {
    const merged = list(["base-expense-food"]);
    assert.equal(merged.find((item) => item.id === "base-expense-food").hidden, true);
    assert.equal(merged.find((item) => item.id === "base-expense-cafe").hidden, false);
    assert.equal(merged.find((item) => item.id === "u1").source, "user");
    assert.ok(merged.findIndex((item) => item.id === "u1") > merged.findIndex((item) => item.id === "base-income-other"));
    assert.equal(merged.find((item) => item.id === "u1").hidden, false, "свои категории скрыть нельзя");
});
check("свои категории сортируются по названию по-русски", () => {
    const merged = list().filter((item) => item.source === "user").map((item) => item.name);
    assert.deepEqual(merged, [...merged].sort((a, b) => a.localeCompare(b, "ru")));
});
check("действующая категория: архив и скрытие родителя отключают и подкатегории", () => {
    const merged = list(["base-expense-transport"]);
    const byId = new Map(merged.map((item) => [item.id, item]));
    assert.equal(isActive(byId.get("base-expense-transport"), byId), false);
    assert.equal(isActive(byId.get("base-expense-transport-taxi"), byId), false);
    assert.equal(isActive(byId.get("u3"), byId), false, "своя подкатегория под скрытым базовым родителем");
    assert.equal(isActive(byId.get("base-expense-food"), byId), true);
});
check("дерево: подкатегории вложены, неактивные спрятаны или показаны", () => {
    const tree = buildTree(list(["base-expense-food"]), "expense");
    assert.ok(!tree.some(({ item }) => item.id === "base-expense-food"));
    const transport = tree.find(({ item }) => item.id === "base-expense-transport");
    assert.deepEqual(transport.children.map((child) => child.id).sort(), ["base-expense-transport-fuel", "base-expense-transport-public", "base-expense-transport-taxi", "u3"].sort());
    const all = buildTree(list(["base-expense-food"]), "expense", { includeInactive: true });
    assert.ok(all.some(({ item }) => item.id === "base-expense-food"));
});
check("дерево: виды разделены, подкатегория без родителя показывается основной", () => {
    assert.ok(buildTree(list(), "income").every(({ item }) => item.type === "income"));
    const orphan = [{ id: "o1", type: "expense", name: "Сирота", icon: "❓", color: CATEGORY_COLORS[0], parentId: "нет-такого", archived: false }];
    assert.ok(buildTree(list([], orphan), "expense").some(({ item }) => item.id === "o1"));
});
check("счётчики на вкладках учитывают только действующие", () => {
    const counts = countActive(list(["base-expense-food"]), ["expense", "income", "debt"]);
    const all = countActive(list(), ["expense", "income", "debt"]);
    assert.equal(all.expense - counts.expense, 1);
    assert.ok(all.income > 0 && all.debt > 0);
});
check("проверка черновика: название", () => {
    const ok = { name: "Спорт", type: "expense", parentId: null, icon: "🏋️", color: CATEGORY_COLORS[0], source: "user" };
    assert.deepEqual(validateDraft(ok, list()), {});
    assert.ok(validateDraft({ ...ok, name: "   " }, list()).name);
    assert.ok(validateDraft({ ...ok, name: "я".repeat(41) }, list()).name);
    assert.ok(validateDraft({ ...ok, name: "  продукты " }, list()).name, "дубль базовой, без учёта регистра и пробелов");
    assert.deepEqual(validateDraft({ ...ok, name: "Продукты", type: "income" }, list()), {}, "такое же название в другом виде — можно");
    assert.deepEqual(validateDraft({ ...ok, name: "Кошка" }, list(), { editingId: "u1" }), {}, "себя не считаем дублем");
});
check("проверка черновика: значок, цвет, вид", () => {
    const ok = { name: "Спорт", type: "expense", parentId: null, icon: "🏋️", color: CATEGORY_COLORS[0], source: "user" };
    assert.ok(validateDraft({ ...ok, icon: "x" }, list()).icon);
    assert.ok(validateDraft({ ...ok, color: "#000000" }, list()).color);
    assert.ok(validateDraft({ ...ok, type: "other" }, list()).type);
});
check("проверка черновика: вложенность", () => {
    const draft = { name: "Новая", type: "expense", parentId: "base-expense-food", icon: "🛒", color: CATEGORY_COLORS[0], source: "user" };
    assert.deepEqual(validateDraft(draft, list()), {}, "под базовую основную можно");
    assert.ok(validateDraft({ ...draft, parentId: "base-expense-transport-taxi" }, list()).parentId, "три уровня нельзя");
    assert.ok(validateDraft({ ...draft, parentId: "base-income-salary" }, list()).parentId, "родитель другого вида");
    assert.ok(validateDraft({ ...draft, parentId: "нет" }, list()).parentId, "несуществующий родитель");
    assert.ok(validateDraft({ ...draft, source: "base", parentId: "u1" }, list()).parentId, "базовая под своей нельзя");
    assert.ok(validateDraft({ ...draft, name: "Кошка 2", parentId: "u2" }, list()).parentId, "родитель — сама подкатегория");
    const withChildren = validateDraft({ name: "Кошка", type: "expense", parentId: "base-expense-food", icon: "🐾", color: CATEGORY_COLORS[3], source: "user" }, list(), { editingId: "u1" });
    assert.ok(withChildren.parentId, "категория с подкатегориями не может стать подкатегорией");
});
check("права: свои — владельцу, базовые — только ADMIN", () => {
    const [own] = list().filter((item) => item.id === "u1");
    const [shared] = list().filter((item) => item.id === "base-expense-food");
    assert.equal(canManage(own, false), true);
    assert.equal(canManage(shared, false), false);
    assert.equal(canManage(shared, true), true);
});
check("меню строки: обычный пользователь и базовая категория", () => {
    const item = list().find((entry) => entry.id === "base-expense-food");
    assert.deepEqual(getRowActions(item, { isAdmin: false }).map((a) => a.op), ["add-child", "hide"]);
    assert.deepEqual(getRowActions({ ...item, hidden: true }, { isAdmin: false }).map((a) => a.op), ["show"]);
});
check("меню строки: свои, ADMIN, архив, подкатегория", () => {
    const own = list().find((entry) => entry.id === "u1");
    assert.deepEqual(getRowActions(own, { isAdmin: false }).map((a) => a.op), ["edit", "add-child", "archive"]);
    const shared = list().find((entry) => entry.id === "base-expense-food");
    assert.deepEqual(getRowActions(shared, { isAdmin: true }).map((a) => a.op), ["edit", "add-child", "hide", "archive"]);
    assert.deepEqual(getRowActions({ ...own, archived: true }, { isAdmin: false }).map((a) => a.op), ["restore"]);
    const child = list().find((entry) => entry.id === "u2");
    assert.ok(!getRowActions(child, { isAdmin: false }).some((a) => a.op === "add-child"), "у подкатегории нет подкатегорий");
});
check("варианты родителя: только основные, действующие, того же вида", () => {
    const options = getParentOptions(list(["base-expense-cafe"]), "expense", { source: "user" }).map((item) => item.id);
    assert.ok(options.includes("base-expense-food") && options.includes("u1"));
    assert.ok(!options.includes("base-expense-cafe"), "скрытая");
    assert.ok(!options.includes("u2") && !options.includes("base-expense-transport-taxi"), "подкатегории");
    assert.ok(!options.some((id) => id.startsWith("base-income")), "другой вид");
    assert.ok(!getParentOptions(list(), "expense", { source: "base" }).some((item) => item.id === "u1"), "для базовой — только базовые");
    assert.ok(!getParentOptions(list(), "expense", { source: "user", editingId: "u1" }).some((item) => item.id === "u1"), "себя нет");
});
check("значения формы по умолчанию и тексты ошибок", () => {
    assert.equal(getDefaults("income").icon, "💼");
    assert.equal(getDefaults("expense", { parentId: "x" }).parentId, "x");
    assert.match(getWriteErrorMessage({ code: "permission-denied" }), /правила/);
    assert.match(getWriteErrorMessage({ code: "unavailable" }), /соединения/);
    assert.match(getWriteErrorMessage(new Error("x")), /Не удалось/);
    assert.equal(normalizeName("  а   б  "), "а б");
});

console.log(`\nПройдено проверок: ${passed}`);
