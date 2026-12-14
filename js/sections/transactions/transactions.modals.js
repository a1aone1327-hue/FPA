/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Операции»: окно добавления и изменения операции.
 * Вид операции (расход, доход, перевод) переключает поля: у перевода два аккаунта и нет категории.
 *
 * Экспортирует: openTransactionForm, openGoalOperationInfo, openCreditOperationInfo, openDebtOperationInfo.
 * Зависит от: core/ui.js, core/icons.js, utils/*, services/transactions.model.js, transactions.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "../../core/icons.js";
import { openModal } from "../../core/ui.js";
import { escapeHtml } from "../../utils/html.js";
import { minorToInput, parseMoneyToMinor } from "../../utils/money.js";
import { NOTE_MAX, TX_TYPES, validateTransaction } from "../../services/transactions.model.js";
import { getAccountOptions, getCategoryOptions } from "./transactions.logic.js";

/* ==============================
   #Вспомогательные
   ============================== */
function renderOptions(options, selected, { placeholder = "" } = {}) {
    const first = placeholder ? `<option value="">${escapeHtml(placeholder)}</option>` : "";
    return first + options.map((option) =>
        `<option value="${escapeHtml(option.id)}" ${option.id === selected ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("");
}

function renderField({ name, label, control, hint = "" }) {
    return `
        <div class="field" data-field="${name}">
            <label class="field__label" for="tx-${name}">${label}</label>
            ${control}
            ${hint ? `<p class="field__hint">${hint}</p>` : ""}
            <p class="field__error" data-error="${name}" hidden></p>
        </div>`;
}

/* ==============================
   #Разметка формы
   ============================== */
function renderForm({ values, accounts, currency, editing }) {
    const accountOptions = getAccountOptions(accounts, editing ? [editing.accountId, editing.fromAccountId, editing.toAccountId].filter(Boolean) : []);
    const typeTabs = TX_TYPES.map((type) => `
        <label class="tabs__tab tx-type">
            <input type="radio" class="sr-only" name="type" value="${type.id}" ${type.id === values.type ? "checked" : ""}>
            <span>${type.title}</span>
        </label>`).join("");

    return `
        <form class="tx-form" novalidate>
            <div class="tabs tx-type-tabs" role="radiogroup" aria-label="Вид операции">${typeTabs}</div>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>

            ${renderField({
                name: "amount",
                label: `Сумма, ${escapeHtml(currency)}`,
                control: `<input class="input input--amount num" id="tx-amount" name="amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${escapeHtml(values.amountText)}">`
            })}
            ${renderField({
                name: "date",
                label: "Дата",
                control: `<input class="input" id="tx-date" name="date" type="date" value="${escapeHtml(values.date)}">`
            })}

            <div data-group="single">
                ${renderField({
                    name: "accountId",
                    label: "Аккаунт",
                    control: `<select class="input" id="tx-accountId" name="accountId">${renderOptions(accountOptions, values.accountId, { placeholder: "Выберите аккаунт" })}</select>`
                })}
                ${renderField({
                    name: "categoryId",
                    label: "Категория",
                    control: `<select class="input" id="tx-categoryId" name="categoryId"></select>`
                })}
            </div>

            <div data-group="transfer" hidden>
                ${renderField({
                    name: "fromAccountId",
                    label: "Откуда",
                    control: `<select class="input" id="tx-fromAccountId" name="fromAccountId">${renderOptions(accountOptions, values.fromAccountId, { placeholder: "Выберите аккаунт" })}</select>`
                })}
                ${renderField({
                    name: "toAccountId",
                    label: "Куда",
                    control: `<select class="input" id="tx-toAccountId" name="toAccountId">${renderOptions(accountOptions, values.toAccountId, { placeholder: "Выберите аккаунт" })}</select>`
                })}
            </div>

            ${renderField({
                name: "note",
                label: "Комментарий",
                control: `<input class="input" id="tx-note" name="note" type="text" maxlength="${NOTE_MAX}" autocomplete="off" value="${escapeHtml(values.note)}">`
            })}
            ${renderField({
                name: "tags",
                label: "Теги",
                control: `<input class="input" id="tx-tags" name="tags" type="text" autocomplete="off" placeholder="например: отпуск, работа" value="${escapeHtml(values.tags)}">`,
                hint: "До пяти, через запятую."
            })}

            <div class="modal__actions tx-form__actions">
                ${editing ? `<button type="button" class="btn btn--secondary tx-form__delete" data-act="delete">${icon("trash", 18)}<span>Удалить</span></button>` : ""}
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>${editing ? "Сохранить" : "Добавить"}</span></button>
            </div>
        </form>`;
}

/* ==============================
   #Основные функции
   ============================== */
/**
 * Открывает окно.
 *   item — редактируемая операция (иначе новая);  defaults — { type, date, accountId };
 *   accounts — все аккаунты;  getCategoryTree(type) — действующие категории вида;
 *   categoriesById — для проверки;  currency — валюта пользователя;
 *   onSubmit(draft) — async, сохраняет; onDelete() — async, удаляет.
 * Ошибка из onSubmit/onDelete с полем userMessage показывается в окне.
 */
export function openTransactionForm({ item = null, defaults, accounts, getCategoryTree, categoriesById, currency, onSubmit, onDelete }) {
    const editing = item;
    const values = editing
        ? {
            type: editing.type,
            amountText: minorToInput(editing.amountMinor),
            date: editing.date,
            accountId: editing.accountId ?? "",
            fromAccountId: editing.fromAccountId ?? "",
            toAccountId: editing.toAccountId ?? "",
            categoryId: editing.categoryId ?? "",
            note: editing.note ?? "",
            tags: (editing.tags ?? []).join(", ")
        }
        : {
            type: defaults.type ?? "expense",
            amountText: "",
            date: defaults.date,
            accountId: defaults.accountId ?? "",
            fromAccountId: defaults.accountId ?? "",
            toAccountId: "",
            categoryId: "",
            note: "",
            tags: ""
        };

    return openModal({
        title: editing ? "Изменить операцию" : "Новая операция",
        bodyHtml: renderForm({ values, accounts, currency, editing }),
        onMount: (dialog, close) => bindForm(dialog, close, { values, accounts, getCategoryTree, categoriesById, editing, onSubmit, onDelete })
    });
}

/* ==============================
   #Операция цели (только просмотр)
   ============================== */
/** Взнос в цель и снятие с цели меняются в разделе «Цели»; здесь — пояснение и переход туда. */
export function openGoalOperationInfo({ goalName, kindTitle, onOpenGoals }) {
    return openModal({
        title: kindTitle,
        size: "s",
        bodyHtml: `
            <p class="modal__text">Это операция по цели «${escapeHtml(goalName)}». Изменить или удалить её можно в разделе «Цели»: там вместе с ней пересчитывается накопленное.</p>
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Закрыть</button>
                <button type="button" class="btn btn--primary" data-open-goals>Открыть «Цели»</button>
            </div>`,
        onMount: (dialog, close) => {
            dialog.querySelector("[data-open-goals]").addEventListener("click", () => {
                close();
                onOpenGoals();
            });
        }
    });
}

/* ==============================
   #Платёж по кредиту (только просмотр)
   ============================== */
/** Платёж по кредиту ведётся в разделе «Кредиты и долги»: там вместе с ним пересчитываются остаток и график. */
export function openCreditOperationInfo({ creditName, onOpenCredits }) {
    return openModal({
        title: "Платёж по кредиту",
        size: "s",
        bodyHtml: `
            <p class="modal__text">Это платёж по кредиту «${escapeHtml(creditName)}». Отменить его можно в разделе «Кредиты и долги»: там вместе с ним возвращаются остаток долга и график платежей. Отменяется последний платёж.</p>
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Закрыть</button>
                <button type="button" class="btn btn--primary" data-open-credits>Открыть «Кредиты и долги»</button>
            </div>`,
        onMount: (dialog, close) => {
            dialog.querySelector("[data-open-credits]").addEventListener("click", () => {
                close();
                onOpenCredits();
            });
        }
    });
}

/* ==============================
   #Операция по долгу (только просмотр)
   ============================== */
/** Операции по долгам между людьми ведутся в разделе «Кредиты и долги»: там вместе с ними пересчитывается остаток долга. */
export function openDebtOperationInfo({ person, onOpenDebts }) {
    return openModal({
        title: "Операция по долгу",
        size: "s",
        bodyHtml: `
            <p class="modal__text">Это операция по долгу: ${escapeHtml(person)}. Изменить её нельзя: так остаток долга всегда сходится с деньгами на аккаунте. Отменить последнее погашение (или весь долг, если погашений не было) можно в разделе «Кредиты и долги», вкладка «Долги».</p>
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Закрыть</button>
                <button type="button" class="btn btn--primary" data-open-debts>Открыть «Кредиты и долги»</button>
            </div>`,
        onMount: (dialog, close) => {
            dialog.querySelector("[data-open-debts]").addEventListener("click", () => {
                close();
                onOpenDebts();
            });
        }
    });
}

/* ==============================
   #Обработчики формы
   ============================== */
function bindForm(dialog, close, { values, accounts, getCategoryTree, categoriesById, editing, onSubmit, onDelete }) {
    const form = dialog.querySelector("form");
    const alertSlot = dialog.querySelector('[data-slot="alert"]');
    const submit = form.querySelector('[type="submit"]');
    let busy = false;

    const currentType = () => form.elements.type.value;

    // Поля зависят от вида: у перевода два аккаунта и нет категории.
    const syncType = () => {
        const type = currentType();
        const transfer = type === "transfer";
        form.querySelector('[data-group="single"]').hidden = transfer;
        form.querySelector('[data-group="transfer"]').hidden = !transfer;
        form.querySelector('[data-group="single"] [data-field="categoryId"]').hidden = transfer;

        if (!transfer) {
            const keep = editing && editing.type === type ? categoriesById.get(editing.categoryId) : null;
            const select = form.elements.categoryId;
            const previous = select.value || values.categoryId;
            select.innerHTML = renderOptions(getCategoryOptions(getCategoryTree(type), keep), previous, { placeholder: "Выберите категорию" });
            if (!select.value) select.selectedIndex = 0;
        }
        dialog.querySelectorAll(".tx-type").forEach((label) => label.classList.toggle("is-selected", label.querySelector("input").checked));
    };

    const showErrors = (errors) => {
        form.querySelectorAll("[data-error]").forEach((element) => {
            const message = errors[element.dataset.error] || "";
            element.textContent = message;
            element.hidden = !message;
            const control = form.elements[element.dataset.error];
            if (control && control.setAttribute) {
                if (message) control.setAttribute("aria-invalid", "true");
                else control.removeAttribute("aria-invalid");
            }
        });
        const firstInvalid = form.querySelector('[aria-invalid="true"]');
        if (firstInvalid) firstInvalid.focus();
    };

    const readDraft = () => {
        const amount = parseMoneyToMinor(form.elements.amount.value);
        return {
            amount,
            draft: {
                type: currentType(),
                amountMinor: amount.ok ? amount.value : null,
                date: form.elements.date.value,
                accountId: form.elements.accountId.value,
                fromAccountId: form.elements.fromAccountId.value,
                toAccountId: form.elements.toAccountId.value,
                categoryId: form.elements.categoryId.value,
                note: form.elements.note.value,
                tags: form.elements.tags.value
            }
        };
    };

    const fail = (error) => {
        busy = false;
        submit.disabled = false;
        submit.removeAttribute("aria-busy");
        alertSlot.innerHTML = `<div class="alert alert--error" role="alert">${escapeHtml(error?.userMessage || "Не удалось сохранить. Попробуйте ещё раз.")}</div>`;
    };

    form.addEventListener("change", (event) => { if (event.target.name === "type") syncType(); });

    form.addEventListener("input", (event) => {
        // Как только человек начал исправлять поле, ошибка под ним больше не нужна.
        const name = event.target.name;
        const message = form.querySelector(`[data-error="${name}"]`);
        if (message && !message.hidden) {
            message.hidden = true;
            event.target.removeAttribute("aria-invalid");
        }
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy) return;

        const { amount, draft } = readDraft();
        const errors = validateTransaction(draft, { accounts, categoriesById, editing });
        if (!amount.ok) errors.amount = amount.error;
        else delete errors.amount;
        showErrors(errors);
        if (Object.keys(errors).length) return;

        busy = true;
        submit.disabled = true;
        submit.setAttribute("aria-busy", "true");
        alertSlot.innerHTML = "";
        try {
            await onSubmit(draft);
            close();
        } catch (error) {
            fail(error);
        }
    });

    form.querySelector('[data-act="delete"]')?.addEventListener("click", async () => {
        if (busy) return;
        busy = true;
        try {
            const deleted = await onDelete();
            if (deleted) close();
            else busy = false;
        } catch (error) {
            fail(error);
        }
    });

    syncType();
    form.elements.amount.focus();
}
