/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Автоплатежи»: регулярные доходы и расходы (аренда, подписки, зарплата).
 * Правило задаёт сумму, аккаунт, категорию и периодичность; операции по нему создаются сами
 * (это делает services/autopays.service.js при открытии приложения). Здесь — список правил,
 * пауза и возобновление, архив, создание и правка, лента ближайших списаний и итоги месяца.
 * Вкладки: действуют, на паузе, архив (в архиве же — завершённые).
 *
 * Экспортирует: init(container, context), destroy().
 * Зависит от: services/autopays.*, services/accounts.service.js, services/categories.service.js,
 * core/ui.js, core/store.js, utils/*, autopays.view.js, autopays.modals.js, autopays.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { getState } from "../../core/store.js";
import { confirmDialog, showToast } from "../../core/ui.js";
import { getAccountState, subscribeAccounts } from "../../services/accounts.service.js";
import { getActiveCategories, getCategoryState, subscribeCategories } from "../../services/categories.service.js";
import {
    createAutopay, getAutopaysState, runDueAutopays, setAutopayArchived, setAutopayStatus,
    subscribeAutopays, updateAutopay
} from "../../services/autopays.service.js";
import { filterAutopays, sortAutopays, summarizeMonth, toStoredAutopay, upcomingPayments } from "../../services/autopays.model.js";
import { todayString } from "../../utils/dates.js";
import { DEFAULT_VIEW, TABS, getWriteErrorMessage } from "./autopays.logic.js";
import { openAutopayForm } from "./autopays.modals.js";
import { renderAlert, renderBody, renderShell, renderToolbar } from "./autopays.view.js";

/* ==============================
   #Состояние
   ============================== */
let root = null;
let alertEl = null;
let toolbarEl = null;
let bodyEl = null;
let unsubscribers = [];
let openForm = null;
let lastAlertHtml = "";
let lastToolbarHtml = "";
let lastBodyHtml = "";

// Вкладку и поиск помним, пока открыта страница.
const view = { ...DEFAULT_VIEW };

/* ==============================
   #Вспомогательные
   ============================== */
const getCurrency = () => getState().profile?.settings?.currency || "RUB";

function explain(error) {
    console.error("[autopays]", error);
    return Object.assign(new Error(error?.message), { userMessage: getWriteErrorMessage(error) });
}

/** Для действий с карточки: показываем причину в уведомлении, а не теряем её в консоли. */
const guard = (promise) => promise.catch((error) => showToast(explain(error).userMessage, { type: "error" }));

function countTabs(list, context) {
    const count = (tab) => filterAutopays(list, { tab }, context).length;
    return { active: count("active"), paused: count("paused"), archive: count("archive") };
}

/* ==============================
   #Отрисовка
   ============================== */
function buildModel() {
    const autopays = getAutopaysState();
    const ready = autopays.status === "ready";
    const today = todayString();
    const [year, month] = today.split("-").map(Number);
    const accountsById = getAccountState().byId;
    const categoriesById = getCategoryState().byId;
    const context = { accountsById, categoriesById };
    const currency = getCurrency();
    const upcoming = ready ? upcomingPayments(autopays.list, today) : [];

    return {
        status: autopays.status === "error" ? "error" : ready ? "ready" : "loading",
        error: autopays.error,
        runError: autopays.run.error,
        view,
        today,
        currency,
        accountsById,
        categoriesById,
        total: autopays.list.length,
        counts: countTabs(autopays.list, context),
        list: ready ? sortAutopays(filterAutopays(autopays.list, view, context)) : [],
        upcoming,
        nextPayment: upcoming[0] ?? null,
        month: summarizeMonth(autopays.list, { year, month }, currency)
    };
}

/** Состояние вкладок и поиска обновляем на месте, чтобы не терять фокус в поле поиска. */
function paintToolbar() {
    toolbarEl.querySelectorAll('[data-action="set-tab"]').forEach((button) => {
        const selected = button.dataset.tab === view.tab;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
    });
    const search = toolbarEl.querySelector('[data-filter="query"]');
    if (search && search.value !== view.query) search.value = view.query;
}

function renderToolbarNow() {
    if (!root) return;
    // Панель зависит только от чисел на вкладках: сравниваем разметку без учёта выбранной вкладки и поиска.
    const html = renderToolbar({ ...buildModel(), view: DEFAULT_VIEW });
    if (html === lastToolbarHtml) return;
    lastToolbarHtml = html;
    toolbarEl.innerHTML = html;
    paintToolbar();
}

function renderAlertNow() {
    if (!root) return;
    const html = renderAlert(buildModel());
    if (html === lastAlertHtml) return;
    lastAlertHtml = html;
    alertEl.innerHTML = html;
}

function renderBodyNow() {
    if (!root) return;
    const html = renderBody(buildModel());
    if (html === lastBodyHtml) return;
    lastBodyHtml = html;
    const scrollY = window.scrollY;
    bodyEl.innerHTML = html;
    window.scrollTo(0, scrollY);
}

function renderAll() {
    renderAlertNow();
    renderToolbarNow();
    renderBodyNow();
}

/* ==============================
   #Действия
   ============================== */
function formContext() {
    return {
        accounts: getAccountState().list,
        categoriesById: getCategoryState().byId,
        getCategoryTree: getActiveCategories,
        today: todayString()
    };
}

function openCreate() {
    openForm = openAutopayForm({
        ...formContext(),
        onSubmit: async (draft) => {
            try {
                const account = getAccountState().byId.get(draft.accountId);
                await createAutopay(toStoredAutopay(draft), account.currency);
                showToast("Автоплатёж создан.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    });
}

function openEdit(rule) {
    openForm = openAutopayForm({
        ...formContext(),
        item: rule,
        onSubmit: async (draft) => {
            try {
                await updateAutopay(rule.id, toStoredAutopay(draft));
                showToast("Изменения сохранены.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    });
}

async function pause(rule) {
    await setAutopayStatus(rule.id, "paused");
    showToast("Автоплатёж на паузе: операции не создаются.", { type: "success" });
}

async function resume(rule) {
    await setAutopayStatus(rule.id, "active");
    showToast("Автоплатёж возобновлён. Платежи за время паузы не создаются.", { type: "success" });
}

async function archive(rule) {
    const confirmed = await confirmDialog({
        title: "Отправить автоплатёж в архив?",
        message: `«${rule.name}»: новые операции создаваться не будут. Уже созданные останутся. Из архива можно вернуть.`,
        confirmText: "В архив"
    });
    if (!confirmed) return;
    await setAutopayArchived(rule.id, true);
    showToast("Автоплатёж в архиве.", { type: "success" });
}

async function restore(rule) {
    await setAutopayArchived(rule.id, false);
    showToast("Автоплатёж возвращён. Платежи за время в архиве не создаются.", { type: "success" });
}

/* ==============================
   #Обработчики
   ============================== */
function setView(patch) {
    Object.assign(view, patch);
    paintToolbar();
    renderBodyNow();
}

function handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target || !root.contains(target) || target.disabled) return;
    const rule = target.dataset.id ? getAutopaysState().byId.get(target.dataset.id) : null;

    switch (target.dataset.action) {
        case "add-autopay": openCreate(); break;
        case "set-tab": setView({ tab: target.dataset.tab }); break;
        case "edit-autopay": if (rule) openEdit(rule); break;
        case "pause": if (rule) guard(pause(rule)); break;
        case "resume": if (rule) guard(resume(rule)); break;
        case "archive": if (rule) guard(archive(rule)); break;
        case "restore": if (rule) guard(restore(rule)); break;
        case "retry-run": guard(runDueAutopays({ force: true })); break;
    }
}

function handleInput(event) {
    if (event.target.matches('[data-filter="query"]')) setView({ query: event.target.value });
}

// Стрелки влево и вправо переключают вкладки, как принято для tablist.
function handleKeydown(event) {
    if (!event.target.matches('[role="tab"]') || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const ids = TABS.map((tab) => tab.id);
    const shift = event.key === "ArrowRight" ? 1 : -1;
    setView({ tab: ids[(ids.indexOf(view.tab) + shift + ids.length) % ids.length] });
    toolbarEl.querySelector('[role="tab"][aria-selected="true"]')?.focus();
}

/* ==============================
   #Экспорт
   ============================== */
export function init(container) {
    destroy();
    root = container;
    lastAlertHtml = "";
    lastToolbarHtml = "";
    lastBodyHtml = "";

    root.innerHTML = renderShell();
    alertEl = root.querySelector('[data-slot="alert"]');
    toolbarEl = root.querySelector('[data-slot="toolbar"]');
    bodyEl = root.querySelector('[data-slot="body"]');

    root.addEventListener("click", handleClick);
    root.addEventListener("input", handleInput);
    root.addEventListener("keydown", handleKeydown);

    unsubscribers = [
        subscribeAutopays(renderAll),
        subscribeAccounts(() => { renderAlertNow(); renderBodyNow(); }),
        subscribeCategories(() => renderBodyNow())
    ];
    renderAll();

    // Открыли раздел — заодно повторяем то, что не удалось раньше (например, аккаунт вернули из архива).
    runDueAutopays({ force: true }).catch((error) => console.error("[autopays]", error));
}

export function destroy() {
    if (!root) return;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    unsubscribers = [];
    openForm?.close();
    openForm = null;
    root.removeEventListener("click", handleClick);
    root.removeEventListener("input", handleInput);
    root.removeEventListener("keydown", handleKeydown);
    root.innerHTML = "";
    root = null;
    alertEl = null;
    toolbarEl = null;
    bodyEl = null;
}
