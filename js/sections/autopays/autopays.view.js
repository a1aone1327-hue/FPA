/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Автоплатежи»: разметка списка. Только шаблоны, без обработчиков (их навешивает autopays.js).
 *
 * Экспортирует: renderShell, renderToolbar, renderAlert, renderBody.
 * Зависит от: core/icons.js, utils/*, services/autopays.model.js, autopays.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney } from "../../utils/money.js";
import { formatDayHeading, formatDayLong } from "../../utils/dates.js";
import { describeFrequency, getAutopayPhase } from "../../services/autopays.model.js";
import { TABS, describeNext, getActions, getRuleWarnings, getWriteErrorMessage } from "./autopays.logic.js";

/* ==============================
   #Константы
   ============================== */
const UPCOMING_SHOWN = 8;

/* ==============================
   #Вспомогательные
   ============================== */
const badge = (text, tone) => `<span class="ap-badge ap-badge--${tone}">${escapeHtml(text)}</span>`;

const signedAmount = (rule) => formatMoney(rule.type === "income" ? rule.amountMinor : -rule.amountMinor, rule.currency, { signed: true });

function renderMessage(title, text, buttons = "") {
    return `<div class="empty-state"><p class="empty-state__title">${title}</p><p class="empty-state__text">${text}</p>${buttons}</div>`;
}

/* ==============================
   #Каркас и панель
   ============================== */
export function renderShell() {
    return `
        <div class="view autopays">
            <header class="view__head view__head--spread">
                <h1 class="view__title">Автоплатежи</h1>
                <button type="button" class="btn btn--primary" data-action="add-autopay">${icon("plus", 18)}<span>Новый автоплатёж</span></button>
            </header>
            <div data-slot="alert" aria-live="polite"></div>
            <div data-slot="toolbar"></div>
            <div data-slot="body" aria-live="polite"></div>
        </div>`;
}

/** Вкладки со счётчиками и поиск. Пересобирается, только когда меняются числа на вкладках. */
export function renderToolbar(model) {
    const tabs = TABS.map((tab) => `
        <button type="button" class="tabs__tab" role="tab" aria-selected="${tab.id === model.view.tab}" data-action="set-tab" data-tab="${tab.id}"
                tabindex="${tab.id === model.view.tab ? 0 : -1}"><span>${tab.title}</span><span class="tabs__count">${model.counts[tab.id]}</span></button>`).join("");

    return `
        <div class="tabs" role="tablist" aria-label="Состояние автоплатежей">${tabs}</div>
        <div class="ap-filters">
            <label class="tx-search">
                <span class="tx-search__icon">${icon("search", 18)}</span>
                <input class="input" type="search" data-filter="query" value="${escapeHtml(model.view.query)}" placeholder="Поиск" aria-label="Поиск по автоплатежам" autocomplete="off">
            </label>
        </div>`;
}

/* ==============================
   #Сообщение об ошибке создания операций
   ============================== */
/** Показывается над списком, если операции по расписанию создать не удалось. Пусто, когда ошибки нет. */
export function renderAlert(model) {
    if (!model.runError) return "";
    return `<div class="alert alert--error ap-alert" role="alert">
        <span>Не удалось создать операции по расписанию. ${escapeHtml(getWriteErrorMessage(model.runError))}</span>
        <button type="button" class="link" data-action="retry-run">Повторить</button>
    </div>`;
}

/* ==============================
   #Итоги
   ============================== */
function renderSummary(model) {
    const { month, nextPayment, currency } = model;
    const next = nextPayment
        ? `<span class="tx-metric__value">${escapeHtml(nextPayment.rule.name)}</span>
           <span class="ap-metric__sub num">${escapeHtml(formatDayHeading(nextPayment.date, model.today))} · ${formatMoney(nextPayment.rule.amountMinor, nextPayment.rule.currency)}</span>`
        : `<span class="tx-metric__value">—</span>`;
    return `
        <div class="ap-summary" role="group" aria-label="Итоги по автоплатежам">
            <div class="tx-metric"><span class="tx-metric__label">Расходы в этом месяце</span><span class="tx-metric__value tx-metric__value--expense num">${formatMoney(month.expenseMinor, currency)}</span></div>
            <div class="tx-metric"><span class="tx-metric__label">Доходы в этом месяце</span><span class="tx-metric__value tx-metric__value--income num">${formatMoney(month.incomeMinor, currency)}</span></div>
            <div class="tx-metric"><span class="tx-metric__label">Ближайший платёж</span>${next}</div>
        </div>`;
}

/* ==============================
   #Лента ближайших списаний
   ============================== */
function renderUpcoming(model) {
    if (model.view.tab !== "active" || !model.upcoming.length) return "";
    const rows = model.upcoming.slice(0, UPCOMING_SHOWN).map(({ date, rule }) => {
        const category = model.categoriesById.get(rule.categoryId);
        return `
            <li class="ap-feed__item" style="--chip-color: ${escapeHtml(category?.color ?? "transparent")}">
                <span class="ap-feed__date">${escapeHtml(formatDayHeading(date, model.today))}</span>
                <span class="chip${category ? "" : " chip--plain"}" aria-hidden="true">${escapeHtml(category?.icon ?? "🔁")}</span>
                <span class="ap-feed__name">${escapeHtml(rule.name)}</span>
                <span class="ap-feed__amount ap-feed__amount--${rule.type} num">${signedAmount(rule)}</span>
            </li>`;
    }).join("");
    return `
        <section class="ap-feed" aria-labelledby="ap-feed-title">
            <h2 class="ap-feed__title" id="ap-feed-title">Ближайшие списания <span class="ap-feed__hint">на 30 дней вперёд</span></h2>
            <ul class="ap-feed__list">${rows}</ul>
        </section>`;
}

/* ==============================
   #Карточка автоплатежа
   ============================== */
function renderPhaseBadge(phase) {
    if (phase === "paused") return badge("На паузе", "muted");
    if (phase === "archived") return badge("В архиве", "muted");
    if (phase === "finished") return badge("Завершён", "muted");
    return "";
}

function renderMeta(rule, model, phase) {
    const account = model.accountsById.get(rule.accountId);
    const accountText = account ? `${account.icon} ${account.name}` : "аккаунт не найден";
    const created = rule.generatedCount ? `Создано операций: ${rule.generatedCount}` : "Операций ещё не было";
    const nextText = describeNext(rule, model.today);

    let when;
    if (phase === "finished") when = rule.lastRunDate ? `Последний платёж: ${formatDayLong(rule.lastRunDate)}` : "График закончился";
    else if (phase === "archived") when = created;
    else when = nextText ? `Следующий: ${nextText}` : "";

    return `
        <span class="ap-card__meta">
            <span>${escapeHtml(describeFrequency(rule))} · ${escapeHtml(accountText)}</span>
            <span class="ap-card__when">${escapeHtml(when)}</span>
        </span>`;
}

function renderCard(rule, model) {
    const phase = getAutopayPhase(rule);
    const category = model.categoriesById.get(rule.categoryId);
    const warnings = getRuleWarnings(rule, model).map((warning) => badge(warning.text, warning.tone)).join("");
    const actions = getActions(rule).map((item) =>
        `<button type="button" class="btn btn--secondary" data-action="${item.action}" data-id="${escapeHtml(rule.id)}">${escapeHtml(item.title)}</button>`).join("");
    const inactive = phase === "archived" || phase === "finished" || phase === "paused";

    return `
        <li class="ap-card${inactive ? " is-inactive" : ""}" style="--chip-color: ${escapeHtml(category?.color ?? "transparent")}">
            <button type="button" class="ap-card__open" data-action="edit-autopay" data-id="${escapeHtml(rule.id)}" aria-label="Открыть автоплатёж: ${escapeHtml(rule.name)}">
                <span class="ap-card__head">
                    <span class="chip${category ? "" : " chip--plain"}" aria-hidden="true">${escapeHtml(category?.icon ?? "🔁")}</span>
                    <span class="ap-card__title">
                        <span class="ap-card__name">${escapeHtml(rule.name)}</span>
                        <span class="ap-card__badges">${renderPhaseBadge(phase)}${warnings}</span>
                    </span>
                    <span class="ap-card__amount ap-card__amount--${rule.type} num">${signedAmount(rule)}</span>
                </span>
                ${rule.note ? `<span class="ap-card__note">${escapeHtml(rule.note)}</span>` : ""}
                ${renderMeta(rule, model, phase)}
            </button>
            ${actions ? `<div class="ap-card__actions">${actions}</div>` : ""}
        </li>`;
}

/* ==============================
   #Тело списка
   ============================== */
export function renderBody(model) {
    if (model.status === "error") {
        const denied = model.error?.code === "permission-denied";
        return renderMessage("Автоплатежи не загрузились", denied
            ? "Нет доступа к базе данных. Опубликуйте правила Firestore (файл firestore.rules) и обновите страницу."
            : "Проверьте интернет и обновите страницу.");
    }
    if (model.status !== "ready") return renderMessage("Загружаем автоплатежи…", "");

    if (!model.total) {
        return renderMessage("Пока нет ни одного автоплатежа",
            "Автоплатёж — это то, что повторяется само: аренда, подписки, зарплата. Задайте сумму и периодичность, а операции будут появляться в нужные дни.",
            `<button type="button" class="btn btn--primary" data-action="add-autopay">${icon("plus", 18)}<span>Создать автоплатёж</span></button>`);
    }
    if (!model.list.length) {
        const text = model.view.query
            ? "Ничего не найдено. Измените запрос."
            : ({ active: "Нет действующих автоплатежей.", paused: "Нет автоплатежей на паузе.", archive: "Архив пуст." })[model.view.tab];
        return renderSummary(model) + renderMessage(model.view.query ? "Ничего не найдено" : "Здесь пусто", text);
    }
    return renderSummary(model) + renderUpcoming(model) + `<ul class="ap-grid">${model.list.map((rule) => renderCard(rule, model)).join("")}</ul>`;
}
