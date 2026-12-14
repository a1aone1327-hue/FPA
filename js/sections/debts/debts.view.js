/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Кредиты и долги»: каркас, панель (переключатель «Кредиты / Долги» и вкладки) и список кредитов.
 * Список долгов между людьми — в people.view.js. Только шаблоны, без обработчиков (их навешивает debts.js).
 *
 * Экспортирует: renderShell, renderToolbar, renderBody.
 * Зависит от: core/icons.js, utils/*, services/credits.model.js, debts.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney } from "../../utils/money.js";
import { buildSchedule, formatRate, getRepaidPercent, PAYMENT_TYPES } from "../../services/credits.model.js";
import { TABS, describeNextPayment, formatTerm, getCreditBadges } from "./debts.logic.js";

/* ==============================
   #Вспомогательные
   ============================== */
const badge = (text, tone) => `<span class="cr-badge cr-badge--${tone}">${escapeHtml(text)}</span>`;

function renderMessage(title, text, buttons = "") {
    return `<div class="empty-state"><p class="empty-state__title">${title}</p><p class="empty-state__text">${text}</p>${buttons}</div>`;
}

/* ==============================
   #Каркас и панель
   ============================== */
export function renderShell() {
    return `
        <div class="view credits">
            <header class="view__head view__head--spread">
                <h1 class="view__title">Кредиты и долги</h1>
                <button type="button" class="btn btn--primary" data-action="add-item">${icon("plus", 18)}<span data-add-label>Новый кредит</span></button>
            </header>
            <div data-slot="toolbar"></div>
            <div data-slot="body" aria-live="polite"></div>
        </div>`;
}

const KINDS = Object.freeze([{ id: "credits", title: "Кредиты" }, { id: "people", title: "Долги между людьми" }]);

/** Переключатель «Кредиты / Долги» и вкладки со счётчиками. Пересобирается, только когда меняются числа. */
export function renderToolbar(model) {
    const tabs = TABS.map((tab) => `
        <button type="button" class="tabs__tab" role="tab" aria-selected="${tab.id === model.view.tab}" data-action="set-tab" data-tab="${tab.id}"
                tabindex="${tab.id === model.view.tab ? 0 : -1}"><span>${tab.title}</span><span class="tabs__count">${model.counts[tab.id]}</span></button>`).join("");
    const kinds = KINDS.map((kind) => `
        <button type="button" class="tabs__tab" role="tab" aria-selected="${kind.id === model.kind}" data-action="set-kind" data-kind="${kind.id}"
                tabindex="${kind.id === model.kind ? 0 : -1}">${kind.title}</button>`).join("");
    return `
        <div class="tabs cr-kinds" role="tablist" aria-label="Что показать">${kinds}</div>
        <div class="tabs cr-tabs" role="tablist" aria-label="Состояние">${tabs}</div>`;
}

/* ==============================
   #Итоги
   ============================== */
function renderSummary(model) {
    const { totals, currency } = model;
    if (!totals.count) return "";
    return `
        <div class="cr-summary" role="group" aria-label="Итоги по кредитам">
            <div class="tx-metric"><span class="tx-metric__label">Остаток долга</span><span class="tx-metric__value tx-metric__value--expense num">${formatMoney(totals.balanceMinor, currency)}</span></div>
            <div class="tx-metric"><span class="tx-metric__label">К оплате в этом месяце</span><span class="tx-metric__value num">${formatMoney(totals.dueMinor, currency)}</span></div>
            <div class="tx-metric"><span class="tx-metric__label">Проценты впереди</span><span class="tx-metric__value num">${formatMoney(totals.interestLeftMinor, currency)}</span></div>
        </div>`;
}

/* ==============================
   #Карточка кредита
   ============================== */
function renderCard(credit, model) {
    const badges = getCreditBadges(credit, model.today, model.accountsById).map((item) => badge(item.text, item.tone)).join("");
    const percent = getRepaidPercent(credit);
    const active = credit.status === "active";
    const paymentType = PAYMENT_TYPES.find((type) => type.id === credit.paymentType)?.title ?? "";
    const next = active ? buildSchedule(credit)[0] : null;
    const nextText = describeNextPayment(credit, model.today);
    const left = active ? `Осталось платежей: ${credit.termLeft}` : `Выплачено: ${formatMoney(credit.paidMinor, credit.currency)}`;
    const inactive = !active || credit.archived;

    const payButton = active && !credit.archived
        ? `<button type="button" class="btn btn--primary" data-action="pay-credit" data-id="${escapeHtml(credit.id)}">Внести платёж <span class="num">${formatMoney(next.paymentMinor, credit.currency)}</span></button>`
        : "";

    return `
        <li class="cr-card${inactive ? " is-inactive" : ""}">
            <button type="button" class="cr-card__open" data-action="open-credit" data-id="${escapeHtml(credit.id)}" aria-label="Открыть кредит: ${escapeHtml(credit.name)}">
                <span class="cr-card__head">
                    <span class="chip chip--plain" aria-hidden="true">🏦</span>
                    <span class="cr-card__title">
                        <span class="cr-card__name">${escapeHtml(credit.name)}</span>
                        <span class="cr-card__badges">${badges}</span>
                    </span>
                    <span class="cr-card__balance"><span class="cr-card__balance-label">Остаток</span><span class="num">${formatMoney(credit.balanceMinor, credit.currency)}</span></span>
                </span>
                <span class="cr-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="Погашено ${percent} %"><span class="cr-progress__bar" style="width: ${percent}%"></span></span>
                <span class="cr-card__meta">
                    <span>Погашено ${percent} % · ${escapeHtml(left)}</span>
                    ${nextText ? `<span class="cr-card__when">Ближайший платёж: ${escapeHtml(nextText)}</span>` : ""}
                    <span class="cr-card__terms">${escapeHtml(formatRate(credit.rateBp))} % · ${escapeHtml(paymentType)} · ${escapeHtml(formatTerm(credit.termMonths))}</span>
                </span>
            </button>
            <div class="cr-card__actions">
                ${payButton}
                <button type="button" class="btn btn--secondary" data-action="open-credit" data-id="${escapeHtml(credit.id)}">Подробнее</button>
            </div>
        </li>`;
}

/* ==============================
   #Тело списка
   ============================== */
export function renderBody(model) {
    if (model.status === "error") {
        const denied = model.error?.code === "permission-denied";
        return renderMessage("Кредиты не загрузились", denied
            ? "Нет доступа к базе данных. Опубликуйте правила Firestore (файл firestore.rules) и обновите страницу."
            : "Проверьте интернет и обновите страницу.");
    }
    if (model.status !== "ready") return renderMessage("Загружаем кредиты…", "");

    if (!model.total) {
        return renderMessage("Пока нет ни одного кредита",
            "Добавьте кредит: сумму, ставку, срок и тип платежа. Мы построим график, посчитаем переплату и покажем, сколько можно сэкономить досрочным погашением. Платёж по кредиту создаст операцию.",
            `<button type="button" class="btn btn--primary" data-action="add-credit">${icon("plus", 18)}<span>Добавить кредит</span></button>`);
    }
    if (!model.list.length) {
        return renderSummary(model) + renderMessage("Здесь пусто", model.view.tab === "active" ? "Нет действующих кредитов." : "Закрытых и архивных кредитов нет.");
    }
    return renderSummary(model) + `<ul class="cr-grid">${model.list.map((credit) => renderCard(credit, model)).join("")}</ul>`;
}
