/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Аналитика»: где закономерности и отклонения. Ничего не хранит, только вычисляет по операциям и бюджету.
 * Период: день, неделя, месяц, год, всё время или свой диапазон, с листанием. Вкладка «Обзор»: итоги со сравнением
 * с прошлым периодом и годом назад, структура расходов и доходов по категориям, отклонения от плана (для месяца).
 * Вкладка «Графики»: динамика, расходы по дням недели, самые крупные расходы.
 * Вкладка «Прогноз»: остаток денег вперёд на 3, 6 или 12 месяцев по точным платежам (автоплатежи, кредиты) и среднему
 * темпу обычных трат, предупреждение о кассовом разрыве, сценарий «сократить категорию на X %» (services/forecast.model.js).
 * Папка называется analysis, а не analytics: блокировщики рекламы режут такие адреса (id раздела — analytics).
 *
 * Операции читаются одним запросом, который охватывает период и периоды сравнения; при смене периода запрос
 * перезапускается. Для отклонений читаются бюджеты месяца и предыдущего месяца (перенос остатка).
 *
 * Экспортирует: init(container, context), destroy().
 * Зависит от: services/*, core/store.js, utils/*, analysis.view.js, analysis.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { getState } from "../../core/store.js";
import { subscribeBudget } from "../../services/budgets.service.js";
import { getAccountState, subscribeAccounts } from "../../services/accounts.service.js";
import { getTotalBalance } from "../../services/accounts.model.js";
import { getAutopaysState, subscribeAutopays } from "../../services/autopays.service.js";
import { getCategoryState, subscribeCategories } from "../../services/categories.service.js";
import { getCreditsState, subscribeCredits } from "../../services/credits.service.js";
import { categoryAverages, compareScenario, historyRange, runForecast, validateScenario } from "../../services/forecast.model.js";
import { subscribeTransactions } from "../../services/transactions.service.js";
import { budgetPeriodKey as periodKey, computeBudgetWithCarry as buildBudgetResult, isBudgetEmpty } from "../../services/budgets.model.js";
import { parseMoneyToMinor } from "../../utils/money.js";
import { addDays, shiftMonth, todayString } from "../../utils/dates.js";
import {
    buildDeviations, buildDynamics, buildStructure, canShiftForward, comparisonPeriods, dataRange, effectivePeriod,
    periodLabel, periodTotals, resolvePeriod, shiftAnchor, singleMonthOf, statsRange, topExpenses, weekdayTotals
} from "./analysis.logic.js";
import { renderBody, renderControls, renderShell } from "./analysis.view.js";

/* ==============================
   #Состояние
   ============================== */
let root = null;
let controlsEl = null;
let bodyEl = null;
let unsubscribers = [];
let dataStops = [];
let lastBodyHtml = "";
let lastControlsHtml = "";

// Выбор периода и вкладки помним, пока открыта страница.
const today0 = todayString();
const session = { kind: "month", anchor: today0, custom: { from: addDays(today0, -29), to: today0 }, customError: "", tab: "overview", structureType: "expense",
    forecast: { months: 12, threshold: "", categoryId: "", percent: "20" } };

const data = { txList: [], txReady: false, budget: null, previousBudget: null, budgetsReady: true, error: null };

/* ==============================
   #Вспомогательные
   ============================== */
const getCurrency = () => getState().profile?.settings?.currency || "RUB";

/* ==============================
   #Данные
   ============================== */
function stopData() {
    dataStops.forEach((stop) => stop());
    dataStops = [];
}

/** Запрашивает операции за период и сравнения (и бюджеты, если период — один календарный месяц). */
function loadData() {
    stopData();
    const uid = getState().user?.uid;
    if (!uid) return;

    const today = todayString();
    // Прогнозу нужна только история прошлых трёх месяцев, выбранный период ему не нужен.
    if (session.tab === "forecast") {
        Object.assign(data, { txList: [], txReady: false, budget: null, previousBudget: null, budgetsReady: true, error: null });
        dataStops.push(subscribeTransactions(uid, historyRange(today), (list) => { data.txList = list; data.txReady = true; renderNow(); },
            (error) => { console.error("[analysis]", error); data.error = error; renderNow(); }));
        return;
    }
    const period = resolvePeriod(session, today);
    const month = singleMonthOf(period);
    let range = dataRange(period, comparisonPeriods(period));
    // Отклонения переносят остаток прошлого месяца, поэтому нужен целый прошлый месяц.
    if (month) {
        const previousStart = `${periodKey(shiftMonth(month, -1))}-01`;
        if (previousStart < range.from) range = { ...range, from: previousStart };
    }

    Object.assign(data, { txList: [], txReady: false, budget: null, previousBudget: null, budgetsReady: !month, error: null });
    const fail = (error) => { console.error("[analysis]", error); data.error = error; renderNow(); };
    dataStops.push(subscribeTransactions(uid, range, (list) => { data.txList = list; data.txReady = true; renderNow(); }, fail));
    if (month) {
        let current = false;
        let previous = false;
        const settle = () => { data.budgetsReady = current && previous; renderNow(); };
        dataStops.push(subscribeBudget(uid, periodKey(month), (budget) => { data.budget = budget; current = true; settle(); }, fail));
        dataStops.push(subscribeBudget(uid, periodKey(shiftMonth(month, -1)), (budget) => { data.previousBudget = budget; previous = true; settle(); }, fail));
    }
}

/* ==============================
   #Модель
   ============================== */
function buildModel() {
    const today = todayString();
    const currency = getCurrency();
    const base = { session: { ...session, custom: { ...session.custom }, forecast: { ...session.forecast } }, today, currency };
    const categories = getCategoryState();
    const settled = (service) => service.status === "ready" || service.status === "error";
    const forecastReady = session.tab !== "forecast" || [getAccountState(), getAutopaysState(), getCreditsState()].every(settled);
    const ready = data.txReady && data.budgetsReady && settled(categories) && forecastReady;
    const resolved = resolvePeriod(session, today);
    base.label = periodLabel(resolved);
    base.canForward = canShiftForward(resolved, today);
    if (data.error) return { ...base, status: "error", error: data.error };
    if (!ready) return { ...base, status: "loading" };
    if (session.tab === "forecast") return buildForecastModel(base, categories.byId);

    const period = effectivePeriod(resolved, data.txList);
    base.label = periodLabel(period);
    const comparisons = comparisonPeriods(period);
    const categoriesById = categories.byId;
    const list = data.txList;
    const previousPeriod = comparisons.previous;
    const month = singleMonthOf(period);

    let deviations = null;
    if (month && data.budget && !isBudgetEmpty(data.budget)) {
        const monthTx = list.filter((tx) => tx.date >= period.from && tx.date <= period.to);
        const previousPrefix = periodKey(shiftMonth(month, -1));
        const previous = { budget: data.previousBudget, txList: list.filter((tx) => tx.date.startsWith(previousPrefix)) };
        deviations = buildDeviations(buildBudgetResult({ budget: data.budget, txList: monthTx, categoriesById, previous }));
    }

    return {
        ...base,
        status: "ready",
        totals: periodTotals(list, period.from, period.to),
        previousTotals: previousPeriod ? periodTotals(list, previousPeriod.from, previousPeriod.to) : null,
        yearAgoTotals: comparisons.yearAgo ? periodTotals(list, comparisons.yearAgo.from, comparisons.yearAgo.to) : null,
        hasPrevious: Boolean(previousPeriod),
        structure: buildStructure(list, period, session.structureType, categoriesById, previousPeriod ? { list, ...previousPeriod } : null),
        monthOfPeriod: month,
        deviations,
        dynamics: buildDynamics(list, period.from, period.to),
        weekdays: weekdayTotals(list, statsRange(period, today).from, statsRange(period, today).to),
        top: topExpenses(list, period, categoriesById)
    };
}

/**
 * Модель вкладки «Прогноз»: базовый прогноз, сценарий (если выбран и введён верно) и сравнение.
 * Ошибки полей (порог, категория, процент) не мешают показать прогноз: он строится без неверной части.
 */
function buildForecastModel(base, categoriesById) {
    const form = session.forecast;
    const errors = {};
    let thresholdMinor = 0;
    if (form.threshold.trim()) {
        const parsed = parseMoneyToMinor(form.threshold);
        if (parsed.ok) thresholdMinor = parsed.value;
        else errors.threshold = parsed.error;
    }

    const categories = categoryAverages(data.txList, base.today, categoriesById);
    const params = {
        today: base.today, months: form.months, startBalance: getTotalBalance(getAccountState().list, base.currency),
        autopays: getAutopaysState().list, credits: getCreditsState().list, txList: data.txList, threshold: thresholdMinor
    };
    const baseRun = runForecast(params);

    let scenario = null;
    let scenarioInfo = null;
    if (form.categoryId) {
        const percent = Number(form.percent);
        const checked = validateScenario({ categoryId: form.categoryId, percent }, categories);
        Object.assign(errors, checked.errors);
        if (!Object.keys(checked.errors).length) {
            scenario = runForecast({ ...params, reductionMinor: checked.reductionMinor });
            scenarioInfo = { name: categories.find((item) => item.id === form.categoryId).name, percent, reductionMinor: checked.reductionMinor };
        }
    }
    return {
        ...base, status: "ready", categories, forecastErrors: errors,
        forecast: { months: form.months, startBalance: params.startBalance, thresholdMinor, base: baseRun, scenario, scenarioInfo, compare: scenario ? compareScenario(baseRun, scenario) : null }
    };
}

/* ==============================
   #Отрисовка
   ============================== */
function renderNow() {
    if (!root) return;
    const model = buildModel();

    const controls = renderControls(model);
    if (controls !== lastControlsHtml) {
        lastControlsHtml = controls;
        controlsEl.innerHTML = controls;
    }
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
/** Выбор периода изменился: пересобираем запрос. */
function reload() {
    loadData();
    renderNow();
}

function handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target || !root.contains(target) || target.disabled) return;

    switch (target.dataset.action) {
        case "set-kind":
            if (target.dataset.kind === session.kind) return;
            session.kind = target.dataset.kind;
            session.customError = "";
            if (session.kind !== "custom") session.anchor = session.anchor > todayString() ? todayString() : session.anchor;
            reload();
            break;
        case "period-prev":
        case "period-next": {
            const delta = target.dataset.action === "period-prev" ? -1 : 1;
            session.anchor = shiftAnchor(session.kind, session.anchor, delta);
            reload();
            break;
        }
        case "set-tab": {
            const crossesForecast = (session.tab === "forecast") !== (target.dataset.tab === "forecast");
            session.tab = target.dataset.tab;
            if (crossesForecast) reload();   // у прогноза свои данные (история прошлых месяцев)
            else renderNow();
            break;
        }
        case "set-horizon":
            session.forecast.months = Number(target.dataset.months);
            renderNow();
            break;
        case "set-structure":
            session.structureType = target.dataset.type;
            renderNow();
            break;
    }
}

/** Поля своего периода: применяем, когда обе даты верны и «с» не позже «по». */
function handleChange(event) {
    const input = event.target;
    if (input.closest(".an-forecast-form")) {
        const field = { threshold: "threshold", scenarioCategory: "categoryId", scenarioPercent: "percent" }[input.name];
        if (field) { session.forecast[field] = input.value; renderNow(); }
        return;
    }
    if (!input.matches('.an-custom input[type="date"]')) return;
    const next = { ...session.custom, [input.name]: input.value };
    if (!next.from || !next.to) { session.customError = "Укажите обе даты."; renderNow(); return; }
    if (next.from > next.to) { session.customError = "Дата «С» не может быть позже даты «По»."; renderNow(); return; }
    session.customError = "";
    session.custom = next;
    reload();
}

// Стрелки влево и вправо переключают вкладки в группах, как принято для tablist.
function handleKeydown(event) {
    const group = event.target.closest('[role="tablist"]');
    if (!group || !event.target.matches('[role="tab"]') || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const tabs = [...group.querySelectorAll('[role="tab"]')];
    const next = tabs[(tabs.indexOf(event.target) + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    next.click();
    root.querySelector(`[role="tablist"][aria-label="${group.getAttribute("aria-label")}"] [role="tab"][aria-selected="true"]`)?.focus();
}

/* ==============================
   #Экспорт
   ============================== */
export function init(container) {
    destroy();
    root = container;
    lastBodyHtml = "";
    lastControlsHtml = "";

    root.innerHTML = renderShell();
    controlsEl = root.querySelector('[data-slot="controls"]');
    bodyEl = root.querySelector('[data-slot="body"]');

    root.addEventListener("click", handleClick);
    root.addEventListener("change", handleChange);
    root.addEventListener("keydown", handleKeydown);

    unsubscribers = [subscribeCategories(renderNow), subscribeAccounts(renderNow), subscribeAutopays(renderNow), subscribeCredits(renderNow)];
    renderNow();
    loadData();
}

export function destroy() {
    if (!root) return;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    unsubscribers = [];
    stopData();
    root.removeEventListener("click", handleClick);
    root.removeEventListener("change", handleChange);
    root.removeEventListener("keydown", handleKeydown);
    root.innerHTML = "";
    root = null;
    controlsEl = null;
    bodyEl = null;
}
