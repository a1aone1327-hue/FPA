/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Главная»: сводка финансов на одном экране. Своих данных не хранит, только читает:
 * баланс и доходы/расходы месяца, остаток бюджета, ближайший платёж, главная цель, график «Доходы и расходы»
 * с переключением периода, план и факт месяца, ближайшие списания, превышения бюджета, серия дней без нарушений.
 * Быстрые действия «Добавить операцию» и «Пополнить цель» открывают форму в нужном разделе (core/pending-action.js).
 *
 * Операции читаются одним запросом сразу за двенадцать месяцев (хватает для графика «Год», для прошлого месяца
 * при переносе остатка бюджета и для текущего месяца). При смене месяца (приложение долго было открыто)
 * подписки перезапускаются.
 *
 * Экспортирует: init(container, context), destroy().
 * Зависит от: services/*, core/store.js, core/pending-action.js, utils/*, dashboard.view.js, dashboard.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { setPendingAction } from "../../core/pending-action.js";
import { getState } from "../../core/store.js";
import { getAccountState, subscribeAccounts } from "../../services/accounts.service.js";
import { getAutopaysState, subscribeAutopays } from "../../services/autopays.service.js";
import { subscribeBudget } from "../../services/budgets.service.js";
import { isBudgetEmpty } from "../../services/budgets.model.js";
import { getCategoryState, subscribeCategories } from "../../services/categories.service.js";
import { getCreditsState, subscribeCredits } from "../../services/credits.service.js";
import { getGoalsState, subscribeGoals } from "../../services/goals.service.js";
import { subscribeTransactions } from "../../services/transactions.service.js";
import { summarize } from "../../services/transactions.model.js";
import { summarizeGoals } from "../../services/goals.model.js";
import { shiftMonth, todayString } from "../../utils/dates.js";
import {
    budgetOverruns, budgetStreak, buildBudgetResult, buildSeries, getInsightForNewUser, getTxRange, nextExpense, periodKey,
    pickMainGoal, planFact, totalBalance, upcomingItems
} from "./dashboard.logic.js";
import { renderActions, renderBody, renderShell, renderSubtitle } from "./dashboard.view.js";

/* ==============================
   #Состояние
   ============================== */
let root = null;
let actionsEl = null;
let bodyEl = null;
let subtitleEl = null;
let unsubscribers = [];
let dataStops = [];
let lastBodyHtml = "";
let lastActionsHtml = "";
let monthAtLoad = "";

// Период графика помним, пока открыта страница.
const session = { period: "month" };

const data = { txList: [], txReady: false, budget: null, budgetReady: false, previousBudget: null, previousBudgetReady: false, error: null };

/* ==============================
   #Вспомогательные
   ============================== */
const getCurrency = () => getState().profile?.settings?.currency || "RUB";

/** Служба «готова», когда загрузилась или упала: ошибка соседнего раздела не должна прятать всю «Главную». */
const settled = (service) => service.status === "ready" || service.status === "error";

/* ==============================
   #Данные
   ============================== */
function stopData() {
    dataStops.forEach((stop) => stop());
    dataStops = [];
}

/** Подписки на операции за двенадцать месяцев и бюджеты (этот и прошлый месяц). */
function loadData() {
    stopData();
    const uid = getState().user?.uid;
    if (!uid) return;

    const today = todayString();
    const current = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
    monthAtLoad = periodKey(current);
    Object.assign(data, { txList: [], txReady: false, budget: null, budgetReady: false, previousBudget: null, previousBudgetReady: false, error: null });

    const fail = (error) => {
        console.error("[dashboard]", error);
        data.error = error;
        renderNow();
    };
    dataStops = [
        subscribeTransactions(uid, getTxRange(today), (list) => { data.txList = list; data.txReady = true; renderNow(); }, fail),
        subscribeBudget(uid, monthAtLoad, (budget) => { data.budget = budget; data.budgetReady = true; renderNow(); }, fail),
        subscribeBudget(uid, periodKey(shiftMonth(current, -1)), (budget) => { data.previousBudget = budget; data.previousBudgetReady = true; renderNow(); }, fail)
    ];
}

/* ==============================
   #Модель
   ============================== */
function buildModel() {
    const today = todayString();
    const currency = getCurrency();
    const accounts = getAccountState();
    const categories = getCategoryState();
    const goals = getGoalsState();
    const autopays = getAutopaysState();
    const credits = getCreditsState();

    const ready = data.txReady && data.budgetReady && data.previousBudgetReady && [accounts, categories, goals, autopays, credits].every(settled);
    const base = { status: data.error ? "error" : ready ? "ready" : "loading", error: data.error, today, currency };
    if (base.status !== "ready") return base;

    const monthPrefix = today.slice(0, 7);
    const previousPrefix = periodKey(shiftMonth({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) }, -1));
    const txList = data.txList;
    const monthTx = txList.filter((tx) => tx.date.startsWith(monthPrefix));
    const previous = { budget: data.previousBudget, txList: txList.filter((tx) => tx.date.startsWith(previousPrefix)) };
    const categoriesById = categories.byId;
    const budget = data.budget;

    const result = buildBudgetResult({ budget, txList: monthTx, categoriesById, previous });
    const plan = planFact({ result, budget, today });
    const params = { autopays: autopays.list, credits: credits.list, today };

    return {
        ...base,
        insight: getInsightForNewUser({ accounts: accounts.list, txList, budget }),
        balance: totalBalance(accounts.list, currency),
        inGoalsMinor: summarizeGoals(goals.list, today).savedTotal,
        month: summarize(monthTx),
        budgetSet: !isBudgetEmpty(budget),
        budgetCard: result.plannedTotal == null ? null : { planned: result.plannedTotal, remaining: result.remainingTotal, status: result.totalStatus },
        nextPayment: nextExpense(params),
        mainGoal: pickMainGoal(goals.list, today),
        chart: { period: session.period, series: buildSeries(txList, today, session.period) },
        planFact: plan,
        upcoming: upcomingItems({ ...params, days: 14, limit: 6 }),
        overruns: budgetOverruns(result),
        streak: budgetStreak({ budget, txList: monthTx, categoriesById, previous, today })
    };
}

/* ==============================
   #Отрисовка
   ============================== */
function renderNow() {
    if (!root) return;
    const model = buildModel();

    const actions = renderActions({ mainGoal: model.status === "ready" ? model.mainGoal : null });
    if (actions !== lastActionsHtml) {
        lastActionsHtml = actions;
        actionsEl.innerHTML = actions;
    }
    subtitleEl.innerHTML = renderSubtitle(model);

    const html = renderBody(model);
    if (html === lastBodyHtml) return;
    lastBodyHtml = html;
    const scrollY = window.scrollY;
    bodyEl.innerHTML = html;
    window.scrollTo(0, scrollY);
}

/* ==============================
   #Обработчики
   ============================== */
function handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target || !root.contains(target) || target.disabled) return;

    switch (target.dataset.action) {
        case "set-period":
            session.period = target.dataset.period;
            renderNow();
            break;
        case "add-transaction":
            setPendingAction("add-transaction");
            location.hash = "#/transactions";
            break;
        case "move-goal": {
            const main = pickMainGoal(getGoalsState().list, todayString());
            if (!main) return;
            setPendingAction("goal-move", { goalId: main.goal.id });
            location.hash = "#/goals";
            break;
        }
    }
}

// Стрелки влево и вправо переключают период графика, как принято для tablist.
function handleKeydown(event) {
    if (!event.target.matches('[data-action="set-period"]') || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const ids = ["month", "half", "year"];
    const shift = event.key === "ArrowRight" ? 1 : -1;
    session.period = ids[(ids.indexOf(session.period) + shift + ids.length) % ids.length];
    renderNow();
    bodyEl.querySelector('[data-action="set-period"][aria-selected="true"]')?.focus();
}

/** Вернулись на вкладку: если за это время сменился месяц, данные нужно загрузить заново. */
function handleVisibility() {
    if (document.visibilityState !== "visible" || !root) return;
    const today = todayString();
    if (periodKey({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) }) !== monthAtLoad) loadData();
    else renderNow();
}

/* ==============================
   #Экспорт
   ============================== */
export function init(container) {
    destroy();
    root = container;
    lastBodyHtml = "";
    lastActionsHtml = "";

    root.innerHTML = renderShell();
    actionsEl = root.querySelector('[data-slot="actions"]');
    bodyEl = root.querySelector('[data-slot="body"]');
    subtitleEl = root.querySelector('[data-slot="subtitle"]');

    root.addEventListener("click", handleClick);
    root.addEventListener("keydown", handleKeydown);
    document.addEventListener("visibilitychange", handleVisibility);

    unsubscribers = [
        subscribeAccounts(renderNow),
        subscribeCategories(renderNow),
        subscribeGoals(renderNow),
        subscribeAutopays(renderNow),
        subscribeCredits(renderNow)
    ];
    renderNow();
    loadData();
}

export function destroy() {
    if (!root) return;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    unsubscribers = [];
    stopData();
    document.removeEventListener("visibilitychange", handleVisibility);
    root.removeEventListener("click", handleClick);
    root.removeEventListener("keydown", handleKeydown);
    root.innerHTML = "";
    root = null;
    actionsEl = null;
    bodyEl = null;
    subtitleEl = null;
}
