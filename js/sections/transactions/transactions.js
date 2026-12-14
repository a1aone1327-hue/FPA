/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Операции»: доходы, расходы и переводы между аккаунтами.
 * Показывает операции выбранного месяца в трёх видах: список, календарь, по категориям.
 * Фильтры: вид, аккаунт, категория, поиск. Добавление, правка и удаление — в окне операции.
 * Каждая запись меняет остатки аккаунтов (это делает services/transactions.service.js).
 *
 * Экспортирует: init(container, context), destroy().
 * Зависит от: services/*, components/accounts-manager.js, core/ui.js, core/store.js,
 * utils/*, transactions.view.js, transactions.modals.js, transactions.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { openAccountsManager } from "../../components/accounts-manager.js";
import { getState } from "../../core/store.js";
import { confirmDialog, showToast } from "../../core/ui.js";
import { getAccountState, subscribeAccounts } from "../../services/accounts.service.js";
import { getActiveCategories, getCategoryState, subscribeCategories } from "../../services/categories.service.js";
import { takePendingAction } from "../../core/pending-action.js";
import { getCreditsState } from "../../services/credits.service.js";
import { getDebtsState, subscribeDebts } from "../../services/debts.service.js";
import { getGoalsState, subscribeGoals } from "../../services/goals.service.js";
import { applyFilters, getTxTypeTitle, isDebtType, isGoalType, toStoredTransaction } from "../../services/transactions.model.js";
import { createTransaction, deleteTransaction, subscribeTransactions, updateTransaction } from "../../services/transactions.service.js";
import { formatDayHeading, formatMonthTitle, monthRange, shiftMonth, todayString } from "../../utils/dates.js";
import {
    DEFAULT_FILTERS, VIEWS, getDefaultDate, getWriteErrorMessage,
    hasActiveFilters, loadViewPreference, saveViewPreference
} from "./transactions.logic.js";
import { openCreditOperationInfo, openDebtOperationInfo, openGoalOperationInfo, openTransactionForm } from "./transactions.modals.js";
import { renderBody, renderShell, renderToolbar } from "./transactions.view.js";

/* ==============================
   #Состояние
   ============================== */
let root = null;
let toolbarEl = null;
let bodyEl = null;
let unsubscribers = [];
let stopTransactions = null;
let openForm = null;
let lastToolbarHtml = "";
let lastBodyHtml = "";

// Выбранный месяц, вид и фильтры помним, пока открыта страница: так при возврате в раздел всё на месте.
const session = { period: null, view: null, filters: { ...DEFAULT_FILTERS }, selectedDay: null };
const data = { list: [], status: "loading", error: null };

/* ==============================
   #Вспомогательные
   ============================== */
const getCurrency = () => getState().profile?.settings?.currency || "RUB";
const getWeekStart = () => getState().profile?.settings?.weekStart ?? 1;

function currentMonth() {
    const [year, month] = todayString().split("-").map(Number);
    return { year, month };
}

function explain(error) {
    console.error("[transactions]", error);
    return Object.assign(new Error(error?.message), { userMessage: getWriteErrorMessage(error) });
}

/** Выбранный день календаря: сегодня (если он в показанном месяце) или первое число. */
function defaultSelectedDay() {
    return getDefaultDate(session.period, todayString());
}

/* ==============================
   #Отрисовка
   ============================== */
function buildModel() {
    const accounts = getAccountState();
    const categories = getCategoryState();
    const goals = getGoalsState();
    const filtered = applyFilters(data.list, session.filters, { categoriesById: categories.byId, accountsById: accounts.byId, goalsById: goals.byId, debtsById: getDebtsState().byId });

    return {
        period: session.period,
        view: session.view,
        filters: session.filters,
        filtersActive: hasActiveFilters(session.filters),
        selectedDay: session.selectedDay,
        today: todayString(),
        weekStart: getWeekStart(),
        currency: getCurrency(),
        txStatus: data.status,
        txError: data.error,
        accountsStatus: accounts.status,
        accountsError: accounts.error,
        accounts: accounts.list,
        accountsById: accounts.byId,
        allCategories: categories.list,
        categoriesById: categories.byId,
        goalsById: goals.byId,
        debtsById: getDebtsState().byId,
        list: filtered,
        formatHeading: (date) => formatDayHeading(date)
    };
}

/** Фокус и положение курсора переживают перерисовку панели (например, при смене остатка в фоне). */
function keepFocus(render) {
    const active = document.activeElement;
    const selector = active && toolbarEl.contains(active) && active.dataset.filter
        ? `[data-filter="${active.dataset.filter}"]`
        : null;
    const caret = selector ? [active.selectionStart, active.selectionEnd] : null;
    render();
    if (!selector) return;
    const element = toolbarEl.querySelector(selector);
    if (!element) return;
    element.focus();
    if (caret && caret[0] != null) element.setSelectionRange(caret[0], caret[1]);
}

/** Обновляет состояние кнопок панели, не пересоздавая её (так не теряется фокус в поиске). */
function paintToolbar() {
    const { period, view, filters } = session;
    toolbarEl.querySelector("[data-period-title]").textContent = formatMonthTitle(period.year, period.month);
    toolbarEl.querySelectorAll('[data-action="set-view"]').forEach((button) => {
        const selected = button.dataset.view === view;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
    });
    toolbarEl.querySelectorAll('[data-action="set-type"]').forEach((button) => {
        button.setAttribute("aria-pressed", String(button.dataset.type === filters.type));
    });
    toolbarEl.querySelectorAll('[data-action="filter-account"]').forEach((button) => {
        button.setAttribute("aria-pressed", String(button.dataset.id === filters.accountId));
    });
    const category = toolbarEl.querySelector('[data-filter="category"]');
    if (category) category.value = filters.categoryId;
    // Поле поиска не пересоздаётся при вводе, поэтому после «Сбросить фильтры» текст в нём очищаем сами.
    const search = toolbarEl.querySelector('[data-filter="query"]');
    if (search && search.value !== filters.query) search.value = filters.query;
    toolbarEl.querySelector('[data-action="clear-filters"]').hidden = !hasActiveFilters(filters);
}

function renderToolbarNow() {
    if (!root) return;
    const html = renderToolbar(buildModel());
    if (html === lastToolbarHtml) return;
    lastToolbarHtml = html;
    keepFocus(() => { toolbarEl.innerHTML = html; });
    paintToolbar();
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

/* ==============================
   #Загрузка операций
   ============================== */
function loadPeriod() {
    stopTransactions?.();
    data.list = [];
    data.status = "loading";
    data.error = null;
    renderBodyNow();

    const uid = getState().user?.uid;
    if (!uid) return;
    stopTransactions = subscribeTransactions(uid, monthRange(session.period.year, session.period.month), (list) => {
        data.list = list;
        data.status = "ready";
        data.error = null;
        renderBodyNow();
    }, (error) => {
        console.error("[transactions]", error);
        data.status = "error";
        data.error = error;
        renderBodyNow();
    });
}

function changePeriod(period) {
    session.period = period;
    session.selectedDay = defaultSelectedDay();
    paintToolbar();
    loadPeriod();
}

/* ==============================
   #Окно операции
   ============================== */
function formOptions(extra = {}) {
    return {
        accounts: getAccountState().list,
        getCategoryTree: (type) => getActiveCategories(type),
        categoriesById: getCategoryState().byId,
        currency: getCurrency(),
        ...extra
    };
}

function buildStored(draft) {
    const accountId = draft.type === "transfer" ? draft.fromAccountId : draft.accountId;
    const account = getAccountState().byId.get(accountId);
    return toStoredTransaction(draft, account?.currency ?? getCurrency());
}

function openCreate({ date = null, type = "expense" } = {}) {
    const accounts = getAccountState().list.filter((account) => !account.archived);
    if (!accounts.length) {
        openAccountsManager({ startWithForm: true });
        return;
    }
    const uid = getState().user.uid;
    const day = date ?? getDefaultDate(session.period, todayString(), session.view === "calendar" ? session.selectedDay : null);

    openForm = openTransactionForm(formOptions({
        defaults: { type, date: day, accountId: session.filters.accountId || accounts[0].id },
        onSubmit: async (draft) => {
            try {
                await createTransaction(uid, buildStored(draft));
                const month = draft.date.slice(0, 7);
                const shown = `${session.period.year}-${String(session.period.month).padStart(2, "0")}`;
                showToast(month === shown ? "Операция добавлена." : "Операция добавлена в другой месяц: перейдите к нему стрелками.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    }));
}

function openEdit(item) {
    const uid = getState().user.uid;
    openForm = openTransactionForm(formOptions({
        item,
        onSubmit: async (draft) => {
            try {
                await updateTransaction(uid, item.id, buildStored(draft));
                showToast("Изменения сохранены.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        },
        onDelete: async () => {
            const confirmed = await confirmDialog({
                title: "Удалить операцию?",
                message: "Операция исчезнет, а сумма вернётся на аккаунт. Отменить это нельзя.",
                confirmText: "Удалить"
            });
            if (!confirmed) return false;
            try {
                await deleteTransaction(uid, item.id);
                showToast("Операция удалена.", { type: "success" });
                return true;
            } catch (error) {
                throw explain(error);
            }
        }
    }));
}

/* ==============================
   #Обработчики
   ============================== */
function setFilters(patch) {
    session.filters = { ...session.filters, ...patch };
    paintToolbar();
    renderBodyNow();
}

function setView(viewId) {
    if (!VIEWS.some((view) => view.id === viewId)) return;
    session.view = viewId;
    if (viewId === "calendar" && !session.selectedDay) session.selectedDay = defaultSelectedDay();
    saveViewPreference(viewId);
    paintToolbar();
    renderBodyNow();
}

function handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target || !root.contains(target) || target.disabled) return;
    const { action } = target.dataset;

    switch (action) {
        case "period-prev": changePeriod(shiftMonth(session.period, -1)); break;
        case "period-next": changePeriod(shiftMonth(session.period, 1)); break;
        case "period-today": changePeriod(currentMonth()); break;
        case "set-view": setView(target.dataset.view); break;
        case "set-type": setFilters({ type: target.dataset.type }); break;
        case "filter-account":
            setFilters({ accountId: session.filters.accountId === target.dataset.id ? "" : target.dataset.id });
            break;
        case "filter-category":
            // Из «По категориям» переходим к списку операций выбранной категории.
            session.filters = { ...session.filters, categoryId: target.dataset.id };
            setView("list");
            break;
        case "clear-filters": setFilters({ ...DEFAULT_FILTERS }); break;
        case "calendar-day":
            session.selectedDay = target.dataset.date;
            renderBodyNow();
            break;
        case "add": openCreate(); break;
        case "add-on-day": openCreate({ date: target.dataset.date }); break;
        case "edit-tx": {
            const item = data.list.find((tx) => tx.id === target.dataset.id);
            if (!item) break;
            if (isGoalType(item.type)) {
                openForm = openGoalOperationInfo({
                    goalName: getGoalsState().byId.get(item.goalId)?.name ?? "удалена",
                    kindTitle: getTxTypeTitle(item.type),
                    onOpenGoals: () => { location.hash = "#/goals"; }
                });
            } else if (isDebtType(item.type)) {
                openForm = openDebtOperationInfo({
                    person: `«${getDebtsState().byId.get(item.debtId)?.person ?? "долг удалён"}»`,
                    onOpenDebts: () => { location.hash = "#/debts"; }
                });
            } else if (item.creditId) {
                openForm = openCreditOperationInfo({
                    creditName: getCreditsState().byId.get(item.creditId)?.name ?? "удалён",
                    onOpenCredits: () => { location.hash = "#/debts"; }
                });
            } else openEdit(item);
            break;
        }
        case "manage-accounts": openAccountsManager(); break;
        case "manage-accounts-new": openAccountsManager({ startWithForm: true }); break;
    }
}

function handleChange(event) {
    if (event.target.matches('[data-filter="category"]')) setFilters({ categoryId: event.target.value });
}

function handleInput(event) {
    if (event.target.matches('[data-filter="query"]')) setFilters({ query: event.target.value });
}

// Стрелки влево и вправо переключают вид показа, как принято для tablist.
function handleKeydown(event) {
    if (!event.target.matches('[role="tab"]') || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const ids = VIEWS.map((view) => view.id);
    const shift = event.key === "ArrowRight" ? 1 : -1;
    setView(ids[(ids.indexOf(session.view) + shift + ids.length) % ids.length]);
    toolbarEl.querySelector('[role="tab"][aria-selected="true"]')?.focus();
}

/* ==============================
   #Экспорт
   ============================== */
export function init(container) {
    destroy();
    root = container;
    session.period ??= currentMonth();
    session.view ??= loadViewPreference();
    session.selectedDay ??= defaultSelectedDay();
    lastToolbarHtml = "";
    lastBodyHtml = "";

    root.innerHTML = renderShell();
    toolbarEl = root.querySelector('[data-slot="toolbar"]');
    bodyEl = root.querySelector('[data-slot="body"]');

    root.addEventListener("click", handleClick);
    root.addEventListener("change", handleChange);
    root.addEventListener("input", handleInput);
    root.addEventListener("keydown", handleKeydown);

    // Названия аккаунтов и категорий, остатки — всё это меняется и в фоне, поэтому следим за ними.
    unsubscribers = [
        subscribeAccounts(() => { renderToolbarNow(); renderBodyNow(); }),
        subscribeCategories(() => { renderToolbarNow(); renderBodyNow(); }),
        subscribeGoals(() => renderBodyNow()),
        subscribeDebts(() => renderBodyNow())
    ];

    renderToolbarNow();
    loadPeriod();

    // Пришли с «Главной» по кнопке «Добавить операцию»: сразу открываем форму.
    if (takePendingAction("add-transaction")) openCreate();
}

export function destroy() {
    if (!root) return;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    unsubscribers = [];
    stopTransactions?.();
    stopTransactions = null;
    openForm?.close();
    openForm = null;
    root.removeEventListener("click", handleClick);
    root.removeEventListener("change", handleChange);
    root.removeEventListener("input", handleInput);
    root.removeEventListener("keydown", handleKeydown);
    root.innerHTML = "";
    root = null;
    toolbarEl = null;
    bodyEl = null;
}
