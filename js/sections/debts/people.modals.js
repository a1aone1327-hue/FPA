/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Кредиты и долги», вкладка «Долги»: окна создания и правки долга и внесения погашения.
 * Окна не обращаются к базе: действие приходит из debts.js (onSubmit).
 *
 * Экспортирует: openDebtForm, openRepayForm.
 * Зависит от: core/ui.js, utils/*, services/debts.model.js, debts.modals.js (общие помощники форм), people.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { openModal } from "../../core/ui.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney, minorToInput, parseMoneyToMinor } from "../../utils/money.js";
import { isValidDateString } from "../../utils/dates.js";
import { DIRECTIONS, NOTE_MAX, PERSON_MAX, validateDebtDraft } from "../../services/debts.model.js";
import { bindSubmit, field, hintLine, renderOptions } from "./debts.modals.js";
import { getAccountOptions } from "./debts.logic.js";
import { getRepayAccountOptions, repayActionTitle } from "./people.logic.js";

/* ==============================
   #Окно «Долг» (создание и правка)
   ============================== */
/**
 * item — редактируемый долг (или null). accounts — все аккаунты; today — «ГГГГ-ММ-ДД»;
 * onSubmit(draft) — async, бросает ошибку с userMessage.
 */
export function openDebtForm({ item = null, accounts, today, onSubmit }) {
    const editing = Boolean(item);
    const accountOptions = getAccountOptions(accounts, { keepId: item?.accountId });
    const values = item
        ? { direction: item.direction, person: item.person, note: item.note, principal: minorToInput(item.principalMinor), startDate: item.startDate,
            dueDate: item.dueDate ?? "", tracked: item.tracked, accountId: item.accountId ?? "" }
        : { direction: "lent", person: "", note: "", principal: "", startDate: today, dueDate: "", tracked: true, accountId: accountOptions[0]?.id ?? "" };
    const lock = editing ? "disabled" : "";

    const directionRadios = DIRECTIONS.map((direction) => `
        <label class="tabs__tab cr-direction${direction.id === values.direction ? " is-selected" : ""}">
            <input type="radio" class="sr-only" name="direction" value="${direction.id}" ${direction.id === values.direction ? "checked" : ""} ${lock}>
            <span>${direction.title}</span>
        </label>`).join("");

    const bodyHtml = `
        <form class="cr-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            ${editing ? `<div class="alert alert--info" role="status">Сумма, дата и учёт денег после создания не меняются. Можно изменить имя, комментарий и срок возврата. Если ошиблись в сумме, отмените долг (пока нет погашений) и создайте заново.</div>` : ""}
            <fieldset class="field fieldset" data-field="direction"><legend class="field__label">Что произошло</legend>
                <div class="tabs cr-directions" role="radiogroup" aria-label="Что произошло">${directionRadios}</div>
                <p class="field__error" data-error="direction" hidden></p>
            </fieldset>
            ${field({ name: "person", label: `<span data-person-label></span>`, control: `<input class="input" id="cr-person" name="person" type="text" maxlength="${PERSON_MAX}" autocomplete="off" value="${escapeHtml(values.person)}">` })}
            ${field({ name: "principal", label: "Сумма", control: `<input class="input input--amount num" id="cr-principal" name="principal" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${escapeHtml(values.principal)}" ${lock}>` })}
            ${field({ name: "startDate", label: "Дата", control: `<input class="input" id="cr-startDate" name="startDate" type="date" max="${today}" value="${escapeHtml(values.startDate)}" ${lock}>` })}
            ${field({ name: "dueDate", label: "Вернуть до", control: `<input class="input" id="cr-dueDate" name="dueDate" type="date" value="${escapeHtml(values.dueDate)}">`, hint: "Необязательно. Если срок прошёл, а долг не закрыт, он будет отмечен как просроченный." })}
            <div class="field" data-field="tracked">
                <label class="cr-check"><input type="checkbox" name="tracked" ${values.tracked ? "checked" : ""} ${lock}><span>Учитывать деньги на аккаунте</span></label>
                <p class="field__hint" data-tracked-hint></p>
            </div>
            <div data-group="account" ${values.tracked ? "" : "hidden"}>
                ${field({ name: "accountId", label: "Аккаунт", control: `<select class="input" id="cr-accountId" name="accountId" ${lock}>${renderOptions(accountOptions, values.accountId, { placeholder: "Выберите аккаунт" })}</select>` })}
            </div>
            ${field({ name: "note", label: "Комментарий", control: `<input class="input" id="cr-note" name="note" type="text" maxlength="${NOTE_MAX}" autocomplete="off" value="${escapeHtml(values.note)}">`, hint: "Необязательно." })}
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>${editing ? "Сохранить" : "Добавить долг"}</span></button>
            </div>
        </form>`;

    return openModal({
        title: editing ? "Изменить долг" : "Новый долг",
        bodyHtml,
        onMount: (dialog, close) => {
            const form = dialog.querySelector("form");
            const direction = () => form.elements.direction.value;

            const read = () => {
                const principal = parseMoneyToMinor(form.elements.principal.value);
                return {
                    principal,
                    draft: {
                        direction: direction(),
                        person: String(form.elements.person.value).replace(/\s+/g, " ").trim(),
                        note: form.elements.note.value.trim(),
                        principalMinor: principal.ok ? principal.value : null,
                        startDate: form.elements.startDate.value,
                        dueDate: form.elements.dueDate.value || null,
                        tracked: form.elements.tracked.checked,
                        accountId: form.elements.accountId.value
                    }
                };
            };

            // Подписи зависят от стороны долга и от того, учитываются ли деньги на аккаунте.
            const sync = () => {
                const lent = direction() === "lent";
                dialog.querySelector("[data-person-label]").textContent = DIRECTIONS.find((item2) => item2.id === direction()).personLabel;
                dialog.querySelectorAll(".cr-direction").forEach((label) => label.classList.toggle("is-selected", label.querySelector("input").checked));
                const tracked = form.elements.tracked.checked;
                form.querySelector('[data-group="account"]').hidden = !tracked;
                const { draft } = read();
                const amount = draft.principalMinor ? ` ${formatMoney(draft.principalMinor, accounts.find((a) => a.id === draft.accountId)?.currency ?? "RUB")}` : "";
                form.querySelector("[data-tracked-hint]").textContent = tracked
                    ? (lent ? `С аккаунта спишется${amount || " сумма долга"}: появится операция «Дал в долг». Она не попадёт в ваши расходы.`
                        : `На аккаунт поступит${amount || " сумма долга"}: появится операция «Взял в долг». Она не попадёт в ваши доходы.`)
                    : "Долг уже был и деньги на аккаунтах учитывать не нужно: это просто запись об остатке без операций.";
            };
            form.addEventListener("input", sync);
            form.addEventListener("change", sync);

            bindSubmit(form, {
                close,
                onSubmit,
                collect: () => {
                    const { principal, draft } = read();
                    const errors = validateDebtDraft(draft, { accounts, today, editing: item });
                    if (!editing && !principal.ok) errors.principal = principal.error;
                    return { errors, value: draft };
                }
            });
            if (!editing && !accountOptions.length) {
                form.querySelector('[data-slot="alert"]').innerHTML = `<div class="alert alert--info" role="status">Нет аккаунта для учёта денег. Создайте аккаунт в разделе «Операции» — кнопка «Аккаунты» — или снимите галочку «Учитывать деньги на аккаунте».</div>`;
            }
            sync();
            form.elements.person.focus();
        }
    });
}

/* ==============================
   #Окно «Погашение»
   ============================== */
/** Частичное или полное погашение. onSubmit({ date, accountId, amountMinor }); accountId — только если деньги учитываются. */
export function openRepayForm({ debt, accounts, today, onSubmit }) {
    const accountOptions = debt.tracked ? getRepayAccountOptions(accounts, debt) : [];
    const money = (value) => formatMoney(value, debt.currency);
    const action = repayActionTitle(debt.direction);
    const bodyHtml = `
        <form class="cr-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            <p class="modal__text">${debt.direction === "lent" ? "Вам должен" : "Вы должны"} ${escapeHtml(debt.person)}: <strong class="num">${money(debt.balanceMinor)}</strong>. Можно вернуть часть или всё сразу.</p>
            ${field({ name: "amount", label: "Сумма", control: `<div class="cr-inline"><input class="input input--amount num" id="cr-amount" name="amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0"><button type="button" class="btn btn--secondary" data-fill-all>Всё</button></div>` })}
            ${field({ name: "date", label: "Дата", control: `<input class="input" id="cr-date" name="date" type="date" max="${today}" value="${today}">` })}
            ${debt.tracked ? field({ name: "accountId", label: "Аккаунт", control: `<select class="input" id="cr-accountId" name="accountId">${renderOptions(accountOptions, accountOptions[0]?.id ?? "", { placeholder: "Выберите аккаунт" })}</select>`,
                hint: debt.direction === "lent" ? "Деньги поступят на аккаунт: появится операция." : "Деньги спишутся с аккаунта: появится операция." }) : ""}
            <div class="cr-hints" data-slot="hints" aria-live="polite"></div>
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>${escapeHtml(action)}</span></button>
            </div>
        </form>`;

    return openModal({
        title: `Погашение: ${debt.person}`,
        size: "s",
        bodyHtml,
        onMount: (dialog, close) => {
            const form = dialog.querySelector("form");
            const hints = form.querySelector('[data-slot="hints"]');
            const amountOf = () => parseMoneyToMinor(form.elements.amount.value);

            const syncHints = () => {
                const amount = amountOf();
                if (!amount.ok || amount.value <= 0 || amount.value > debt.balanceMinor) { hints.innerHTML = ""; return; }
                const left = debt.balanceMinor - amount.value;
                hints.innerHTML = hintLine(left === 0 ? "Долг будет полностью закрыт." : `Останется вернуть: ${money(left)}.`);
            };
            form.addEventListener("input", syncHints);
            form.querySelector("[data-fill-all]").addEventListener("click", () => {
                form.elements.amount.value = minorToInput(debt.balanceMinor);
                syncHints();
            });

            bindSubmit(form, {
                close,
                onSubmit,
                collect: () => {
                    const amount = amountOf();
                    const value = {
                        amountMinor: amount.ok ? amount.value : null,
                        date: form.elements.date.value,
                        accountId: debt.tracked ? form.elements.accountId.value : null
                    };
                    const errors = {};
                    if (!amount.ok || value.amountMinor <= 0) errors.amount = amount.ok ? "Введите сумму больше нуля." : amount.error;
                    else if (value.amountMinor > debt.balanceMinor) errors.amount = "Сумма больше остатка долга.";
                    if (!isValidDateString(value.date)) errors.date = "Выберите дату.";
                    else if (value.date > today) errors.date = "Дата не может быть в будущем.";
                    else if (value.date < debt.startDate) errors.date = "Дата не может быть раньше даты долга.";
                    if (debt.tracked && !accountOptions.some((option) => option.id === value.accountId)) errors.accountId = "Выберите аккаунт.";
                    return { errors, value };
                }
            });
            if (debt.tracked && !accountOptions.length) {
                form.querySelector('[data-slot="alert"]').innerHTML = `<div class="alert alert--error" role="alert">Нет подходящего аккаунта в валюте долга. Верните аккаунт из архива или создайте новый.</div>`;
            }
            form.elements.amount.focus();
        }
    });
}
