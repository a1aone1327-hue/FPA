/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Кредиты и долги»: окно «Подробнее» по одному кредиту. Показывает сводку, график оставшихся платежей,
 * сценарий «а если платить больше», историю платежей и действия (платёж, досрочное погашение, правка, отмена
 * последнего платежа, архив). Окно обновляется само, когда меняются кредит или его платежи.
 * В базу не пишет: все действия приходят из debts.js (handlers).
 *
 * Экспортирует: openCreditDetail.
 * Зависит от: core/ui.js, utils/*, services/credits.model.js, debts.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { openModal } from "../../core/ui.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney, parseMoneyToMinor } from "../../utils/money.js";
import { formatDayLong, todayString } from "../../utils/dates.js";
import {
    PAYMENT_TYPES, formatRate, getRepaidPercent, getTotalInterest, scheduleWithDates, simulateExtra, summarizeSchedule
} from "../../services/credits.model.js";
import { describeNextPayment, formatTerm, getCreditBadges } from "./debts.logic.js";

/* ==============================
   #Константы
   ============================== */
const SCHEDULE_PREVIEW = 12;   // сколько платежей графика показываем сразу

/* ==============================
   #Разметка частей
   ============================== */
const fact = (label, value) => `<div><dt>${escapeHtml(label)}</dt><dd class="num">${value}</dd></div>`;

function renderFacts(credit, ctx) {
    const money = (value) => formatMoney(value, credit.currency);
    const rows = scheduleWithDates(credit);
    const summary = summarizeSchedule(rows);
    const account = ctx.accountsById.get(credit.accountId);
    const nextText = describeNextPayment(credit, ctx.today);
    const next = rows[0];
    const badges = getCreditBadges(credit, ctx.today, ctx.accountsById).map((item) => `<span class="cr-badge cr-badge--${item.tone}">${escapeHtml(item.text)}</span>`).join("");
    const type = PAYMENT_TYPES.find((item) => item.id === credit.paymentType)?.title ?? "";

    return `
        ${badges ? `<p class="cr-detail__badges">${badges}</p>` : ""}
        <dl class="cr-facts">
            ${fact("Остаток долга", money(credit.balanceMinor))}
            ${fact("Погашено", `${getRepaidPercent(credit)} %`)}
            ${next ? fact("Ближайший платёж", `${money(next.paymentMinor)}<span class="cr-facts__sub">${escapeHtml(nextText)}</span>`) : fact("Состояние", "Кредит закрыт")}
            ${fact("Выплачено всего", money(credit.paidMinor))}
            ${fact("Из них проценты", money(credit.interestPaidMinor))}
            ${fact("Проценты впереди", money(summary.totalInterestMinor))}
            ${fact("Переплата за весь срок", money(getTotalInterest(credit)))}
            ${fact("Условия", `${escapeHtml(formatRate(credit.rateBp))} % · ${escapeHtml(type)}<span class="cr-facts__sub">${escapeHtml(formatTerm(credit.termMonths))} · от ${escapeHtml(formatDayLong(credit.firstPaymentDate))}</span>`)}
            ${fact("Платим с аккаунта", account ? `${escapeHtml(account.icon)} ${escapeHtml(account.name)}` : "не найден")}
        </dl>`;
}

function renderActions(credit, hasPayments) {
    const active = credit.status === "active" && !credit.archived;
    const buttons = [];
    if (active) {
        buttons.push(`<button type="button" class="btn btn--primary" data-act="pay">Внести платёж</button>`);
        buttons.push(`<button type="button" class="btn btn--secondary" data-act="early">Досрочное погашение</button>`);
    }
    buttons.push(`<button type="button" class="btn btn--secondary" data-act="edit">Изменить</button>`);
    if (hasPayments) buttons.push(`<button type="button" class="btn btn--secondary" data-act="undo">Отменить последний платёж</button>`);
    buttons.push(credit.archived
        ? `<button type="button" class="btn btn--secondary" data-act="restore">Вернуть из архива</button>`
        : `<button type="button" class="btn btn--secondary" data-act="archive">В архив</button>`);
    return buttons.join("");
}

function renderSchedule(credit, showAll) {
    const rows = scheduleWithDates(credit);
    if (!rows.length) return `<p class="field__hint">Платежей не осталось.</p>`;
    const shown = showAll ? rows : rows.slice(0, SCHEDULE_PREVIEW);
    const money = (value) => formatMoney(value, credit.currency);
    const body = shown.map((row) => `
        <tr><td class="num">${row.number}</td><td>${escapeHtml(formatDayLong(row.date))}</td><td class="num">${money(row.paymentMinor)}</td>
            <td class="num">${money(row.principalMinor)}</td><td class="num">${money(row.interestMinor)}</td><td class="num">${money(row.balanceAfterMinor)}</td></tr>`).join("");
    const more = rows.length > shown.length
        ? `<button type="button" class="btn btn--secondary cr-schedule__more" data-act="show-all">Показать весь график (${rows.length})</button>` : "";
    return `
        <div class="cr-table-wrap"><table class="cr-table">
            <thead><tr><th>№</th><th>Дата</th><th>Платёж</th><th>Основной долг</th><th>Проценты</th><th>Остаток</th></tr></thead>
            <tbody>${body}</tbody>
        </table></div>${more}`;
}

function renderHistory(credit, payments) {
    if (!payments.length) return `<p class="field__hint">Платежей пока не было.</p>`;
    const money = (value) => formatMoney(value, credit.currency);
    return `<ul class="cr-history">${[...payments].reverse().map((payment) => `
        <li class="cr-history__item">
            <span class="cr-history__date">${escapeHtml(formatDayLong(payment.date))}</span>
            <span class="cr-history__title">${payment.kind === "early" ? (payment.mode === "full" ? "Полное досрочное погашение" : "Досрочное погашение") : `Платёж № ${payment.number}`}</span>
            <span class="cr-history__amount num">${money(payment.amountMinor)}</span>
            ${payment.kind === "regular" ? `<span class="cr-history__split">основной долг ${money(payment.principalMinor)} · проценты ${money(payment.interestMinor)}</span>` : ""}
        </li>`).join("")}</ul>`;
}

/* ==============================
   #Окно
   ============================== */
/**
 * creditId — какой кредит показать. ctx: { getCredit(id), getAccountsById(), subscribeCredits(fn), subscribePayments(id, fn, onError) }.
 * handlers: { onPay, onEarly, onEdit, onUndo(lastPayment), onArchive, onRestore } — получают кредит.
 */
export function openCreditDetail({ creditId, ctx, handlers }) {
    const stops = [];
    let payments = [];
    let showAll = false;
    let dialogEl = null;

    const bodyHtml = `
        <div class="cr-detail">
            <div data-slot="facts"></div>
            <div class="cr-detail__actions" data-slot="actions"></div>
            <section class="cr-section" aria-labelledby="cr-scenario-title" data-section="scenario">
                <h3 class="cr-section__title" id="cr-scenario-title">А если платить больше?</h3>
                <label class="field__label" for="cr-extra">Дополнительно к каждому платежу</label>
                <input class="input input--amount num" id="cr-extra" type="text" inputmode="decimal" autocomplete="off" placeholder="0">
                <div class="cr-hints" data-slot="scenario" aria-live="polite"></div>
            </section>
            <section class="cr-section" aria-labelledby="cr-schedule-title">
                <h3 class="cr-section__title" id="cr-schedule-title">График платежей</h3>
                <div data-slot="schedule"></div>
            </section>
            <section class="cr-section" aria-labelledby="cr-history-title">
                <h3 class="cr-section__title" id="cr-history-title">История платежей</h3>
                <div data-slot="history"></div>
            </section>
        </div>`;

    const modal = openModal({
        title: ctx.getCredit(creditId)?.name ?? "Кредит",
        size: "l",
        bodyHtml,
        onClose: () => stops.forEach((stop) => stop()),
        onMount: (dialog, close) => {
            dialogEl = dialog;
            const slot = (name) => dialog.querySelector(`[data-slot="${name}"]`);
            const extraInput = dialog.querySelector("#cr-extra");

            const renderScenario = (credit) => {
                const target = slot("scenario");
                const section = dialog.querySelector('[data-section="scenario"]');
                section.hidden = credit.status !== "active";
                const extra = parseMoneyToMinor(extraInput.value);
                if (!extra.ok || extra.value <= 0) { target.innerHTML = ""; return; }
                const result = simulateExtra(credit, extra.value);
                const money = (value) => formatMoney(value, credit.currency);
                const lines = [`Платёж станет ${money(result.installmentMinor)}, платежей останется ${result.rows.length}.`];
                if (result.months > 0) lines.push(`Кредит закончится на ${result.months} мес. раньше.`);
                lines.push(`Вы сэкономите на процентах ${money(result.interestMinor)}.`);
                target.innerHTML = lines.map((line) => `<p class="field__hint">${escapeHtml(line)}</p>`).join("");
            };

            const render = () => {
                const credit = ctx.getCredit(creditId);
                if (!credit) { close(); return; }
                const context = { accountsById: ctx.getAccountsById(), today: todayString() };
                dialog.querySelector(".modal__title").textContent = credit.name;   // название могли изменить, пока окно открыто
                slot("facts").innerHTML = renderFacts(credit, context);
                slot("actions").innerHTML = renderActions(credit, Boolean(credit.lastPaymentId));
                slot("schedule").innerHTML = renderSchedule(credit, showAll);
                slot("history").innerHTML = renderHistory(credit, payments);
                renderScenario(credit);
            };

            extraInput.addEventListener("input", () => {
                const credit = ctx.getCredit(creditId);
                if (credit) renderScenario(credit);
            });

            dialog.addEventListener("click", (event) => {
                const target = event.target.closest("[data-act]");
                const credit = ctx.getCredit(creditId);
                if (!target || !credit) return;
                switch (target.dataset.act) {
                    case "show-all": showAll = true; render(); break;
                    case "pay": handlers.onPay(credit); break;
                    case "early": handlers.onEarly(credit); break;
                    case "edit": handlers.onEdit(credit); break;
                    case "undo": handlers.onUndo(payments.at(-1) ?? null, credit); break;
                    case "archive": handlers.onArchive(credit); break;
                    case "restore": handlers.onRestore(credit); break;
                }
            });

            stops.push(ctx.subscribeCredits(render));
            stops.push(ctx.subscribePayments(creditId, (list) => { payments = list; render(); }, (error) => console.error("[credits]", error)));
            render();
        }
    });
    return { close: modal.close, element: dialogEl };
}
