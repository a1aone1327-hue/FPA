/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Кредиты и долги», вкладка «Долги»: окно «Подробнее» по одному долгу. Показывает сводку, историю погашений
 * и действия (погашение, правка, отмена последнего погашения, отмена долга целиком, архив). Окно обновляется само,
 * когда меняются долг или его погашения. В базу не пишет: все действия приходят из debts.js (handlers).
 *
 * Экспортирует: openDebtDetail.
 * Зависит от: core/ui.js, utils/*, services/debts.model.js, people.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { openModal } from "../../core/ui.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney } from "../../utils/money.js";
import { formatDayLong, todayString } from "../../utils/dates.js";
import { getRepaidPercent } from "../../services/debts.model.js";
import { describeDue, getDebtBadges, repayActionTitle } from "./people.logic.js";

/* ==============================
   #Разметка частей
   ============================== */
const fact = (label, value) => `<div><dt>${escapeHtml(label)}</dt><dd class="num">${value}</dd></div>`;

function renderFacts(debt, ctx) {
    const money = (value) => formatMoney(value, debt.currency);
    const account = ctx.accountsById.get(debt.accountId);
    const due = describeDue(debt, ctx.today);
    const badges = getDebtBadges(debt, ctx.today, ctx.accountsById).map((item) => `<span class="cr-badge cr-badge--${item.tone}">${escapeHtml(item.text)}</span>`).join("");
    const where = !debt.tracked ? "Деньги на аккаунтах не учитываются" : account ? `${escapeHtml(account.icon)} ${escapeHtml(account.name)}` : "Аккаунт не найден";

    return `
        <p class="cr-detail__badges">${badges}</p>
        <dl class="cr-facts">
            ${fact("Остаток долга", money(debt.balanceMinor))}
            ${fact("Сумма долга", money(debt.principalMinor))}
            ${fact("Возвращено", `${money(debt.repaidMinor)}<span class="cr-facts__sub">${getRepaidPercent(debt)} %</span>`)}
            ${fact("Дата", escapeHtml(formatDayLong(debt.startDate)))}
            ${fact("Срок возврата", debt.dueDate ? `${escapeHtml(formatDayLong(debt.dueDate))}${due ? `<span class="cr-facts__sub">${escapeHtml(due)}</span>` : ""}` : "Без срока")}
            ${fact("Аккаунт", where)}
        </dl>
        ${debt.note ? `<p class="field__hint">${escapeHtml(debt.note)}</p>` : ""}`;
}

function renderActions(debt, hasPayments) {
    const active = debt.status === "active" && !debt.archived;
    const buttons = [];
    if (active) buttons.push(`<button type="button" class="btn btn--primary" data-act="repay">${escapeHtml(repayActionTitle(debt.direction))}</button>`);
    buttons.push(`<button type="button" class="btn btn--secondary" data-act="edit">Изменить</button>`);
    if (hasPayments) buttons.push(`<button type="button" class="btn btn--secondary" data-act="undo">Отменить последнее погашение</button>`);
    else buttons.push(`<button type="button" class="btn btn--secondary" data-act="cancel">Отменить долг</button>`);
    buttons.push(debt.archived
        ? `<button type="button" class="btn btn--secondary" data-act="restore">Вернуть из архива</button>`
        : `<button type="button" class="btn btn--secondary" data-act="archive">В архив</button>`);
    return buttons.join("");
}

function renderHistory(debt, payments) {
    if (!payments.length) return `<p class="field__hint">Погашений пока не было.</p>`;
    const money = (value) => formatMoney(value, debt.currency);
    return `<ul class="cr-history">${[...payments].reverse().map((payment) => `
        <li class="cr-history__item">
            <span class="cr-history__date">${escapeHtml(formatDayLong(payment.date))}</span>
            <span class="cr-history__title">${escapeHtml(debt.direction === "lent" ? "Мне вернули" : "Я вернул")}</span>
            <span class="cr-history__amount num">${money(payment.amountMinor)}</span>
        </li>`).join("")}</ul>`;
}

/* ==============================
   #Окно
   ============================== */
/**
 * debtId — какой долг показать. ctx: { getDebt(id), getAccountsById(), subscribeDebts(fn), subscribePayments(id, fn, onError) }.
 * handlers: { onRepay, onEdit, onUndo(lastPayment, debt), onCancel, onArchive, onRestore } — получают долг.
 */
export function openDebtDetail({ debtId, ctx, handlers }) {
    const stops = [];
    let payments = [];

    const bodyHtml = `
        <div class="cr-detail">
            <div data-slot="facts"></div>
            <div class="cr-detail__actions" data-slot="actions"></div>
            <section class="cr-section" aria-labelledby="cr-history-title">
                <h3 class="cr-section__title" id="cr-history-title">История погашений</h3>
                <div data-slot="history"></div>
            </section>
        </div>`;

    return openModal({
        title: ctx.getDebt(debtId)?.person ?? "Долг",
        size: "m",
        bodyHtml,
        onClose: () => stops.forEach((stop) => stop()),
        onMount: (dialog, close) => {
            const slot = (name) => dialog.querySelector(`[data-slot="${name}"]`);

            const render = () => {
                const debt = ctx.getDebt(debtId);
                if (!debt) { close(); return; }
                dialog.querySelector(".modal__title").textContent = debt.person;   // имя могли изменить, пока окно открыто
                slot("facts").innerHTML = renderFacts(debt, { accountsById: ctx.getAccountsById(), today: todayString() });
                slot("actions").innerHTML = renderActions(debt, Boolean(debt.lastPaymentId));
                slot("history").innerHTML = renderHistory(debt, payments);
            };

            dialog.addEventListener("click", (event) => {
                const target = event.target.closest("[data-act]");
                const debt = ctx.getDebt(debtId);
                if (!target || !debt) return;
                switch (target.dataset.act) {
                    case "repay": handlers.onRepay(debt); break;
                    case "edit": handlers.onEdit(debt); break;
                    case "undo": handlers.onUndo(payments.at(-1) ?? null, debt); break;
                    case "cancel": handlers.onCancel(debt); break;
                    case "archive": handlers.onArchive(debt); break;
                    case "restore": handlers.onRestore(debt); break;
                }
            });

            stops.push(ctx.subscribeDebts(render));
            stops.push(ctx.subscribePayments(debtId, (list) => { payments = list; render(); }, (error) => console.error("[debts]", error)));
            render();
        }
    });
}
