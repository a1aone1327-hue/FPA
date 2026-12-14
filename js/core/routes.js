/* ==============================
   #Описание
   ============================== */
/*
 * Список разделов и страниц приложения и правила адресов (#/budget, #/page/faq).
 * Модули разделов подгружаются только при открытии (динамический import) —
 * приложение стартует быстрее.
 *
 * Экспортирует: SECTIONS, PAGES, DEFAULT_SECTION, MOBILE_PRIMARY,
 * getNavSections, parseHash, buildHash, findEntry.
 */

/* ==============================
   #Разделы
   ============================== */
// id совпадает с tabId из документации и (кроме одного случая) с именем папки в js/sections/.
// Исключение: раздел «analytics» лежит в папке analysis/. Блокировщики рекламы режут адреса со
// словом analytics (например, /analytics.js), и раздел перестаёт открываться. Адрес #/analytics
// на сервер не отправляется, поэтому он безопасен.
// nav: false — раздел открывается, но в боковое меню и меню «Ещё» не входит
// (уведомления открываются кнопкой-колокольчиком возле профиля).
export const SECTIONS = [
    { id: "dashboard", title: "Главная", load: () => import("../sections/dashboard/dashboard.js") },
    { id: "transactions", title: "Операции", load: () => import("../sections/transactions/transactions.js") },
    { id: "goals", title: "Цели", load: () => import("../sections/goals/goals.js") },
    { id: "autopays", title: "Автоплатежи", load: () => import("../sections/autopays/autopays.js") },
    { id: "analytics", title: "Аналитика", load: () => import("../sections/analysis/analysis.js") },
    { id: "budget", title: "Бюджет", load: () => import("../sections/budget/budget.js") },
    { id: "debts", title: "Кредиты и долги", load: () => import("../sections/debts/debts.js") },
    { id: "categories", title: "Категории", load: () => import("../sections/categories/categories.js") },
    { id: "notifications", title: "Уведомления", nav: false, load: () => import("../sections/notifications/notifications.js") }
];

/** Разделы, которые показываются в боковом меню и в меню «Ещё». */
export function getNavSections() {
    return SECTIONS.filter((section) => section.nav !== false);
}

// Старые адреса, которые остались у людей в закладках. Календарь стал видом показа в «Операциях».
const LEGACY_SECTIONS = { calendar: "transactions" };

/* ==============================
   #Страницы профиля
   ============================== */
// Открываются из меню профиля, а не из основной навигации.
export const PAGES = [
    { id: "profile", title: "Профиль", load: () => import("../pages/profile/profile.js") },
    { id: "faq", title: "Частые вопросы", load: () => import("../pages/faq/faq.js") },
    { id: "techsupport", title: "Тех. поддержка", load: () => import("../pages/techsupport/techsupport.js") }
];

/* ==============================
   #Константы
   ============================== */
export const DEFAULT_SECTION = "dashboard";

// Разделы, которые на телефоне стоят в нижней панели. Остальные — в меню «Ещё».
export const MOBILE_PRIMARY = ["dashboard", "transactions", "budget", "analytics"];

/* ==============================
   #Адреса
   ============================== */
/** Разбирает адрес вида "#/budget" или "#/page/faq". Непонятный адрес ведёт на главную. */
export function parseHash(hash) {
    const parts = String(hash || "").replace(/^#\/?/, "").split("/").filter(Boolean);

    if (parts.length === 2 && parts[0] === "page" && PAGES.some((page) => page.id === parts[1])) {
        return { kind: "page", id: parts[1] };
    }
    const sectionId = LEGACY_SECTIONS[parts[0]] ?? parts[0];
    if (parts.length === 1 && SECTIONS.some((section) => section.id === sectionId)) {
        return { kind: "section", id: sectionId };
    }
    return { kind: "section", id: DEFAULT_SECTION };
}

export function buildHash(kind, id) {
    return kind === "page" ? `#/page/${id}` : `#/${id}`;
}

/** Запись раздела или страницы по маршруту. */
export function findEntry(route) {
    const list = route.kind === "page" ? PAGES : SECTIONS;
    return list.find((entry) => entry.id === route.id);
}
