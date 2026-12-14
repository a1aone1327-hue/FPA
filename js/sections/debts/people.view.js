/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Кредиты и долги», вкладка «Долги»: разметка списка долгов между людьми. Только шаблоны, без обработчиков
 * (их навешивает debts.js). Карточки используют те же стили, что и кредиты (префикс cr-).
 *
 * Экспортирует: renderPeopleBody.
 * Зависит от: core/icons.js, utils/*, services/debts.model.js, people.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney } from "../../utils/money.js";
import { formatDayLong } from "../../utils/dates.js";
import { getRepaidPercent } from "../../services/debts.model.js";
import { describeDue, getDebtBadges, repayActionTitle } from "./people.logic.js";

/* ==============================
   #Вспомогательные
   ============================== */
const badge = (text, tone) => `<span class="cr-badge cr-badge--${tone}">${escapeHtml(text)}</span>`;

function renderMessage(title, text, buttons = "") {
    return `<div class="empty-state"><p class="empty-state__title">${title}</p><p class="empty-state__text">${text}</p>${buttons}</div>`;
}

/* ==============================
   #Итоги
   ============================== */
function renderSummary(totals, currency) {
    if (!totals.count) return "";
    return `
        <div class="cr-summary" role="group" aria-label="Итоги по долгам">
            <div class="tx-metric"><span class="tx-metric__label">Мне должны</span><span class="tx-metric__value tx-metric__value--income num">${formatMoney(totals.lentMinor, currency)}</span></div>
            <div class="tx-metric"><span class="tx-metric__label">Я должен</span><span class="tx-metric__value tx-metric__value--expense num">${formatMoney(totals.borrowedMinor, currency)}</span></div>
            <div class="tx-metric"><span class="tx-metric__label">Просрочено</span><span class="tx-metric__value num">${totals.overdueCount ? `${totals.overdueCount} · ${formatMoney(totals.overdueMinor, currency)}` : "нет"}</span></div>
        </div>`;
}

/* ==============================
   #Карточка долга
   ============================== */
function renderCard(debt, model) {
    const badges = getDebtBadges(debt, model.today, model.accountsById).map((item) => badge(item.text, item.tone)).join("");
    const percent = getRepaidPercent(debt);
    const active = debt.status === "active";
    const inactive = !active || debt.archived;
    const due = describeDue(debt, model.today);
    const money = (value) => formatMoney(value, debt.currency);
    const repaidText = `Возвращено ${money(debt.repaidMinor)} из ${money(debt.principalMinor)}`;

    const repayButton = active && !debt.archived
        ? `<button type="button" class="btn btn--primary" data-action="repay-debt" data-id="${escapeHtml(debt.id)}">${escapeHtml(repayActionTitle(debt.direction))}</button>`
        : "";

    return `
        <li class="cr-card${inactive ? " is-inactive" : ""}">
            <button type="button" class="cr-card__open" data-action="open-debt" data-id="${escapeHtml(debt.id)}" aria-label="Открыть долг: ${escapeHtml(debt.person)}">
                <span class="cr-card__head">
                    <span class="chip chip--plain" aria-hidden="true">🤝</span>
                    <span class="cr-card__title">
                        <span class="cr-card__name">${escapeHtml(debt.person)}</span>
                        <span class="cr-card__badges">${badges}</span>
                    </span>
                    <span class="cr-card__balance"><span class="cr-card__balance-label">Остаток</span><span class="num">${money(debt.balanceMinor)}</span></span>
                </span>
                <span class="cr-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="Возвращено ${percent} %"><span class="cr-progress__bar" style="width: ${percent}%"></span></span>
                <span class="cr-card__meta">
                    <span>${escapeHtml(repaidText)}</span>
                    ${due ? `<span class="cr-card__when">${escapeHtml(due)}</span>` : ""}
                    <span class="cr-card__terms">С ${escapeHtml(formatDayLong(debt.startDate))}${debt.note ? ` · ${escapeHtml(debt.note)}` : ""}</span>
                </span>
            </button>
            <div class="cr-card__actions">
                ${repayButton}
                <button type="button" class="btn btn--secondary" data-action="open-debt" data-id="${escapeHtml(debt.id)}">Подробнее</button>
            </div>
        </li>`;
}

/* ==============================
   #Тело списка
   ============================== */
export function renderPeopleBody(model) {
    const { people } = model;
    if (people.status === "error") {
        const denied = people.error?.code === "permission-denied";
        return renderMessage("Долги не загрузились", denied
            ? "Нет доступа к базе данных. Опубликуйте правила Firestore (файл firestore.rules) и обновите страницу."
            : "Проверьте интернет и обновите страницу.");
    }
    if (people.status !== "ready") return renderMessage("Загружаем долги…", "");

    if (!people.total) {
        return renderMessage("Пока нет ни одного долга",
            "Записывайте, кому вы одолжили или у кого заняли. Деньги можно учитывать на аккаунте: тогда выдача и возвраты появятся в «Операциях», но не попадут в ваши доходы и расходы.",
            `<button type="button" class="btn btn--primary" data-action="add-item">${icon("plus", 18)}<span>Добавить долг</span></button>`);
    }
    if (!people.list.length) {
        return renderSummary(people.totals, model.currency) + renderMessage("Здесь пусто", model.view.tab === "active" ? "Нет действующих долгов." : "Закрытых и архивных долгов нет.");
    }
    return renderSummary(people.totals, model.currency) + `<ul class="cr-grid">${people.list.map((debt) => renderCard(debt, model)).join("")}</ul>`;
}
