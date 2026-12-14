/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Бюджет»: разметка. Только шаблоны, без обработчиков (их навешивает budget.js).
 * Меню строк построены на общем компоненте .menu; открывает и закрывает их каркас (js/shell).
 *
 * Экспортирует: renderBudget.
 * Зависит от: core/icons.js, utils/*, services/budgets.model.js, budget.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney, formatPercent } from "../../utils/money.js";
import { formatMonthTitle } from "../../utils/dates.js";
import { STATUS_LABELS, isBudgetEmpty } from "../../services/budgets.model.js";
import { describeForecast, getProgress } from "./budget.logic.js";

/* ==============================
   #Вспомогательные
   ============================== */
const badge = (status) => `<span class="bud-badge bud-badge--${status}">${STATUS_LABELS[status]}</span>`;

function renderBar(spent, limit, status, { large = false } = {}) {
    const { percent } = getProgress(spent, limit);
    return `<div class="bud-bar${large ? " bud-bar--lg" : ""} bud-status--${status}" role="img"
                 aria-label="Потрачено ${percent}% лимита"><span class="bud-bar__fill" style="--share: ${percent}%"></span></div>`;
}

function renderRowMenu(row) {
    const id = escapeHtml(row.limit.categoryId);
    const menuId = `bud-menu-${id}`;
    const name = escapeHtml(row.category?.name ?? "категория");
    return `
        <div class="menu-root" data-menu-root>
            <button type="button" class="icon-btn" data-action="toggle-menu" data-menu="${menuId}"
                    aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}" aria-label="Действия: ${name}">${icon("more", 20)}</button>
            <div class="menu" id="${menuId}" role="menu" hidden>
                <button type="button" class="menu__item" role="menuitem" data-action="edit-limit" data-id="${id}">${icon("edit", 18)}<span>Изменить</span></button>
                <button type="button" class="menu__item" role="menuitem" data-action="remove-limit" data-id="${id}">${icon("trash", 18)}<span>Убрать лимит</span></button>
            </div>
        </div>`;
}

/* ==============================
   #Итог месяца
   ============================== */
function renderTotal(model) {
    const { result, currency, budget } = model;
    const spentText = formatMoney(result.expenseTotal, currency);

    if (result.plannedTotal == null) {
        return `
            <section class="bud-total" aria-label="Итог месяца">
                <span class="bud-total__label">Потрачено за месяц</span>
                <span class="bud-total__spent num">${spentText}</span>
                <p class="bud-total__hint">Лимиты не заданы, поэтому сравнивать пока не с чем.</p>
            </section>`;
    }

    const over = result.remainingTotal < 0;
    const forecast = describeForecast(model.projected, result.plannedTotal, currency);
    const facts = [
        [over ? "Перерасход" : "Осталось", formatMoney(Math.abs(result.remainingTotal), currency)],
        budget.totalLimitMinor != null ? ["Общий лимит", formatMoney(budget.totalLimitMinor, currency)] : ["Сумма лимитов", formatMoney(result.sumLimits, currency)],
        budget.reserveMinor ? ["Резерв", formatMoney(budget.reserveMinor, currency)] : null,
        result.unallocated != null && result.unallocated >= 0 ? ["Не распределено", formatMoney(result.unallocated, currency)] : null,
        budget.plannedIncomeMinor != null ? ["Ожидаемый доход", formatMoney(budget.plannedIncomeMinor, currency)] : null
    ].filter(Boolean).map(([label, value]) => `<div class="bud-fact"><dt>${label}</dt><dd class="num">${value}</dd></div>`).join("");

    return `
        <section class="bud-total" aria-label="Итог месяца">
            <div class="bud-total__top">
                <div class="bud-total__main">
                    <span class="bud-total__label">Потрачено</span>
                    <span class="bud-total__spent num">${spentText}</span>
                </div>
                <div class="bud-total__plan">из <strong class="num">${formatMoney(result.plannedTotal, currency)}</strong> ${badge(result.totalStatus)}</div>
            </div>
            ${renderBar(result.expenseTotal, result.plannedTotal, result.totalStatus, { large: true })}
            <dl class="bud-facts">${facts}</dl>
            ${result.unallocated != null && result.unallocated < 0
                ? `<p class="alert alert--error bud-alert" role="status">Лимиты по категориям (${formatMoney(result.sumLimits, currency)}) больше общего лимита за вычетом резерва (${formatMoney((budget.totalLimitMinor ?? 0) - (budget.reserveMinor ?? 0), currency)}). Уменьшите лимиты или увеличьте общий.</p>` : ""}
            ${forecast ? `<p class="bud-forecast bud-forecast--${forecast.tone}">${escapeHtml(forecast.text)}</p>` : ""}
        </section>`;
}

/* ==============================
   #Лимиты по категориям
   ============================== */
function renderRow(row, currency) {
    const name = row.category?.name ?? "Категория удалена";
    const color = row.category?.color ?? "transparent";
    const kindNote = row.limit.kind === "percent" ? `${formatPercent(row.limit.percent)} от дохода` : "";
    const over = row.remaining < 0;
    return `
        <li class="bud-row" style="--chip-color: ${escapeHtml(color)}">
            <div class="bud-row__head">
                <span class="chip${row.category ? "" : " chip--plain"}" aria-hidden="true">${escapeHtml(row.category?.icon ?? "❓")}</span>
                <div class="bud-row__title">
                    <span class="bud-row__name">${escapeHtml(name)}</span>
                    <span class="bud-row__tags">${badge(row.status)}${row.carry ? `<span class="badge badge--muted">перенос +${formatMoney(row.carry, currency)}</span>` : ""}${kindNote ? `<span class="badge badge--muted">${kindNote}</span>` : ""}</span>
                </div>
                ${renderRowMenu(row)}
            </div>
            ${renderBar(row.spent, row.limitMinor, row.status)}
            <div class="bud-row__meta">
                <span class="num">Потрачено ${formatMoney(row.spent, currency)} из ${formatMoney(row.limitMinor, currency)}</span>
                <span class="bud-row__rest bud-row__rest--${over ? "over" : "ok"} num">${over ? "Превышение на" : "Осталось"} ${formatMoney(Math.abs(row.remaining), currency)}</span>
            </div>
        </li>`;
}

function renderUncovered(model) {
    const { result, currency } = model;
    if (!result.uncovered.length) return "";
    const items = result.uncovered.map((entry) => {
        const category = entry.category;
        return `
            <li class="bud-free" style="--chip-color: ${escapeHtml(category?.color ?? "transparent")}">
                <span class="chip${category ? "" : " chip--plain"}" aria-hidden="true">${escapeHtml(category?.icon ?? "❓")}</span>
                <span class="bud-free__name">${escapeHtml(category?.name ?? "Без категории")}</span>
                <span class="bud-free__amount num">${formatMoney(entry.amount, currency)}</span>
                ${category && !category.archived && category.type === "expense" ? `<button type="button" class="btn btn--secondary bud-free__btn" data-action="add-limit-for" data-id="${escapeHtml(category.id)}">Задать лимит</button>` : ""}
            </li>`;
    }).join("");
    return `
        <section class="bud-section">
            <header class="tx-day__head"><h2 class="tx-day__title">Расходы без лимита</h2><span class="tx-day__net num">${formatMoney(result.uncoveredTotal, currency)}</span></header>
            <ul class="bud-list">${items}</ul>
        </section>`;
}

/* ==============================
   #Содержимое
   ============================== */
function renderMessage(title, text, buttons = "") {
    return `<div class="empty-state"><p class="empty-state__title">${title}</p><p class="empty-state__text">${text}</p>${buttons}</div>`;
}

function renderBody(model) {
    const { status, budget, result, currency, period } = model;
    if (status === "error") {
        const denied = model.error?.code === "permission-denied";
        return renderMessage("Бюджет не загрузился", denied
            ? "Нет доступа к базе данных. Опубликуйте правила Firestore (файл firestore.rules) и обновите страницу."
            : "Проверьте интернет и обновите страницу.");
    }
    if (status !== "ready") return renderMessage("Загружаем бюджет…", "");

    if (isBudgetEmpty(budget)) {
        const prompt = renderMessage(`Бюджет на ${formatMonthTitle(period.year, period.month).toLowerCase()} не задан`,
            "Задайте лимиты по категориям, общий лимит и резерв — тогда видно, сколько можно потратить и что уже превышено. Можно взять за основу прошлый месяц.",
            `<div class="head-actions">
                <button type="button" class="btn btn--primary" data-action="add-limit">${icon("plus", 18)}<span>Задать лимит</span></button>
                <button type="button" class="btn btn--secondary" data-action="copy-previous">${icon("restore", 18)}<span>Скопировать с прошлого месяца</span></button>
            </div>`);
        return prompt + (result.expenseTotal ? renderTotal(model) + renderUncovered(model) : "");
    }

    const rows = result.rows.length
        ? `<section class="bud-section">
               <header class="tx-day__head"><h2 class="tx-day__title">Лимиты по категориям</h2></header>
               <ul class="bud-list">${result.rows.map((row) => renderRow(row, currency)).join("")}</ul>
           </section>`
        : "";
    return renderTotal(model) + rows + renderUncovered(model);
}

/* ==============================
   #Экспорт
   ============================== */
/** model: { status, error, period, budget, result, projected, currency }. */
export function renderBudget(model) {
    return `
        <div class="view bud">
            <header class="view__head view__head--spread">
                <h1 class="view__title">Бюджет</h1>
                <div class="head-actions">
                    <button type="button" class="btn btn--secondary" data-action="copy-previous">${icon("restore", 18)}<span>С прошлого месяца</span></button>
                    <button type="button" class="btn btn--secondary" data-action="settings">${icon("edit", 18)}<span>Настроить</span></button>
                    <button type="button" class="btn btn--primary" data-action="add-limit">${icon("plus", 18)}<span>Лимит</span></button>
                </div>
            </header>
            <div class="period-nav-row">
                <div class="period-nav" role="group" aria-label="Месяц">
                    <button type="button" class="icon-btn" data-action="period-prev" aria-label="Предыдущий месяц">${icon("back", 20)}</button>
                    <span class="period-nav__title">${formatMonthTitle(model.period.year, model.period.month)}</span>
                    <button type="button" class="icon-btn" data-action="period-next" aria-label="Следующий месяц">${icon("chevronRight", 20)}</button>
                    <button type="button" class="btn btn--secondary period-nav__today" data-action="period-today">Сегодня</button>
                </div>
            </div>
            <div aria-live="polite">${renderBody(model)}</div>
        </div>`;
}
