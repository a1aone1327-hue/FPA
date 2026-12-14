/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Цели»: разметка списка и окна цели. Только шаблоны, без обработчиков
 * (их навешивают goals.js и goals.modals.js).
 *
 * Экспортирует: renderShell, renderToolbar, renderBody, renderDetail.
 * Зависит от: core/icons.js, utils/*, services/goals.model.js, goals.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { formatAmount, formatMoney } from "../../utils/money.js";
import { formatDayLong, formatMonthTitle } from "../../utils/dates.js";
import { getGoalPhase, getProgress, planVerdict, requiredPerMonth } from "../../services/goals.model.js";
import { SORTS, TABS, describeVerdict, getDeadlineLabel, monthlyNet } from "./goals.logic.js";

/* ==============================
   #Вспомогательные
   ============================== */
const badge = (text, tone) => `<span class="goal-badge goal-badge--${tone}">${escapeHtml(text)}</span>`;

function renderBar(goal, { large = false } = {}) {
    const { percent } = getProgress(goal);
    return `<div class="goal-bar${large ? " goal-bar--lg" : ""}" role="img" aria-label="Накоплено ${percent}%"><span class="goal-bar__fill" style="--share: ${percent}%"></span></div>`;
}

function phaseBadge(goal, today) {
    const phase = getGoalPhase(goal, today);
    if (phase === "achieved") return badge("Достигнута", "ok");
    const deadline = getDeadlineLabel(goal, today);
    return deadline ? badge(deadline.text, deadline.tone) : "";
}

/* ==============================
   #Каркас и панель
   ============================== */
export function renderShell() {
    return `
        <div class="view goals">
            <header class="view__head view__head--spread">
                <h1 class="view__title">Цели</h1>
                <button type="button" class="btn btn--primary" data-action="add-goal">${icon("plus", 18)}<span>Новая цель</span></button>
            </header>
            <div data-slot="toolbar"></div>
            <div data-slot="body" aria-live="polite"></div>
        </div>`;
}

/** Вкладки со счётчиками, поиск и сортировка. Пересобирается, только когда меняются числа на вкладках. */
export function renderToolbar(model) {
    const tabs = TABS.map((tab) => `
        <button type="button" class="tabs__tab" role="tab" aria-selected="${tab.id === model.view.tab}" data-action="set-tab" data-tab="${tab.id}"
                tabindex="${tab.id === model.view.tab ? 0 : -1}"><span>${tab.title}</span><span class="tabs__count">${model.counts[tab.id]}</span></button>`).join("");
    const sorts = SORTS.map((sort) => `<option value="${sort.id}" ${sort.id === model.view.sort ? "selected" : ""}>${sort.title}</option>`).join("");

    return `
        <div class="tabs" role="tablist" aria-label="Статус целей">${tabs}</div>
        <div class="goals-filters">
            <label class="tx-search">
                <span class="tx-search__icon">${icon("search", 18)}</span>
                <input class="input" type="search" data-filter="query" value="${escapeHtml(model.view.query)}" placeholder="Поиск" aria-label="Поиск по целям" autocomplete="off">
            </label>
            <select class="input goals-filters__sort" data-filter="sort" aria-label="Сортировка">${sorts}</select>
        </div>`;
}

/* ==============================
   #Итоги
   ============================== */
function renderSummary(model) {
    const { summary, currency } = model;
    if (!summary.count) return "";
    return `
        <div class="goals-summary" role="group" aria-label="Итоги по целям">
            <div class="tx-metric goals-summary__main">
                <span class="tx-metric__label">Накоплено на целях</span>
                <span class="tx-metric__value num">${formatMoney(summary.savedTotal, currency)} <span class="goals-summary__of">из ${formatMoney(summary.targetTotal, currency)}</span></span>
                <div class="goal-bar" role="img" aria-label="Накоплено ${summary.percent}%"><span class="goal-bar__fill" style="--share: ${summary.percent}%"></span></div>
            </div>
            <div class="tx-metric"><span class="tx-metric__label">Целей</span><span class="tx-metric__value num">${summary.count}${summary.achieved ? ` <span class="goals-summary__of">достигнуто ${summary.achieved}</span>` : ""}</span></div>
            ${summary.perMonthTotal ? `<div class="tx-metric"><span class="tx-metric__label">Откладывать в месяц</span><span class="tx-metric__value num">${formatMoney(summary.perMonthTotal, currency)}</span></div>` : ""}
        </div>`;
}

/* ==============================
   #Карточка цели
   ============================== */
function renderCard(goal, model) {
    const { percent } = getProgress(goal);
    const perMonth = requiredPerMonth(goal, model.today);
    const remaining = Math.max(0, goal.targetMinor - goal.savedMinor);
    const canFund = !goal.archived && goal.status !== "achieved";
    return `
        <li class="goal-card${goal.archived ? " is-inactive" : ""}" style="--chip-color: ${escapeHtml(goal.color)}">
            <button type="button" class="goal-card__open" data-action="open-goal" data-id="${escapeHtml(goal.id)}" aria-label="Открыть цель: ${escapeHtml(goal.name)}">
                <span class="goal-card__head">
                    <span class="chip" aria-hidden="true">${escapeHtml(goal.icon)}</span>
                    <span class="goal-card__title">
                        <span class="goal-card__name">${escapeHtml(goal.name)}</span>
                        <span class="goal-card__badges">${goal.archived ? badge("В архиве", "muted") : ""}${phaseBadge(goal, model.today)}</span>
                    </span>
                    <span class="goal-card__percent num">${percent}%</span>
                </span>
                ${goal.note ? `<span class="goal-card__note">${escapeHtml(goal.note)}</span>` : ""}
                ${renderBar(goal)}
                <span class="goal-card__meta">
                    <span class="num">${formatMoney(goal.savedMinor, goal.currency)} из ${formatMoney(goal.targetMinor, goal.currency)}</span>
                    <span class="goal-card__rest num">${remaining ? `Осталось ${formatMoney(remaining, goal.currency)}` : "Цель достигнута"}</span>
                </span>
                ${perMonth ? `<span class="goal-card__plan num">Нужно откладывать около ${formatMoney(perMonth, goal.currency)} в месяц</span>` : ""}
            </button>
            ${canFund ? `<button type="button" class="btn btn--secondary goal-card__fund" data-action="fund-goal" data-id="${escapeHtml(goal.id)}">${icon("plus", 16)}<span>Пополнить</span></button>` : ""}
        </li>`;
}

/* ==============================
   #Тело списка
   ============================== */
function renderMessage(title, text, buttons = "") {
    return `<div class="empty-state"><p class="empty-state__title">${title}</p><p class="empty-state__text">${text}</p>${buttons}</div>`;
}

export function renderBody(model) {
    if (model.status === "error") {
        const denied = model.error?.code === "permission-denied";
        return renderMessage("Цели не загрузились", denied
            ? "Нет доступа к базе данных. Опубликуйте правила Firestore (файл firestore.rules) и обновите страницу."
            : "Проверьте интернет и обновите страницу.");
    }
    if (model.status !== "ready") return renderMessage("Загружаем цели…", "");

    if (!model.total) {
        return renderMessage("Пока нет ни одной цели",
            "Цель — это сумма, которую вы копите: отпуск, машина, подушка безопасности. Задайте сумму и срок, а мы подскажем, сколько откладывать в месяц.",
            `<button type="button" class="btn btn--primary" data-action="add-goal">${icon("plus", 18)}<span>Создать цель</span></button>`);
    }
    if (!model.list.length) {
        const text = model.view.query ? "Ничего не найдено. Измените запрос." : ({ active: "Нет целей в работе.", achieved: "Достигнутых целей пока нет.", archived: "Архив пуст." })[model.view.tab];
        return renderSummary(model) + renderMessage(model.view.query ? "Ничего не найдено" : "Здесь пусто", text);
    }
    return renderSummary(model) + `<ul class="goal-grid">${model.list.map((goal) => renderCard(goal, model)).join("")}</ul>`;
}

/* ==============================
   #Окно цели
   ============================== */
function renderChart(operations, goal, today) {
    const months = monthlyNet(operations, today, 6);
    const max = Math.max(1, ...months.map((entry) => Math.abs(entry.net)));
    const bars = months.map((entry) => {
        const height = Math.round((Math.abs(entry.net) / max) * 100);
        const [year, month] = entry.key.split("-").map(Number);
        const title = `${formatMonthTitle(year, month)}: ${formatMoney(entry.net, goal.currency, { signed: true })}`;
        return `
            <li class="goal-chart__col" title="${escapeHtml(title)}">
                <span class="goal-chart__value num">${entry.net ? formatAmount(entry.net, { signed: true }) : ""}</span>
                <span class="goal-chart__bar goal-chart__bar--${entry.net < 0 ? "out" : entry.net ? "in" : "empty"}" style="--h: ${height}%"></span>
                <span class="goal-chart__label">${formatMonthTitle(year, month).slice(0, 3).toLowerCase()}</span>
            </li>`;
    }).join("");
    return `<ul class="goal-chart" aria-label="Накопления по месяцам">${bars}</ul>`;
}

function renderHistory(operations, model) {
    if (!operations.length) return `<p class="tx-day-panel__empty">Взносов пока нет.</p>`;
    const rows = operations.map((op) => {
        const account = model.accountsById.get(op.accountId);
        const incoming = op.type === "goal_in";
        return `
            <li class="goal-op">
                <span class="goal-op__date">${escapeHtml(formatDayLong(op.date))}</span>
                <span class="goal-op__text">${escapeHtml(account ? `${account.icon} ${account.name}` : "аккаунт удалён")}${op.note ? ` · ${escapeHtml(op.note)}` : ""}</span>
                <span class="goal-op__amount goal-op__amount--${incoming ? "in" : "out"} num">${formatAmount(incoming ? op.amountMinor : -op.amountMinor, { signed: true })}</span>
                <button type="button" class="icon-btn" data-action="delete-op" data-id="${escapeHtml(op.id)}" aria-label="Удалить операцию от ${escapeHtml(formatDayLong(op.date))}">${icon("trash", 18)}</button>
            </li>`;
    }).join("");
    return `<ul class="goal-ops">${rows}</ul>`;
}

/** Содержимое окна цели. model: { goal, operations (или null, пока грузятся), today, accountsById, createdDate }. */
export function renderDetail(model) {
    const { goal, today } = model;
    const { percent } = getProgress(goal);
    const remaining = Math.max(0, goal.targetMinor - goal.savedMinor);
    const perMonth = requiredPerMonth(goal, today);
    const loaded = Array.isArray(model.operations);
    const verdict = loaded ? describeVerdict(planVerdict(goal, model.operations, today, model.createdDate), goal, perMonth) : null;
    const canFund = !goal.archived && goal.status !== "achieved";
    const deadline = goal.deadline ? `${formatDayLong(goal.deadline)}` : "без срока";

    return `
        <div class="goal-detail" style="--chip-color: ${escapeHtml(goal.color)}">
            <div class="goal-detail__top">
                <span class="chip chip--lg" aria-hidden="true">${escapeHtml(goal.icon)}</span>
                <div class="goal-detail__sum">
                    <span class="goal-detail__saved num">${formatMoney(goal.savedMinor, goal.currency)}</span>
                    <span class="goal-detail__of num">из ${formatMoney(goal.targetMinor, goal.currency)} · ${percent}%</span>
                </div>
                <span class="goal-card__badges">${goal.archived ? badge("В архиве", "muted") : ""}${phaseBadge(goal, today)}</span>
            </div>
            ${renderBar(goal, { large: true })}
            ${goal.note ? `<p class="goal-detail__note">${escapeHtml(goal.note)}</p>` : ""}
            <dl class="bud-facts goal-facts">
                <div class="bud-fact"><dt>Осталось</dt><dd class="num">${formatMoney(remaining, goal.currency)}</dd></div>
                <div class="bud-fact"><dt>Срок</dt><dd>${escapeHtml(deadline)}</dd></div>
                ${perMonth ? `<div class="bud-fact"><dt>Нужно в месяц</dt><dd class="num">${formatMoney(perMonth, goal.currency)}</dd></div>` : ""}
            </dl>
            ${verdict ? `<p class="bud-forecast bud-forecast--${verdict.tone}">${escapeHtml(verdict.text)}</p>` : ""}
            <div class="goal-actions">
                ${canFund ? `<button type="button" class="btn btn--primary" data-action="deposit">${icon("plus", 18)}<span>Пополнить</span></button>` : ""}
                ${!goal.archived && goal.savedMinor > 0 ? `<button type="button" class="btn btn--secondary" data-action="withdraw">Снять</button>` : ""}
                ${!goal.archived ? `<button type="button" class="btn btn--secondary" data-action="edit-goal">${icon("edit", 18)}<span>Изменить</span></button>` : ""}
                <button type="button" class="btn btn--secondary" data-action="toggle-archive">${icon(goal.archived ? "restore" : "archive", 18)}<span>${goal.archived ? "Вернуть из архива" : "В архив"}</span></button>
            </div>
            <section class="goal-detail__section">
                <h3 class="goal-detail__heading">По месяцам</h3>
                ${loaded ? renderChart(model.operations, goal, today) : `<p class="tx-day-panel__empty">Загружаем…</p>`}
            </section>
            <section class="goal-detail__section">
                <h3 class="goal-detail__heading">История</h3>
                ${loaded ? renderHistory(model.operations, model) : `<p class="tx-day-panel__empty">Загружаем…</p>`}
            </section>
        </div>`;
}
