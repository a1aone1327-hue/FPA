/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Кредиты и долги». Два вида, переключатель сверху:
 *   «Кредиты» — график платежей, переплата, внесение платежей (каждый создаёт операцию-расход), досрочное погашение
 *   с пересчётом графика, отмена последнего платежа, архив;
 *   «Долги между людьми» — дал в долг и взял в долг, частичное и полное погашение, срок возврата, отмена погашения,
 *   отмена долга целиком, архив. Деньги по долгу можно учитывать на аккаунте (операции debt_in / debt_out).
 * У обоих видов вкладки «Действуют» и «Закрытые и архив».
 *
 * Экспортирует: init(container, context), destroy().
 * Зависит от: services/credits.*, services/debts.*, services/accounts.service.js, services/categories.service.js,
 * core/ui.js, core/store.js, utils/*, debts.view.js, debts.modals.js, debts.detail.js, debts.logic.js,
 * people.view.js, people.modals.js, people.detail.js, people.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { getState } from "../../core/store.js";
import { confirmDialog, showToast } from "../../core/ui.js";
import { getAccountState, subscribeAccounts } from "../../services/accounts.service.js";
import { getActiveCategories, getCategoryState, subscribeCategories } from "../../services/categories.service.js";
import {
    createCredit, getCreditsState, payCredit, repayEarly, setCreditArchived, subscribeCreditPayments, subscribeCredits,
    undoLastPayment, updateCredit
} from "../../services/credits.service.js";
import { filterCredits, nextPaymentDate, summarizeCredits, toStoredCredit } from "../../services/credits.model.js";
import {
    createDebt, deleteDebt, getDebtsState, repayDebt, setDebtArchived, subscribeDebtPayments, subscribeDebts, undoLastRepayment, updateDebt
} from "../../services/debts.service.js";
import { filterDebts, sortDebts, summarizeDebts, toStoredDebt } from "../../services/debts.model.js";
import { formatMoney } from "../../utils/money.js";
import { formatDayLong, todayString } from "../../utils/dates.js";
import { DEFAULT_VIEW, TABS, getWriteErrorMessage } from "./debts.logic.js";
import { openCreditDetail } from "./debts.detail.js";
import { openCreditForm, openEarlyForm, openPayForm } from "./debts.modals.js";
import { renderBody, renderShell, renderToolbar } from "./debts.view.js";
import { openDebtDetail } from "./people.detail.js";
import { openDebtForm, openRepayForm } from "./people.modals.js";
import { getDebtErrorMessage } from "./people.logic.js";
import { renderPeopleBody } from "./people.view.js";

/* ==============================
   #Состояние
   ============================== */
let root = null;
let toolbarEl = null;
let bodyEl = null;
let unsubscribers = [];
let detail = null;
let forms = [];
let lastToolbarHtml = "";
let lastBodyHtml = "";

// Вид и вкладку помним, пока открыта страница.
const view = { ...DEFAULT_VIEW, kind: "credits" };

/* ==============================
   #Вспомогательные
   ============================== */
const getCurrency = () => getState().profile?.settings?.currency || "RUB";

function explain(error) {
    console.error("[debts]", error);
    const message = view.kind === "people" ? getDebtErrorMessage(error) : getWriteErrorMessage(error);
    return Object.assign(new Error(error?.message), { userMessage: message });
}

/** Для действий без формы: причина ошибки — в уведомлении, а не только в консоли. */
const guard = (promise) => promise.catch((error) => showToast(explain(error).userMessage, { type: "error" }));

/** Открытое окно запоминаем, чтобы закрыть его при уходе из раздела. */
function remember(modal) {
    forms.push(modal);
    return modal;
}

/* ==============================
   #Отрисовка
   ============================== */
function buildModel() {
    const credits = getCreditsState();
    const ready = credits.status === "ready";
    const today = todayString();
    const [year, month] = today.split("-").map(Number);
    const currency = getCurrency();
    const debts = getDebtsState();
    const debtsReady = debts.status === "ready";
    const countCredits = (tab) => filterCredits(credits.list, tab).length;
    const countDebts = (tab) => filterDebts(debts.list, { tab }).length;
    return {
        kind: view.kind,
        people: {
            status: debts.status === "error" ? "error" : debtsReady ? "ready" : "loading",
            error: debts.error,
            total: debts.list.length,
            list: debtsReady ? sortDebts(filterDebts(debts.list, { tab: view.tab }), today) : [],
            totals: summarizeDebts(debts.list, today, currency)
        },
        status: credits.status === "error" ? "error" : ready ? "ready" : "loading",
        error: credits.error,
        view,
        today,
        currency,
        accountsById: getAccountState().byId,
        total: credits.list.length,
        counts: view.kind === "credits"
            ? { active: countCredits("active"), closed: countCredits("closed") }
            : { active: countDebts("active"), closed: countDebts("closed") },
        list: ready ? filterCredits(credits.list, view.tab).sort(byNextPayment) : [],
        totals: summarizeCredits(credits.list, { year, month }, currency)
    };
}

/** Порядок: у действующих ближайший платёж выше; закрытые и архивные — новые сверху. */
function byNextPayment(a, b) {
    if (a.status === "active" && b.status === "active") {
        return nextPaymentDate(a).localeCompare(nextPaymentDate(b)) || a.createdAtMs - b.createdAtMs;
    }
    return b.createdAtMs - a.createdAtMs;
}

function paintToolbar() {
    toolbarEl.querySelectorAll('[data-action="set-tab"]').forEach((button) => {
        const selected = button.dataset.tab === view.tab;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
    });
    toolbarEl.querySelectorAll('[data-action="set-kind"]').forEach((button) => {
        const selected = button.dataset.kind === view.kind;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
    });
    const label = root.querySelector("[data-add-label]");
    if (label) label.textContent = view.kind === "credits" ? "Новый кредит" : "Новый долг";
}

function renderToolbarNow() {
    if (!root) return;
    const html = renderToolbar({ ...buildModel(), view: DEFAULT_VIEW, kind: "credits" });
    if (html === lastToolbarHtml) return;
    lastToolbarHtml = html;
    toolbarEl.innerHTML = html;
    paintToolbar();
}

function renderBodyNow() {
    if (!root) return;
    const model = buildModel();
    const html = view.kind === "credits" ? renderBody(model) : renderPeopleBody(model);
    if (html === lastBodyHtml) return;
    lastBodyHtml = html;
    const scrollY = window.scrollY;
    bodyEl.innerHTML = html;
    window.scrollTo(0, scrollY);
}

function renderAll() {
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
    remember(openCreditForm({
        ...formContext(),
        onSubmit: async (draft) => {
            try {
                const account = getAccountState().byId.get(draft.accountId);
                await createCredit(toStoredCredit(draft), account.currency);
                showToast("Кредит добавлен.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    }));
}

function openEdit(credit) {
    remember(openCreditForm({
        ...formContext(),
        item: credit,
        onSubmit: async (draft) => {
            try {
                await updateCredit(credit.id, toStoredCredit(draft, { editing: credit }));
                showToast("Изменения сохранены.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    }));
}

function openPay(credit) {
    remember(openPayForm({
        credit,
        accounts: getAccountState().list,
        today: todayString(),
        onSubmit: async (details) => {
            try {
                const payment = await payCredit(credit.id, details);
                showToast(`Платёж № ${payment.number} внесён: ${formatMoney(payment.amountMinor, credit.currency)}.`, { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    }));
}

function openEarly(credit) {
    remember(openEarlyForm({
        credit,
        accounts: getAccountState().list,
        today: todayString(),
        onSubmit: async ({ amountMinor, mode, ...details }) => {
            try {
                await repayEarly(credit.id, details, amountMinor, mode);
                showToast("Досрочное погашение внесено, график пересчитан.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    }));
}

async function undo(lastPayment, credit) {
    const what = lastPayment
        ? (lastPayment.kind === "early" ? "досрочное погашение" : `платёж № ${lastPayment.number}`)
        : "последний платёж";
    const when = lastPayment ? ` от ${formatDayLong(lastPayment.date)} на ${formatMoney(lastPayment.amountMinor, credit.currency)}` : "";
    const confirmed = await confirmDialog({
        title: "Отменить последний платёж?",
        message: `Будет отменено: ${what}${when}. Операция удалится, остаток аккаунта, остаток долга и график вернутся к прежнему виду.`,
        confirmText: "Отменить платёж"
    });
    if (!confirmed) return;
    await undoLastPayment(credit.id);
    showToast("Платёж отменён.", { type: "success" });
}

async function archive(credit) {
    const confirmed = await confirmDialog({
        title: "Отправить кредит в архив?",
        message: `«${credit.name}» уйдёт из действующих. Платежи и операции сохранятся, из архива можно вернуть.`,
        confirmText: "В архив"
    });
    if (!confirmed) return;
    await setCreditArchived(credit.id, true);
    showToast("Кредит в архиве.", { type: "success" });
}

async function restore(credit) {
    await setCreditArchived(credit.id, false);
    showToast("Кредит возвращён из архива.", { type: "success" });
}

function openDetail(credit) {
    detail?.close();
    detail = openCreditDetail({
        creditId: credit.id,
        ctx: {
            getCredit: (id) => getCreditsState().byId.get(id) ?? null,
            getAccountsById: () => getAccountState().byId,
            subscribeCredits,
            subscribePayments: subscribeCreditPayments
        },
        handlers: {
            onPay: openPay,
            onEarly: openEarly,
            onEdit: openEdit,
            onUndo: (lastPayment, current) => guard(undo(lastPayment, current)),
            onArchive: (current) => guard(archive(current)),
            onRestore: (current) => guard(restore(current))
        }
    });
}

/* ==============================
   #Действия: долги между людьми
   ============================== */
function openCreateDebt() {
    remember(openDebtForm({
        accounts: getAccountState().list,
        today: todayString(),
        onSubmit: async (draft) => {
            try {
                const currency = draft.tracked ? getAccountState().byId.get(draft.accountId).currency : getCurrency();
                await createDebt(toStoredDebt(draft), currency);
                showToast("Долг добавлен.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    }));
}

function openEditDebt(debt) {
    remember(openDebtForm({
        item: debt,
        accounts: getAccountState().list,
        today: todayString(),
        onSubmit: async (draft) => {
            try {
                await updateDebt(debt.id, toStoredDebt(draft, { editing: debt }));
                showToast("Изменения сохранены.", { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    }));
}

function openRepay(debt) {
    remember(openRepayForm({
        debt,
        accounts: getAccountState().list,
        today: todayString(),
        onSubmit: async ({ amountMinor, ...details }) => {
            try {
                const payment = await repayDebt(debt.id, details, amountMinor);
                const left = debt.balanceMinor - payment.amountMinor;
                showToast(left === 0 ? "Долг полностью закрыт." : `Записано: ${formatMoney(payment.amountMinor, debt.currency)}. Осталось: ${formatMoney(left, debt.currency)}.`, { type: "success" });
            } catch (error) {
                throw explain(error);
            }
        }
    }));
}

async function undoRepayment(lastPayment, debt) {
    const when = lastPayment ? ` от ${formatDayLong(lastPayment.date)} на ${formatMoney(lastPayment.amountMinor, debt.currency)}` : "";
    const confirmed = await confirmDialog({
        title: "Отменить последнее погашение?",
        message: `Будет отменено погашение${when}.${debt.tracked ? " Операция удалится, остаток аккаунта вернётся." : ""} Остаток долга станет прежним.`,
        confirmText: "Отменить погашение"
    });
    if (!confirmed) return;
    await undoLastRepayment(debt.id);
    showToast("Погашение отменено.", { type: "success" });
}

async function cancelDebt(debt) {
    const confirmed = await confirmDialog({
        title: "Отменить долг?",
        message: `Долг «${debt.person}» будет удалён.${debt.tracked ? " Операция выдачи удалится, остаток аккаунта вернётся." : ""} Это нельзя вернуть. Если вы просто хотите убрать долг из списка, отправьте его в архив.`,
        confirmText: "Отменить долг"
    });
    if (!confirmed) return;
    await deleteDebt(debt.id);
    detail?.close();
    showToast("Долг отменён.", { type: "success" });
}

async function archiveDebt(debt) {
    const confirmed = await confirmDialog({
        title: "Отправить долг в архив?",
        message: `«${debt.person}» уйдёт из действующих. Записи и операции сохранятся, из архива можно вернуть.`,
        confirmText: "В архив"
    });
    if (!confirmed) return;
    await setDebtArchived(debt.id, true);
    showToast("Долг в архиве.", { type: "success" });
}

async function restoreDebt(debt) {
    await setDebtArchived(debt.id, false);
    showToast("Долг возвращён из архива.", { type: "success" });
}

function openDebt(debt) {
    detail?.close();
    detail = openDebtDetail({
        debtId: debt.id,
        ctx: {
            getDebt: (id) => getDebtsState().byId.get(id) ?? null,
            getAccountsById: () => getAccountState().byId,
            subscribeDebts,
            subscribePayments: subscribeDebtPayments
        },
        handlers: {
            onRepay: openRepay,
            onEdit: openEditDebt,
            onUndo: (lastPayment, current) => guard(undoRepayment(lastPayment, current)),
            onCancel: (current) => guard(cancelDebt(current)),
            onArchive: (current) => guard(archiveDebt(current)),
            onRestore: (current) => guard(restoreDebt(current))
        }
    });
}

/* ==============================
   #Обработчики
   ============================== */
function setView(patch) {
    Object.assign(view, patch);
    if (patch.kind) {
        view.tab = DEFAULT_VIEW.tab;
        detail?.close();
        renderToolbarNow();
    }
    paintToolbar();
    renderBodyNow();
}

function handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target || !root.contains(target) || target.disabled) return;
    const credit = target.dataset.id && view.kind === "credits" ? getCreditsState().byId.get(target.dataset.id) : null;
    const debt = target.dataset.id && view.kind === "people" ? getDebtsState().byId.get(target.dataset.id) : null;

    switch (target.dataset.action) {
        case "add-credit": openCreate(); break;
        case "add-item": if (view.kind === "credits") openCreate(); else openCreateDebt(); break;
        case "set-kind": setView({ kind: target.dataset.kind }); break;
        case "open-debt": if (debt) openDebt(debt); break;
        case "repay-debt": if (debt) openRepay(debt); break;
        case "set-tab": setView({ tab: target.dataset.tab }); break;
        case "open-credit": if (credit) openDetail(credit); break;
        case "pay-credit": if (credit) openPay(credit); break;
    }
}

// Стрелки влево и вправо переключают вкладки, как принято для tablist.
function handleKeydown(event) {
    const isTab = event.target.matches('[data-action="set-tab"]');
    const isKind = event.target.matches('[data-action="set-kind"]');
    if ((!isTab && !isKind) || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const shift = event.key === "ArrowRight" ? 1 : -1;
    if (isTab) {
        const ids = TABS.map((tab) => tab.id);
        setView({ tab: ids[(ids.indexOf(view.tab) + shift + ids.length) % ids.length] });
        toolbarEl.querySelector('[data-action="set-tab"][aria-selected="true"]')?.focus();
    } else {
        setView({ kind: view.kind === "credits" ? "people" : "credits" });
        toolbarEl.querySelector('[data-action="set-kind"][aria-selected="true"]')?.focus();
    }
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
    root.addEventListener("keydown", handleKeydown);

    unsubscribers = [
        subscribeCredits(renderAll),
        subscribeDebts(renderAll),
        subscribeAccounts(() => renderBodyNow()),
        subscribeCategories(() => renderBodyNow())
    ];
    renderAll();
    paintToolbar();
}

export function destroy() {
    if (!root) return;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    unsubscribers = [];
    detail?.close();
    detail = null;
    forms.forEach((form) => form?.close?.());
    forms = [];
    root.removeEventListener("click", handleClick);
    root.removeEventListener("keydown", handleKeydown);
    root.innerHTML = "";
    root = null;
    toolbarEl = null;
    bodyEl = null;
}
