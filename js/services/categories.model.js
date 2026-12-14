/* ==============================
   #Описание
   ============================== */
/*
 * Категории: общие правила и чистые функции без DOM и Firebase.
 * Нужны и разделу «Категории», и всем разделам, где категорию выбирают
 * (операции, бюджет, аналитика).
 *
 * Категории бывают двух видов:
 *   base — базовые, одинаковые для всех (хранятся в settings/baseCategories,
 *          меняет только ADMIN; до первой правки берутся из кода);
 *   user — свои (users/{uid}/categories).
 * Есть два уровня: основная категория и подкатегория (parentId).
 * Удалять категории нельзя, только архивировать: на них ссылаются старые операции.
 *
 * Экспортирует: CATEGORY_TYPES, CATEGORY_ICONS, CATEGORY_COLORS, NAME_MAX,
 * createDefaultBaseCategories, mergeCategories, isActive, buildTree,
 * validateDraft, normalizeName, getTypeTitle.
 */

/* ==============================
   #Константы
   ============================== */
export const CATEGORY_TYPES = Object.freeze([
    { id: "expense", title: "Расходы" },
    { id: "income", title: "Доходы" },
    { id: "debt", title: "Кредиты и долги" }
]);

export const NAME_MAX = 40;

// Значки и цвета выбираются только из этих наборов (так же проверяют правила Firestore).
export const CATEGORY_ICONS = Object.freeze([
    "🛒", "🍽️", "☕", "🍷", "🚌", "🚕", "🚗", "⛽", "🏠", "💡",
    "📱", "🌐", "💊", "🏥", "👕", "👟", "🎬", "🎮", "🎵", "📚",
    "🎓", "🎁", "🎂", "✈️", "🏖️", "🐾", "👶", "💇", "🏋️", "🔧",
    "🧾", "💼", "💰", "💵", "📈", "🏦", "🤝", "🔁", "🧰", "❓"
]);

export const CATEGORY_COLORS = Object.freeze([
    "#E5484D", "#F76B15", "#FFB224", "#46A758", "#12A594", "#0091FF",
    "#3E63DD", "#8E4EC6", "#D6409F", "#978365", "#889096", "#30A46C"
]);

/* ==============================
   #Базовые категории по умолчанию
   ============================== */
// [id, тип, название, значок, цвет, id родителя или null]
const DEFAULTS = [
    ["expense-food", "expense", "Продукты", "🛒", "#46A758", null],
    ["expense-cafe", "expense", "Кафе и рестораны", "🍽️", "#F76B15", null],
    ["expense-transport", "expense", "Транспорт", "🚌", "#0091FF", null],
    ["expense-transport-taxi", "expense", "Такси", "🚕", "#0091FF", "expense-transport"],
    ["expense-transport-public", "expense", "Общественный транспорт", "🚌", "#0091FF", "expense-transport"],
    ["expense-transport-fuel", "expense", "Топливо", "⛽", "#0091FF", "expense-transport"],
    ["expense-home", "expense", "Жильё", "🏠", "#978365", null],
    ["expense-home-rent", "expense", "Аренда или ипотека", "🏠", "#978365", "expense-home"],
    ["expense-home-utilities", "expense", "Коммунальные услуги", "💡", "#FFB224", "expense-home"],
    ["expense-connection", "expense", "Связь и подписки", "📱", "#3E63DD", null],
    ["expense-health", "expense", "Здоровье", "💊", "#E5484D", null],
    ["expense-clothes", "expense", "Одежда и обувь", "👕", "#D6409F", null],
    ["expense-fun", "expense", "Развлечения", "🎬", "#8E4EC6", null],
    ["expense-education", "expense", "Образование", "🎓", "#12A594", null],
    ["expense-gifts", "expense", "Подарки", "🎁", "#D6409F", null],
    ["expense-travel", "expense", "Путешествия", "✈️", "#0091FF", null],
    ["expense-other", "expense", "Прочее", "❓", "#889096", null],
    ["income-salary", "income", "Зарплата", "💼", "#30A46C", null],
    ["income-side", "income", "Подработка", "🧰", "#12A594", null],
    ["income-interest", "income", "Проценты и дивиденды", "📈", "#3E63DD", null],
    ["income-gifts", "income", "Подарки", "🎁", "#D6409F", null],
    ["income-refund", "income", "Возврат средств", "🔁", "#889096", null],
    ["income-other", "income", "Прочее", "❓", "#889096", null],
    ["debt-credit-payment", "debt", "Платёж по кредиту", "🏦", "#E5484D", null],
    ["debt-lent", "debt", "Дал в долг", "🤝", "#F76B15", null],
    ["debt-borrowed", "debt", "Взял в долг", "🤝", "#8E4EC6", null],
    ["debt-return", "debt", "Возврат долга", "💵", "#30A46C", null]
];

/** Свежая копия базовых категорий из кода (нужна, пока ADMIN ничего не менял). */
export function createDefaultBaseCategories() {
    return DEFAULTS.map(([id, type, name, icon, color, parentId]) => ({
        id: `base-${id}`,
        type,
        name,
        icon,
        color,
        parentId: parentId ? `base-${parentId}` : null,
        archived: false
    }));
}

/* ==============================
   #Сборка списка
   ============================== */
export function normalizeName(name) {
    return String(name ?? "").replace(/\s+/g, " ").trim();
}

export function getTypeTitle(typeId) {
    return CATEGORY_TYPES.find((type) => type.id === typeId)?.title ?? typeId;
}

/**
 * Единый список: базовые, затем свои. Каждая запись:
 * { id, source: "base" | "user", type, name, icon, color, parentId, archived, hidden }.
 * hidden — базовая категория скрыта самим пользователем.
 */
export function mergeCategories({ base = [], user = [], hiddenIds = [] }) {
    const hidden = new Set(hiddenIds);
    const toItem = (source) => (raw) => ({
        id: raw.id,
        source,
        type: raw.type,
        name: normalizeName(raw.name),
        icon: raw.icon,
        color: raw.color,
        parentId: raw.parentId || null,
        archived: Boolean(raw.archived),
        hidden: source === "base" && hidden.has(raw.id)
    });
    const ownSorted = [...user].sort((a, b) => a.name.localeCompare(b.name, "ru"));
    return [...base.map(toItem("base")), ...ownSorted.map(toItem("user"))];
}

/**
 * Категория «действующая» (её можно выбирать в операциях): не в архиве, не скрыта
 * и родитель тоже действующий. byId — Map id → запись.
 */
export function isActive(item, byId) {
    if (item.archived || item.hidden) return false;
    if (!item.parentId) return true;
    const parent = byId.get(item.parentId);
    return parent ? isActive(parent, byId) : true;
}

/**
 * Дерево одного вида: [{ item, children: [item, …] }].
 * includeInactive = false оставляет только действующие.
 * Подкатегория без найденного родителя считается основной (на случай рассинхрона данных).
 */
export function buildTree(list, type, { includeInactive = false } = {}) {
    const byId = new Map(list.map((item) => [item.id, item]));
    const ofType = list.filter((item) => item.type === type && (includeInactive || isActive(item, byId)));
    const ids = new Set(ofType.map((item) => item.id));
    const parents = ofType.filter((item) => !item.parentId || !ids.has(item.parentId));
    return parents.map((item) => ({
        item,
        children: ofType.filter((child) => child.parentId === item.id)
    }));
}

/* ==============================
   #Проверка
   ============================== */
/**
 * Проверяет черновик категории перед сохранением. Возвращает { поле: текст ошибки }.
 * draft: { name, type, parentId, icon, color, source }.
 * list — все категории; editingId — id редактируемой (чтобы не сравнивать её с собой).
 */
export function validateDraft(draft, list, { editingId = null } = {}) {
    const errors = {};
    const name = normalizeName(draft.name);

    if (name.length < 1 || name.length > NAME_MAX) {
        errors.name = `Введите название от 1 до ${NAME_MAX} символов.`;
    } else {
        const duplicate = list.some((item) =>
            item.id !== editingId &&
            item.type === draft.type &&
            (item.parentId || null) === (draft.parentId || null) &&
            item.name.toLocaleLowerCase("ru") === name.toLocaleLowerCase("ru"));
        if (duplicate) errors.name = "Такая категория уже есть (возможно, в архиве).";
    }

    if (!CATEGORY_TYPES.some((type) => type.id === draft.type)) errors.type = "Неизвестный вид категории.";
    if (!CATEGORY_ICONS.includes(draft.icon)) errors.icon = "Выберите значок.";
    if (!CATEGORY_COLORS.includes(draft.color)) errors.color = "Выберите цвет.";

    if (draft.parentId) {
        const parent = list.find((item) => item.id === draft.parentId);
        const hasChildren = editingId && list.some((item) => item.parentId === editingId);
        if (!parent) errors.parentId = "Родительская категория не найдена.";
        else if (parent.parentId) errors.parentId = "Вложенность — только два уровня.";
        else if (parent.type !== draft.type) errors.parentId = "Родитель должен быть того же вида.";
        else if (parent.id === editingId) errors.parentId = "Категория не может быть своим родителем.";
        else if (draft.source === "base" && parent.source !== "base") errors.parentId = "У базовой категории родитель тоже должен быть базовым.";
        else if (hasChildren) errors.parentId = "У этой категории есть подкатегории — сделайте её основной.";
    }
    return errors;
}
