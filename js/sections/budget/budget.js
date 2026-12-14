/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Бюджет»: лимиты расходов по категориям на месяц, общий лимит и резерв, ожидаемый доход,
 * перенос остатка, предупреждение при приближении к лимиту (порог настраивается), прогноз
 * на конец месяца и копирование бюджета с прошлого месяца.
 * Показывает, сколько потрачено (по операциям месяца) и что осталось.
 *
 * Экспортирует: init(container, context), destroy().
 * Зависит от: services/budgets.*, services/categories.service.js, services/transactions.service.js,
 * core/ui.js, core/store.js, utils/*, budget.view.js, budget.modals.js, budget.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { getState } from "../../core/store.js";
import { confirmDialog, showToast } from "../../core/ui.js";
import {
    addLimit, copyBudget, getBudget, removeLimit, resetBudget, saveSettings, subscribeBudget, updateLimit
} from "../../services/budgets.service.js";
import { createEmptyBudget, isBudgetEmpty, projectMonthEnd } from "../../services/budgets.model.js";
import { getActiveCategories, getCategoryState, subscribeCategories } from "../../services/categories.service.js";
import { subscribeTransactions } from "../../services/transactions.service.js";
import { formatMonthTitle, monthRange, shiftMonth, todayString } from "../../utils/dates.js";
import { buildResult, getWriteErrorMessage, periodKey, previousPeriodKey } from "./budget.logic.js";
import { openLimitForm, openSettingsForm } from "./budget.modals.js";
import { renderBudget } from "./budget.view.js";

/* ==============================
   #Состояние
   ============================== */
let root = null;
let stops = [];                 // отписки от бюджета и операций текущего месяца
let stopsPrevious = [];         // отписки от данных прошлого месяца (нужны только при переносе остатка)
let previousKey = null;
let unsubscribeCategories = null;
let openForm = null;
let lastHtml = "";

// Выбранный месяц помним, пока открыта страница.
const session = { period: null };

const data = {};
function resetData() {
    Object.assign(data, {
        budget: createEmptyBudget("—"),
        budgetReady: false,
        txList: [],
        txReady: false,
        error: null,
        previous: { budget: null, txList: null, budgetReady: false, txReady: false }
    });
}

/* ==============================
   #Вспомогательные
   ============================== */
const getCurrency = () => getState().profile?.settings?.currency || "RUB";
const getUid = () => getState().user.uid;

function currentMonth() {
    const [year, month] = todayString().split("-").map(Number);
    return { year, month };
}

function explain(error) {
    console.error("[budget]", error);
    return Object.assign(new Error(error?.message), { userMessage: getWriteErrorMessage(error) });
}

function fail(error) {
    console.error("[budget]", error);
    data.error = error;
    render();
}

/* ==============================
   #Отрисовка
   ============================== */
function buildModel() {
    const categoriesById = getCategoryState().byId;
    const needPrevious = data.budget.rollover;
    const previousReady = !needPrevious || (data.previous.budgetReady && data.previous.txReady);
    const ready = data.budgetReady && data.txReady && previousReady;

    const result = buildResult({
        budget: data.budget,
        txList: data.txList,
        categoriesById,
        previous: needPrevious && previousReady ? { budget: data.previous.budget, txList: data.previous.txList } : null
    });

    return {
        status: data.error ? "error" : ready ? "ready" : "loading",
        error: data.error,
        period: session.period,
        budget: data.budget,
        result,
        projected: projectMonthEnd(result.expenseTotal, todayString(), session.period.year, session.period.month),
        currency: getCurrency()
    };
}

function render() {
    if (!root) return;
    const html = renderBudget(buildModel());
    if (html === lastHtml) return;   // разметка не изменилась — DOM не трогаем (иначе пропадают клики и закрываются меню)
    lastHtml = html;
    const scrollY = window.scrollY;
    root.innerHTML = html;
    window.scrollTo(0, scrollY);
}

/* ==============================
   #Загрузка данных
   ============================== */
function stopAll() {
    stops.forEach((stop) => stop());
    stops = [];
    stopsPrevious.forEach((stop) => stop());
    stopsPrevious = [];
    previousKey = null;
}

/** Данные прошлого месяца нужны, только пока в бюджете включён перенос остатка. */
function syncPrevious() {
    const key = data.budget.rollover ? previousPeriodKey(session.period) : null;
    if (key === previousKey) return;
    stopsPrevious.forEach((stop) => stop());
    stopsPrevious = [];
    previousKey = key;
    data.previous = { budget: null, txList: null, budgetReady: false, txReady: false };
    if (!key) return;

    const range = shiftMonth(session.period, -1);
    stopsPrevious = [
        subscribeBudget(getUid(), key, (budget) => {
            data.previous.budget = budget;
            data.previous.budgetReady = true;
            render();
        }, fail),
        subscribeTransactions(getUid(), monthRange(range.year, range.month), (list) => {
            data.previous.txList = list;
            data.previous.txReady = true;
            render();
        }, fail)
    ];
}

function loadPeriod() {
    stopAll();
    resetData();
    data.budget = createEmptyBudget(periodKey(session.period));
    render();

    const uid = getUid();
    const key = periodKey(session.period);
    stops = [
        subscribeBudget(uid, key, (budget) => {
            data.budget = budget;
            data.budgetReady = true;
            data.error = null;
            syncPrevious();
            render();
        }, fail),
        subscribeTransactions(uid, monthRange(session.period.year, session.period.month), (list) => {
            data.txList = list;
            data.txReady = true;
            render();
        }, fail)
    ];
}

function changePeriod(period) {
    session.period = period;
    loadPeriod();
}

/* ==============================
   #Действия
   ============================== */
function openLimit({ categoryId = "", editing = null } = {}) {
    const model = buildModel();
    const key = periodKey(session.period);
    openForm = openLimitForm({
        item: editing,
        categoryId,
        tree: getActiveCategories("expense"),
        limits: data.budget.limits,
        categoriesById: getCategoryState().byId,
        incomeBasis: model.result.incomeBasis,
        currency: getCurrency(),
        onSubmit: async (draft) => {
            try {
                if (editing) await updateLimit(getUid(), key, editing.categoryId, draft);
                else await addLimit(getUid(), key, draft);
                showToast(editing ? "Лимит изменён." : "Лимит добавлен.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    });
}

function openSettings() {
    const key = periodKey(session.period);
    openForm = openSettingsForm({
        budget: data.budget,
        monthTitle: formatMonthTitle(session.period.year, session.period.month).toLowerCase(),
        currency: getCurrency(),
        canReset: !isBudgetEmpty(data.budget),
        onSubmit: async (settings) => {
            try {
                await saveSettings(getUid(), key, settings);
                showToast("Настройки сохранены.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        },
        onReset: async () => {
            const confirmed = await confirmDialog({
                title: "Сбросить бюджет месяца?",
                message: "Все лимиты и настройки этого месяца будут удалены. Операции не изменятся.",
                confirmText: "Сбросить"
            });
            if (!confirmed) return false;
            await resetBudget(getUid(), key);
            showToast("Бюджет сброшен.", { type: "success" });
            return true;
        }
    });
}

async function removeLimitAction(categoryId) {
    const name = getCategoryState().byId.get(categoryId)?.name ?? "категории";
    const confirmed = await confirmDialog({
        title: "Убрать лимит?",
        message: `Лимит на «${name}» будет убран. Расходы останутся, но станут «без лимита».`,
        confirmText: "Убрать"
    });
    if (!confirmed) return;
    await removeLimit(getUid(), periodKey(session.period), categoryId);
    showToast("Лимит убран.", { type: "success" });
}

async function copyPrevious() {
    const from = previousPeriodKey(session.period);
    const source = await getBudget(getUid(), from);
    if (isBudgetEmpty(source)) {
        showToast("В прошлом месяце бюджета нет, копировать нечего.", { type: "error" });
        return;
    }
    if (!isBudgetEmpty(data.budget)) {
        const confirmed = await confirmDialog({
            title: "Заменить бюджет?",
            message: "Лимиты и настройки этого месяца будут заменены бюджетом прошлого месяца.",
            confirmText: "Заменить"
        });
        if (!confirmed) return;
    }
    await copyBudget(getUid(), from, periodKey(session.period));
    showToast("Бюджет скопирован с прошлого месяца.", { type: "success" });
}

/* ==============================
   #Обработчики
   ============================== */
function handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target || !root.contains(target) || target.disabled) return;

    const run = (promise) => promise.catch((error) => showToast(explain(error).userMessage, { type: "error" }));
    switch (target.dataset.action) {
        case "period-prev": changePeriod(shiftMonth(session.period, -1)); break;
        case "period-next": changePeriod(shiftMonth(session.period, 1)); break;
        case "period-today": changePeriod(currentMonth()); break;
        case "add-limit": openLimit(); break;
        case "add-limit-for": openLimit({ categoryId: target.dataset.id }); break;
        case "edit-limit": {
            const limit = data.budget.limits.find((entry) => entry.categoryId === target.dataset.id);
            if (limit) openLimit({ editing: limit });
            break;
        }
        case "remove-limit": run(removeLimitAction(target.dataset.id)); break;
        case "settings": openSettings(); break;
        case "copy-previous": run(copyPrevious()); break;
    }
}

/* ==============================
   #Экспорт
   ============================== */
export function init(container) {
    destroy();
    root = container;
    session.period ??= currentMonth();
    lastHtml = "";
    root.addEventListener("click", handleClick);
    unsubscribeCategories = subscribeCategories(render);
    loadPeriod();
}

export function destroy() {
    if (!root) return;
    stopAll();
    unsubscribeCategories?.();
    unsubscribeCategories = null;
    openForm?.close();
    openForm = null;
    root.removeEventListener("click", handleClick);
    root.innerHTML = "";
    root = null;
}
