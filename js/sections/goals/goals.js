/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Цели»: накопления на отпуск, машину, подушку безопасности и т.д.
 * Цель — сумма и (по желанию) срок. С аккаунта на цель кладут деньги и снимают обратно;
 * по сроку и темпу взносов раздел считает, сколько откладывать в месяц и когда накопите.
 * Вкладки: в работе, достигнутые, архив. Окно цели: прогресс, план, накопления по месяцам, история.
 *
 * Экспортирует: init(container, context), destroy().
 * Зависит от: services/goals.*, services/accounts.service.js, core/ui.js, core/store.js, utils/*,
 * goals.view.js, goals.modals.js, goals.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { takePendingAction } from "../../core/pending-action.js";
import { getState } from "../../core/store.js";
import { confirmDialog, showToast } from "../../core/ui.js";
import { getAccountState, subscribeAccounts } from "../../services/accounts.service.js";
import {
    createGoal, deleteGoalOperation, getGoalsState, moveMoney, setGoalArchived,
    subscribeGoalOperations, subscribeGoals, updateGoal
} from "../../services/goals.service.js";
import { filterGoals, sortGoals, summarizeGoals } from "../../services/goals.model.js";
import { formatMoney } from "../../utils/money.js";
import { todayString } from "../../utils/dates.js";
import { DEFAULT_VIEW, TABS, getWriteErrorMessage } from "./goals.logic.js";
import { openGoalDetail, openGoalForm, openMoveForm } from "./goals.modals.js";
import { renderBody, renderShell, renderToolbar } from "./goals.view.js";

/* ==============================
   #Состояние
   ============================== */
let root = null;
let toolbarEl = null;
let bodyEl = null;
let unsubscribers = [];
let openForm = null;
let detail = null;
let lastToolbarHtml = "";
let lastBodyHtml = "";

// Вкладка, сортировку и поиск помним, пока открыта страница.
const view = { ...DEFAULT_VIEW };

/* ==============================
   #Вспомогательные
   ============================== */
const getCurrency = () => getState().profile?.settings?.currency || "RUB";

function explain(error) {
    console.error("[goals]", error);
    return Object.assign(new Error(error?.message), { userMessage: getWriteErrorMessage(error) });
}

function countTabs(list) {
    return {
        active: filterGoals(list, { tab: "active" }).length,
        achieved: filterGoals(list, { tab: "achieved" }).length,
        archived: filterGoals(list, { tab: "archived" }).length
    };
}

/* ==============================
   #Отрисовка
   ============================== */
function buildModel() {
    const goals = getGoalsState();
    const ready = goals.status === "ready";
    const today = todayString();
    return {
        status: goals.status === "error" ? "error" : ready ? "ready" : "loading",
        error: goals.error,
        view,
        today,
        currency: getCurrency(),
        total: goals.list.length,
        counts: countTabs(goals.list),
        list: ready ? sortGoals(filterGoals(goals.list, { tab: view.tab, query: view.query }), view.sort) : [],
        summary: summarizeGoals(goals.list, today)
    };
}

/** Состояние вкладок и сортировки обновляем на месте, чтобы не терять фокус в поиске. */
function paintToolbar() {
    toolbarEl.querySelectorAll('[data-action="set-tab"]').forEach((button) => {
        const selected = button.dataset.tab === view.tab;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
    });
    const sort = toolbarEl.querySelector('[data-filter="sort"]');
    if (sort) sort.value = view.sort;
    const search = toolbarEl.querySelector('[data-filter="query"]');
    if (search && search.value !== view.query) search.value = view.query;
}

function renderToolbarNow() {
    if (!root) return;
    // Панель зависит только от чисел на вкладках: сравниваем разметку без учёта вкладки, сортировки и поиска.
    const html = renderToolbar({ ...buildModel(), view: DEFAULT_VIEW });
    if (html === lastToolbarHtml) return;
    lastToolbarHtml = html;
    toolbarEl.innerHTML = html;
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
   #Действия: цели
   ============================== */
function openCreate() {
    openForm = openGoalForm({
        goals: getGoalsState().list,
        today: todayString(),
        currency: getCurrency(),
        onSubmit: async (draft) => {
            try {
                await createGoal(draft, getCurrency());
                showToast("Цель создана.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    });
}

function openEdit(goal) {
    openForm = openGoalForm({
        item: goal,
        goals: getGoalsState().list,
        today: todayString(),
        currency: goal.currency,
        onSubmit: async (draft) => {
            try {
                await updateGoal(goal.id, draft);
                showToast("Изменения сохранены.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    });
}

async function toggleArchive(goal) {
    if (!goal.archived) {
        const message = goal.savedMinor > 0
            ? `Цель «${goal.name}» уйдёт в архив. На ней накоплено ${formatMoney(goal.savedMinor, goal.currency)}: эти деньги останутся на цели и не вернутся на аккаунт сами. Чтобы вернуть, сначала снимите их.`
            : `Цель «${goal.name}» уйдёт в архив. Из архива можно вернуть.`;
        const confirmed = await confirmDialog({ title: "Отправить цель в архив?", message, confirmText: "В архив" });
        if (!confirmed) return;
    }
    await setGoalArchived(goal.id, !goal.archived);
    showToast(goal.archived ? "Цель возвращена." : "Цель в архиве.", { type: "success" });
}

/* ==============================
   #Действия: деньги
   ============================== */
function openMove(kind, goal) {
    openForm = openMoveForm({
        kind,
        goal,
        accounts: getAccountState().list,
        accountsById: getAccountState().byId,
        today: todayString(),
        onSubmit: async (move) => {
            try {
                await moveMoney(goal.id, move);
                showToast(kind === "in" ? "Цель пополнена." : "Деньги сняты с цели.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    });
}

async function removeOperation(operationId) {
    const confirmed = await confirmDialog({
        title: "Удалить операцию?",
        message: "Деньги вернутся: взнос — на аккаунт, снятие — обратно на цель. Отменить это нельзя.",
        confirmText: "Удалить"
    });
    if (!confirmed) return;
    await deleteGoalOperation(operationId);
    showToast("Операция удалена.", { type: "success" });
}

/* ==============================
   #Окно цели
   ============================== */
function openDetail(goalId) {
    const guard = (promise) => promise.catch((error) => showToast(explain(error).userMessage, { type: "error" }));
    detail = openGoalDetail({
        getGoal: () => getGoalsState().byId.get(goalId),
        getAccountsById: () => getAccountState().byId,
        subscribeGoals,
        subscribeAccounts,
        subscribeOperations: (onChange, onError) => subscribeGoalOperations(goalId, onChange, onError),
        today: todayString,
        handlers: {
            deposit: (goal) => openMove("in", goal),
            withdraw: (goal) => openMove("out", goal),
            edit: (goal) => openEdit(goal),
            toggleArchive: (goal) => guard(toggleArchive(goal)),
            deleteOperation: (id) => guard(removeOperation(id))
        }
    });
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

    switch (target.dataset.action) {
        case "add-goal": openCreate(); break;
        case "set-tab": setView({ tab: target.dataset.tab }); break;
        case "open-goal": openDetail(target.dataset.id); break;
        case "fund-goal": {
            const goal = getGoalsState().byId.get(target.dataset.id);
            if (goal) openMove("in", goal);
            break;
        }
    }
}

function handleInput(event) {
    if (event.target.matches('[data-filter="query"]')) setView({ query: event.target.value });
}

function handleChange(event) {
    if (event.target.matches('[data-filter="sort"]')) setView({ sort: event.target.value });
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
    lastToolbarHtml = "";
    lastBodyHtml = "";

    root.innerHTML = renderShell();
    toolbarEl = root.querySelector('[data-slot="toolbar"]');
    bodyEl = root.querySelector('[data-slot="body"]');

    root.addEventListener("click", handleClick);
    root.addEventListener("input", handleInput);
    root.addEventListener("change", handleChange);
    root.addEventListener("keydown", handleKeydown);

    unsubscribers = [
        subscribeGoals(() => { renderToolbarNow(); renderBodyNow(); }),
        subscribeAccounts(() => renderBodyNow())
    ];
    renderToolbarNow();
    renderBodyNow();

    // Пришли с «Главной» по кнопке «Пополнить цель»: сразу открываем форму взноса.
    const pending = takePendingAction("goal-move");
    const goal = pending ? getGoalsState().byId.get(pending.payload?.goalId) : null;
    if (goal) openMove("in", goal);
}

export function destroy() {
    if (!root) return;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    unsubscribers = [];
    openForm?.close();
    openForm = null;
    detail?.close();
    detail = null;
    root.removeEventListener("click", handleClick);
    root.removeEventListener("input", handleInput);
    root.removeEventListener("change", handleChange);
    root.removeEventListener("keydown", handleKeydown);
    root.innerHTML = "";
    root = null;
    toolbarEl = null;
    bodyEl = null;
}
