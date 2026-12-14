/* ==============================
   #Описание
   ============================== */
/*
 * Переключение разделов и страниц по адресу (#/budget, #/page/faq).
 * Контракт модуля раздела или страницы: экспортирует init(container, context)
 * и destroy(). Роутер сам вызывает destroy() у предыдущего.
 * context: { route, goBack }.
 *
 * Экспортирует: startRouter({ container, onChange }), stopRouter().
 * Зависит от: core/routes.js, utils/html.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { escapeHtml } from "../utils/html.js";
import { DEFAULT_SECTION, buildHash, findEntry, parseHash } from "./routes.js";

/* ==============================
   #Состояние
   ============================== */
let container = null;
let onChange = null;
let currentModule = null;
let lastSectionId = DEFAULT_SECTION;   // куда возвращает «Назад» со страницы профиля
let navigationToken = 0;               // защита от гонки: учитываем только последний переход

/* ==============================
   #Вспомогательные
   ============================== */
function goBack() {
    location.hash = buildHash("section", lastSectionId);
}

function showLoadError(entry, error, retry) {
    container.innerHTML = `
        <div class="view">
            <div class="empty-state" role="alert">
                <p class="empty-state__title">Не удалось открыть «${escapeHtml(entry.title)}»</p>
                <p class="empty-state__text">Проверьте интернет и повторите. Остальные разделы работают. Если ошибка повторяется, отключите на этом сайте блокировщик рекламы или расширения, которые режут запросы.</p>
                <button type="button" class="btn btn--primary" data-router="retry">Повторить</button>
                <p class="empty-state__details">${escapeHtml(error?.message || String(error))}</p>
            </div>
        </div>`;
    container.querySelector('[data-router="retry"]').addEventListener("click", retry);
}

/* ==============================
   #Основные функции
   ============================== */
async function handleRoute() {
    const route = parseHash(location.hash);
    const canonicalHash = buildHash(route.kind, route.id);
    // Пустой или непонятный адрес приводим к настоящему, не добавляя запись в историю.
    if (location.hash !== canonicalHash) history.replaceState(null, "", canonicalHash);

    const entry = findEntry(route);
    const token = ++navigationToken;

    let module;
    try {
        module = await entry.load();
    } catch (error) {
        if (token !== navigationToken) return;
        console.error("[router] Не удалось загрузить модуль", route, error);
        if (currentModule) currentModule.destroy();
        currentModule = null;
        if (route.kind === "section") lastSectionId = route.id;
        showLoadError(entry, error, handleRoute);
        // Меню и заголовок вкладки должны показывать, куда человек перешёл, даже если раздел не загрузился.
        onChange?.(route, entry);
        return;
    }
    if (token !== navigationToken) return;

    if (currentModule) currentModule.destroy();
    currentModule = module;
    if (route.kind === "section") lastSectionId = route.id;

    module.init(container, { route, goBack });
    window.scrollTo(0, 0);
    onChange?.(route, entry);
}

/* ==============================
   #Экспорт
   ============================== */
export function startRouter({ container: element, onChange: callback }) {
    stopRouter();
    container = element;
    onChange = callback;
    window.addEventListener("hashchange", handleRoute);
    handleRoute();
}

export function stopRouter() {
    window.removeEventListener("hashchange", handleRoute);
    navigationToken += 1;
    if (currentModule) currentModule.destroy();
    currentModule = null;
    container = null;
    onChange = null;
}
