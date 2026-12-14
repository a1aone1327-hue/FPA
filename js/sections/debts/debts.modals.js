/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Кредиты и долги»: окна создания и правки кредита, внесения платежа и досрочного погашения.
 * Окна не обращаются к базе: действие приходит из debts.js (onSubmit). Расчёты в подсказках берутся из
 * services/credits.model.js, те же функции использует сервис при записи.
 *
 * Экспортирует: openCreditForm, openPayForm, openEarlyForm, а также общие помощники форм раздела:
 * renderOptions, field, showErrors, bindSubmit, hintLine (ими пользуются и формы долгов, people.modals.js).
 * Зависит от: core/ui.js, utils/*, services/credits.model.js, debts.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { openModal } from "../../core/ui.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney, minorToInput, parseMoneyToMinor } from "../../utils/money.js";
import { isValidDateString } from "../../utils/dates.js";
import {
    NAME_MAX, NOTE_MAX, PAYMENT_TYPES, TERM_MAX, buildSchedule, canEditTerms, formatRate, initialState, parseRateToBp,
    simulateEarly, summarizeSchedule, validateCreditDraft
} from "../../services/credits.model.js";
import { MODES, formatTerm, getAccountOptions, getCategoryOptions, getPaymentAccountOptions } from "./debts.logic.js";

/* ==============================
   #Вспомогательные
   ============================== */
export function renderOptions(options, selected, { placeholder = "" } = {}) {
    const first = placeholder ? `<option value="">${escapeHtml(placeholder)}</option>` : "";
    return first + options.map((option) =>
        `<option value="${escapeHtml(option.id)}" ${option.id === selected ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("");
}

export function field({ name, label, control, hint = "" }) {
    return `
        <div class="field" data-field="${name}">
            <label class="field__label" for="cr-${name}">${label}</label>
            ${control}
            ${hint ? `<p class="field__hint">${hint}</p>` : ""}
            <p class="field__error" data-error="${name}" hidden></p>
        </div>`;
}

export function showErrors(form, errors) {
    form.querySelectorAll("[data-error]").forEach((element) => {
        const message = errors[element.dataset.error] || "";
        element.textContent = message;
        element.hidden = !message;
        const control = form.elements[element.dataset.error];
        if (control?.setAttribute) {
            if (message) control.setAttribute("aria-invalid", "true");
            else control.removeAttribute("aria-invalid");
        }
    });
    form.querySelector('[aria-invalid="true"]')?.focus();
}

/** Общая отправка: блокирует кнопку на время записи (повторный клик не создаёт второй платёж) и показывает ошибку. */
export function bindSubmit(form, { onSubmit, close, collect }) {
    const alertSlot = form.querySelector('[data-slot="alert"]');
    const submit = form.querySelector('[type="submit"]');
    let busy = false;

    form.addEventListener("input", (event) => {
        // Как только человек начал исправлять поле, ошибка под ним больше не нужна.
        const message = form.querySelector(`[data-error="${event.target.name}"]`);
        if (message && !message.hidden) {
            message.hidden = true;
            event.target.removeAttribute("aria-invalid");
        }
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy) return;
        const { errors, value } = collect();
        showErrors(form, errors);
        if (Object.keys(errors).length) return;

        busy = true;
        submit.disabled = true;
        submit.setAttribute("aria-busy", "true");
        alertSlot.innerHTML = "";
        try {
            await onSubmit(value);
            close();
        } catch (error) {
            busy = false;
            submit.disabled = false;
            submit.removeAttribute("aria-busy");
            alertSlot.innerHTML = `<div class="alert alert--error" role="alert">${escapeHtml(error?.userMessage || "Не удалось сохранить. Попробуйте ещё раз.")}</div>`;
        }
    });
}

export const hintLine = (text) => `<p class="field__hint">${escapeHtml(text)}</p>`;

/* ==============================
   #Окно «Кредит» (создание и правка)
   ============================== */
/**
 * item — редактируемый кредит (или null). accounts — все аккаунты; categoriesById — Map;
 * getCategoryTree(type) — дерево действующих категорий вида; today — «ГГГГ-ММ-ДД»;
 * onSubmit(draft) — async, бросает ошибку с userMessage.
 */
export function openCreditForm({ item = null, accounts, categoriesById, getCategoryTree, today, onSubmit }) {
    const editing = Boolean(item);
    const locked = editing && !canEditTerms(item);
    const accountOptions = getAccountOptions(accounts, { keepId: item?.accountId, currency: item?.currency });
    const values = item
        ? { name: item.name, note: item.note, principal: minorToInput(item.principalMinor), rate: formatRate(item.rateBp), termMonths: String(item.termMonths),
            paymentType: item.paymentType, firstPaymentDate: item.firstPaymentDate, alreadyPaid: "0", accountId: item.accountId, categoryId: item.categoryId }
        : { name: "", note: "", principal: "", rate: "", termMonths: "", paymentType: "annuity", firstPaymentDate: today, alreadyPaid: "0",
            accountId: accountOptions[0]?.id ?? "", categoryId: "" };
    const lock = locked ? "disabled" : "";
    const paymentTypeOptions = PAYMENT_TYPES.map((type) =>
        `<option value="${type.id}" ${type.id === values.paymentType ? "selected" : ""}>${type.title} — ${type.hint.toLowerCase()}</option>`).join("");

    const bodyHtml = `
        <form class="cr-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            ${locked ? `<div class="alert alert--info" role="status">После первого платежа условия кредита не меняются. Можно изменить название, комментарий, аккаунт и категорию.</div>` : ""}
            ${field({ name: "name", label: "Название", control: `<input class="input" id="cr-name" name="name" type="text" maxlength="${NAME_MAX}" autocomplete="off" placeholder="Например, автокредит" value="${escapeHtml(values.name)}">` })}
            ${field({ name: "principal", label: "Сумма кредита", control: `<input class="input input--amount num" id="cr-principal" name="principal" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${escapeHtml(values.principal)}" ${lock}>` })}
            ${field({ name: "rate", label: "Ставка, % годовых", control: `<input class="input num" id="cr-rate" name="rate" type="text" inputmode="decimal" autocomplete="off" placeholder="Например, 12,5" value="${escapeHtml(values.rate)}" ${lock}>` })}
            ${field({ name: "termMonths", label: "Срок, месяцев", control: `<input class="input num" id="cr-termMonths" name="termMonths" type="number" inputmode="numeric" min="1" max="${TERM_MAX}" step="1" value="${escapeHtml(values.termMonths)}" ${lock}>` })}
            ${field({ name: "paymentType", label: "Тип платежа", control: `<select class="input" id="cr-paymentType" name="paymentType" ${lock}>${paymentTypeOptions}</select>` })}
            ${field({ name: "firstPaymentDate", label: "Дата первого платежа", control: `<input class="input" id="cr-firstPaymentDate" name="firstPaymentDate" type="date" value="${escapeHtml(values.firstPaymentDate)}" ${lock}>`,
                hint: "Следующие платежи — в этот же день каждого месяца (в коротком месяце — в последний день)." })}
            ${editing ? "" : field({ name: "alreadyPaid", label: "Уже внесено платежей", control: `<input class="input num" id="cr-alreadyPaid" name="alreadyPaid" type="number" inputmode="numeric" min="0" step="1" value="${escapeHtml(values.alreadyPaid)}">`,
                hint: "Если вы уже платите по этому кредиту. Остаток и срок посчитаем сами; операции за эти платежи не создаются." })}
            ${field({ name: "accountId", label: "Платить с аккаунта", control: `<select class="input" id="cr-accountId" name="accountId">${renderOptions(accountOptions, values.accountId, { placeholder: "Выберите аккаунт" })}</select>` })}
            ${field({ name: "categoryId", label: "Категория платежей", control: `<select class="input" id="cr-categoryId" name="categoryId"></select>` })}
            ${field({ name: "note", label: "Комментарий", control: `<input class="input" id="cr-note" name="note" type="text" maxlength="${NOTE_MAX}" autocomplete="off" value="${escapeHtml(values.note)}">`, hint: "Необязательно." })}
            <div class="cr-hints" data-slot="hints" aria-live="polite"></div>
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>${editing ? "Сохранить" : "Добавить кредит"}</span></button>
            </div>
        </form>`;

    return openModal({
        title: editing ? "Изменить кредит" : "Новый кредит",
        bodyHtml,
        onMount: (dialog, close) => {
            const form = dialog.querySelector("form");
            const hints = form.querySelector('[data-slot="hints"]');
            const categorySelect = form.elements.categoryId;
            const keepCategory = item ? categoriesById.get(item.categoryId) : null;
            categorySelect.innerHTML = renderOptions(getCategoryOptions(getCategoryTree("debt"), keepCategory), values.categoryId, { placeholder: "Выберите категорию" });
            if (!categorySelect.value) categorySelect.selectedIndex = Math.min(1, categorySelect.options.length - 1);   // первая категория вида «кредиты и долги»

            const read = () => {
                const principal = parseMoneyToMinor(form.elements.principal.value);
                const termRaw = String(form.elements.termMonths.value).trim();
                const paidRaw = editing ? "0" : String(form.elements.alreadyPaid.value).trim() || "0";
                return {
                    principal,
                    draft: {
                        name: String(form.elements.name.value).replace(/\s+/g, " ").trim(),
                        note: form.elements.note.value.trim(),
                        principalMinor: principal.ok ? principal.value : null,
                        rateBp: parseRateToBp(form.elements.rate.value),
                        termMonths: /^\d+$/.test(termRaw) ? Number(termRaw) : null,
                        paymentType: form.elements.paymentType.value,
                        firstPaymentDate: form.elements.firstPaymentDate.value,
                        alreadyPaid: /^\d+$/.test(paidRaw) ? Number(paidRaw) : -1,
                        accountId: form.elements.accountId.value,
                        categoryId: categorySelect.value
                    }
                };
            };

            // Подсказка внизу: платёж, переплата и остаток. Считается теми же функциями, что и сервис при записи.
            const syncHints = () => {
                const { draft } = read();
                const termsOk = draft.principalMinor && draft.rateBp !== null && draft.termMonths >= 1 && draft.termMonths <= TERM_MAX && draft.principalMinor >= draft.termMonths && draft.alreadyPaid >= 0 && draft.alreadyPaid < draft.termMonths;
                if (locked || !termsOk) { hints.innerHTML = ""; return; }
                const currency = accounts.find((account) => account.id === draft.accountId)?.currency ?? "RUB";
                const state = initialState(draft, draft.alreadyPaid);
                const summary = summarizeSchedule(buildSchedule({ ...draft, ...state }));
                const lines = [draft.paymentType === "annuity"
                    ? `Платёж каждый месяц: ${formatMoney(summary.firstPaymentMinor, currency)}.`
                    : `Первый платёж ${formatMoney(summary.firstPaymentMinor, currency)}, последний ${formatMoney(summary.lastPaymentMinor, currency)}.`];
                lines.push(`Проценты за оставшийся срок: ${formatMoney(summary.totalInterestMinor, currency)}. Всего выплатить: ${formatMoney(summary.totalPaymentMinor, currency)}.`);
                if (draft.alreadyPaid > 0) lines.push(`Остаток долга сейчас: ${formatMoney(state.balanceMinor, currency)}, осталось платежей: ${state.termLeft} (${formatTerm(state.termLeft)}).`);
                hints.innerHTML = lines.map(hintLine).join("");
            };
            form.addEventListener("input", syncHints);
            form.addEventListener("change", syncHints);

            bindSubmit(form, {
                close,
                onSubmit,
                collect: () => {
                    const { principal, draft } = read();
                    const errors = validateCreditDraft(draft, { accounts, categoriesById, today, editing: item });
                    if (!locked) {
                        if (!principal.ok) errors.principal = principal.error;
                        if (draft.rateBp === null) errors.rate = "Введите ставку, например 12,5.";
                        if (draft.termMonths === null) errors.termMonths = `Срок — от 1 до ${TERM_MAX} месяцев.`;
                    }
                    return { errors, value: draft };
                }
            });
            if (!accountOptions.length) {
                form.querySelector('[data-slot="alert"]').innerHTML = `<div class="alert alert--info" role="status">Нет подходящего аккаунта. Создайте аккаунт в разделе «Операции» — кнопка «Аккаунты».</div>`;
            }
            syncHints();
            form.elements.name.focus();
        }
    });
}

/* ==============================
   #Окно «Внести платёж»
   ============================== */
/** Платёж по графику: сумма и разбивка берутся из графика и не правятся. onSubmit({ date, accountId }). */
export function openPayForm({ credit, accounts, today, onSubmit }) {
    const [row] = buildSchedule(credit);
    const accountOptions = getPaymentAccountOptions(accounts, credit);
    const number = credit.paymentsMade + 1;
    const bodyHtml = `
        <form class="cr-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            <dl class="cr-facts">
                <div><dt>Платёж № ${number}</dt><dd class="num">${formatMoney(row.paymentMinor, credit.currency)}</dd></div>
                <div><dt>Основной долг</dt><dd class="num">${formatMoney(row.principalMinor, credit.currency)}</dd></div>
                <div><dt>Проценты</dt><dd class="num">${formatMoney(row.interestMinor, credit.currency)}</dd></div>
                <div><dt>Остаток после платежа</dt><dd class="num">${formatMoney(row.balanceAfterMinor, credit.currency)}</dd></div>
            </dl>
            ${field({ name: "date", label: "Дата платежа", control: `<input class="input" id="cr-date" name="date" type="date" max="${today}" value="${today}">` })}
            ${field({ name: "accountId", label: "С аккаунта", control: `<select class="input" id="cr-accountId" name="accountId">${renderOptions(accountOptions, accountOptions[0]?.id ?? "", { placeholder: "Выберите аккаунт" })}</select>`,
                hint: "Появится операция-расход, остаток аккаунта уменьшится." })}
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>Внести платёж</span></button>
            </div>
        </form>`;

    return openModal({
        title: credit.name,
        size: "s",
        bodyHtml,
        onMount: (dialog, close) => {
            const form = dialog.querySelector("form");
            bindSubmit(form, {
                close,
                onSubmit,
                collect: () => {
                    const value = { date: form.elements.date.value, accountId: form.elements.accountId.value };
                    const errors = {};
                    if (!isValidDateString(value.date)) errors.date = "Выберите дату.";
                    else if (value.date > today) errors.date = "Платёж не может быть в будущем.";
                    if (!accountOptions.some((option) => option.id === value.accountId)) errors.accountId = "Выберите аккаунт.";
                    return { errors, value };
                }
            });
            if (!accountOptions.length) {
                form.querySelector('[data-slot="alert"]').innerHTML = `<div class="alert alert--error" role="alert">Нет подходящего аккаунта в валюте кредита. Верните аккаунт из архива или создайте новый.</div>`;
            }
            form.elements.accountId.focus();
        }
    });
}

/* ==============================
   #Окно «Досрочное погашение»
   ============================== */
/** onSubmit({ date, accountId, amountMinor, mode }). */
export function openEarlyForm({ credit, accounts, today, onSubmit }) {
    const accountOptions = getPaymentAccountOptions(accounts, credit);
    const modeOptions = MODES.map((mode, index) => `<option value="${mode.id}" ${index === 0 ? "selected" : ""}>${mode.title} — ${mode.hint.toLowerCase()}</option>`).join("");
    const bodyHtml = `
        <form class="cr-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            <p class="modal__text">Остаток долга: <strong class="num">${formatMoney(credit.balanceMinor, credit.currency)}</strong>. Сумма уменьшит основной долг сразу; проценты за неполный период не начисляются.</p>
            ${field({ name: "amount", label: "Сумма досрочного платежа", control: `<div class="cr-inline"><input class="input input--amount num" id="cr-amount" name="amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0"><button type="button" class="btn btn--secondary" data-fill-all>Всё</button></div>` })}
            ${field({ name: "mode", label: "Что изменить", control: `<select class="input" id="cr-mode" name="mode">${modeOptions}</select>` })}
            ${field({ name: "date", label: "Дата платежа", control: `<input class="input" id="cr-date" name="date" type="date" max="${today}" value="${today}">` })}
            ${field({ name: "accountId", label: "С аккаунта", control: `<select class="input" id="cr-accountId" name="accountId">${renderOptions(accountOptions, accountOptions[0]?.id ?? "", { placeholder: "Выберите аккаунт" })}</select>` })}
            <div class="cr-hints" data-slot="hints" aria-live="polite"></div>
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>Погасить досрочно</span></button>
            </div>
        </form>`;

    return openModal({
        title: `Досрочное погашение: ${credit.name}`,
        bodyHtml,
        onMount: (dialog, close) => {
            const form = dialog.querySelector("form");
            const hints = form.querySelector('[data-slot="hints"]');
            const amountOf = () => parseMoneyToMinor(form.elements.amount.value);

            // Что получится: считается теми же функциями, что и сервис при записи. Ничего не сохраняется.
            const syncHints = () => {
                const amount = amountOf();
                if (!amount.ok || amount.value <= 0 || amount.value > credit.balanceMinor) { hints.innerHTML = ""; return; }
                const result = simulateEarly(credit, amount.value, form.elements.mode.value);
                const lines = [];
                if (result.closes) lines.push("Кредит будет полностью погашен.");
                else {
                    lines.push(`Новый платёж: ${formatMoney(result.installmentMinor, credit.currency)}, платежей останется: ${result.rows.length}.`);
                    if (result.months > 0) lines.push(`Срок станет короче на ${result.months} мес.`);
                }
                lines.push(`Экономия на процентах: ${formatMoney(result.interestMinor, credit.currency)}.`);
                hints.innerHTML = lines.map(hintLine).join("");
            };
            form.addEventListener("input", syncHints);
            form.addEventListener("change", syncHints);
            form.querySelector("[data-fill-all]").addEventListener("click", () => {
                form.elements.amount.value = minorToInput(credit.balanceMinor);
                syncHints();
            });

            bindSubmit(form, {
                close,
                onSubmit,
                collect: () => {
                    const amount = amountOf();
                    const value = { amountMinor: amount.ok ? amount.value : null, mode: form.elements.mode.value, date: form.elements.date.value, accountId: form.elements.accountId.value };
                    const errors = {};
                    if (!amount.ok || value.amountMinor <= 0) errors.amount = amount.ok ? "Введите сумму больше нуля." : amount.error;
                    else if (value.amountMinor > credit.balanceMinor) errors.amount = "Сумма больше остатка долга.";
                    if (!isValidDateString(value.date)) errors.date = "Выберите дату.";
                    else if (value.date > today) errors.date = "Платёж не может быть в будущем.";
                    if (!accountOptions.some((option) => option.id === value.accountId)) errors.accountId = "Выберите аккаунт.";
                    return { errors, value };
                }
            });
            form.elements.amount.focus();
        }
    });
}
