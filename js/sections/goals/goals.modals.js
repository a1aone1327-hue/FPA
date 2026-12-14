/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Цели»: окна — создание и правка цели, взнос и снятие, окно самой цели
 * (прогресс, план, история). Окна не обращаются к базе: действия приходят из goals.js.
 *
 * Экспортирует: openGoalForm, openMoveForm, openGoalDetail.
 * Зависит от: core/ui.js, utils/*, services/goals.model.js, goals.logic.js, goals.view.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { openModal } from "../../core/ui.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney, minorToInput, parseMoneyToMinor } from "../../utils/money.js";
import { toDateString } from "../../utils/dates.js";
import { GOAL_COLORS, GOAL_ICONS, NAME_MAX, NOTE_MAX, validateGoalDraft, validateMove } from "../../services/goals.model.js";
import { getMoveAccountOptions } from "./goals.logic.js";
import { renderDetail } from "./goals.view.js";

/* ==============================
   #Вспомогательные
   ============================== */
const COLOR_NAMES = [
    "Красный", "Оранжевый", "Жёлтый", "Зелёный", "Бирюзовый", "Синий",
    "Индиго", "Фиолетовый", "Розовый", "Коричневый", "Серый", "Изумрудный"
];

function field({ name, label, control, hint = "" }) {
    return `
        <div class="field" data-field="${name}">
            <label class="field__label" for="goal-${name}">${label}</label>
            ${control}
            ${hint ? `<p class="field__hint">${hint}</p>` : ""}
            <p class="field__error" data-error="${name}" hidden></p>
        </div>`;
}

function picker(name, legend, values, selected, { color = false } = {}) {
    const options = values.map((value, index) => `
        <label class="pick${color ? " pick--color" : ""}">
            <input type="radio" class="sr-only" name="${name}" value="${escapeHtml(value)}" ${color ? `aria-label="${COLOR_NAMES[index]}"` : ""} ${value === selected ? "checked" : ""}>
            <span class="pick__face" ${color ? `style="--chip-color: ${value}"` : ""}>${color ? "" : escapeHtml(value)}</span>
        </label>`).join("");
    return `<fieldset class="field fieldset"><legend class="field__label">${legend}</legend>
        <div class="picker" role="radiogroup">${options}</div>
        <p class="field__error" data-error="${name}" hidden></p></fieldset>`;
}

function showErrors(form, errors) {
    form.querySelectorAll("[data-error]").forEach((element) => {
        const message = errors[element.dataset.error] || "";
        element.textContent = message;
        element.hidden = !message;
        const control = form.elements[element.dataset.error === "target" ? "target" : element.dataset.error];
        if (control?.setAttribute) {
            if (message) control.setAttribute("aria-invalid", "true");
            else control.removeAttribute("aria-invalid");
        }
    });
    form.querySelector('[aria-invalid="true"]')?.focus();
}

/** Общая отправка: блокирует кнопку, показывает ошибку сохранения внутри окна. */
function bindSubmit(form, close, { validate, save }) {
    const submit = form.querySelector('[type="submit"]');
    const alertSlot = form.querySelector('[data-slot="alert"]');
    let busy = false;

    form.addEventListener("input", (event) => {
        const message = form.querySelector(`[data-error="${event.target.name}"]`);
        if (message && !message.hidden) {
            message.hidden = true;
            event.target.removeAttribute("aria-invalid");
        }
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy) return;
        const result = validate();
        showErrors(form, result.errors);
        if (Object.keys(result.errors).length) return;

        busy = true;
        submit.disabled = true;
        submit.setAttribute("aria-busy", "true");
        alertSlot.innerHTML = "";
        try {
            await save(result.value);
            close();
        } catch (error) {
            busy = false;
            submit.disabled = false;
            submit.removeAttribute("aria-busy");
            alertSlot.innerHTML = `<div class="alert alert--error" role="alert">${escapeHtml(error?.userMessage || "Не удалось сохранить. Попробуйте ещё раз.")}</div>`;
        }
    });
}

/* ==============================
   #Окно «Цель» (создание и правка)
   ============================== */
/** item — редактируемая цель (или null); goals — все цели; today; currency; onSubmit(draft) — async. */
export function openGoalForm({ item = null, goals, today, currency, onSubmit }) {
    const editing = Boolean(item);
    const values = item
        ? { name: item.name, note: item.note, target: minorToInput(item.targetMinor), deadline: item.deadline ?? "", icon: item.icon, color: item.color }
        : { name: "", note: "", target: "", deadline: "", icon: GOAL_ICONS[0], color: GOAL_COLORS[5] };

    const bodyHtml = `
        <form class="goal-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            ${field({ name: "name", label: "Название", control: `<input class="input" id="goal-name" name="name" type="text" maxlength="${NAME_MAX}" autocomplete="off" value="${escapeHtml(values.name)}">` })}
            ${field({ name: "note", label: "Описание", control: `<input class="input" id="goal-note" name="note" type="text" maxlength="${NOTE_MAX}" autocomplete="off" value="${escapeHtml(values.note)}">`, hint: "Необязательно." })}
            ${field({ name: "target", label: `Сколько нужно накопить, ${escapeHtml(currency)}`, control: `<input class="input input--amount num" id="goal-target" name="target" type="text" inputmode="decimal" autocomplete="off" value="${escapeHtml(values.target)}">`,
                hint: editing ? "Если уменьшить до накопленного или ниже, цель станет достигнутой." : "" })}
            ${field({ name: "deadline", label: "Срок", control: `<input class="input" id="goal-deadline" name="deadline" type="date" min="${editing && item.deadline && item.deadline < today ? item.deadline : today}" value="${escapeHtml(values.deadline)}">`,
                hint: "Необязательно. Со сроком мы покажем, сколько откладывать в месяц и успеваете ли." })}
            ${picker("icon", "Значок", GOAL_ICONS, values.icon)}
            ${picker("color", "Цвет", GOAL_COLORS, values.color, { color: true })}
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>${editing ? "Сохранить" : "Создать"}</span></button>
            </div>
        </form>`;

    return openModal({
        title: editing ? "Изменить цель" : "Новая цель",
        bodyHtml,
        onMount: (dialog, close) => {
            const form = dialog.querySelector("form");
            bindSubmit(form, close, {
                validate: () => {
                    const target = parseMoneyToMinor(form.elements.target.value);
                    const draft = {
                        name: String(form.elements.name.value).replace(/\s+/g, " ").trim(),
                        note: form.elements.note.value.trim(),
                        targetMinor: target.ok ? target.value : null,
                        deadline: form.elements.deadline.value || null,
                        icon: form.elements.icon.value,
                        color: form.elements.color.value
                    };
                    const errors = validateGoalDraft(draft, goals, { editingId: item?.id ?? null, today, keepDeadline: item?.deadline ?? null });
                    if (!target.ok) errors.target = target.error; else delete errors.target;
                    return { errors, value: draft };
                },
                save: onSubmit
            });
            form.elements.name.focus();
        }
    });
}

/* ==============================
   #Окно «Пополнить» и «Снять»
   ============================== */
/**
 * kind: "in" | "out"; goal; accounts — все аккаунты; accountsById — Map; today;
 * onSubmit({ kind, amountMinor, accountId, date, note }) — async.
 */
export function openMoveForm({ kind, goal, accounts, accountsById, today, onSubmit }) {
    const incoming = kind === "in";
    const options = getMoveAccountOptions(accounts, goal);
    const remaining = goal.targetMinor - goal.savedMinor;
    const quick = incoming ? remaining : goal.savedMinor;
    const accountList = options.map((option, index) =>
        `<option value="${escapeHtml(option.id)}" ${index === 0 ? "selected" : ""}>${escapeHtml(option.label)} — ${formatMoney(option.balanceMinor, goal.currency)}</option>`).join("");

    const bodyHtml = `
        <form class="goal-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            ${field({ name: "accountId", label: incoming ? "С какого аккаунта" : "На какой аккаунт вернуть",
                control: `<select class="input" id="goal-accountId" name="accountId"><option value="">Выберите аккаунт</option>${accountList}</select>` })}
            ${field({ name: "amount", label: `Сумма, ${escapeHtml(goal.currency)}`,
                control: `<input class="input input--amount num" id="goal-amount" name="amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0">`,
                hint: quick > 0 ? `<button type="button" class="link" data-act="fill">${incoming ? "Всё, что осталось до цели" : "Всё накопленное"}: ${formatMoney(quick, goal.currency)}</button>` : "" })}
            ${field({ name: "date", label: "Дата", control: `<input class="input" id="goal-date" name="date" type="date" value="${today}">` })}
            ${field({ name: "note", label: "Комментарий", control: `<input class="input" id="goal-note" name="note" type="text" maxlength="200" autocomplete="off">`, hint: "Необязательно." })}
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>${incoming ? "Пополнить" : "Снять"}</span></button>
            </div>
        </form>`;

    return openModal({
        title: `${incoming ? "Пополнить" : "Снять с цели"}: ${goal.name}`,
        bodyHtml,
        size: "m",
        onMount: (dialog, close) => {
            const form = dialog.querySelector("form");
            if (!options.length) {
                form.querySelector('[data-slot="alert"]').innerHTML = `<div class="alert alert--info" role="status">Нет подходящего аккаунта в валюте цели (${escapeHtml(goal.currency)}). Создайте аккаунт в разделе «Операции» — кнопка «Аккаунты».</div>`;
            }
            form.querySelector('[data-act="fill"]')?.addEventListener("click", () => {
                form.elements.amount.value = minorToInput(quick);
                form.elements.amount.dispatchEvent(new Event("input", { bubbles: true }));
                form.elements.amount.focus();
            });

            bindSubmit(form, close, {
                validate: () => {
                    const amount = parseMoneyToMinor(form.elements.amount.value);
                    const move = {
                        kind,
                        amountMinor: amount.ok ? amount.value : null,
                        accountId: form.elements.accountId.value,
                        date: form.elements.date.value,
                        note: form.elements.note.value.trim()
                    };
                    const errors = validateMove(move, { goal, accountsById });
                    if (!amount.ok) errors.amount = amount.error;
                    return { errors, value: move };
                },
                save: onSubmit
            });
            (options.length ? form.elements.amount : form.elements.accountId).focus();
        }
    });
}

/* ==============================
   #Окно цели
   ============================== */
/**
 * Живое окно цели: перерисовывается при изменении цели, аккаунтов и операций.
 * deps: { getGoal(), getAccountsById(), subscribeGoals(fn), subscribeAccounts(fn), subscribeOperations(onChange, onError),
 *         today(), handlers: { deposit(goal), withdraw(goal), edit(goal), toggleArchive(goal), deleteOperation(id) } }.
 */
export function openGoalDetail(deps) {
    let dialog = null;
    let root = null;
    let operations = null;
    let lastHtml = "";
    const unsubscribers = [];

    const render = () => {
        const goal = deps.getGoal();
        if (!goal || !root) return;
        const createdDate = goal.createdAtMs ? toDateString(new Date(goal.createdAtMs)) : null;
        const html = renderDetail({ goal, operations, today: deps.today(), accountsById: deps.getAccountsById(), createdDate });
        if (html === lastHtml) return;
        lastHtml = html;
        dialog.querySelector(".modal__title").textContent = goal.name;
        root.innerHTML = html;
    };

    return openModal({
        title: deps.getGoal().name,
        size: "l",
        bodyHtml: `<div data-detail></div>`,
        onMount: (element) => {
            dialog = element;
            root = element.querySelector("[data-detail]");

            root.addEventListener("click", (event) => {
                const target = event.target.closest("[data-action]");
                const goal = deps.getGoal();
                if (!target || !goal) return;
                const { handlers } = deps;
                switch (target.dataset.action) {
                    case "deposit": handlers.deposit(goal); break;
                    case "withdraw": handlers.withdraw(goal); break;
                    case "edit-goal": handlers.edit(goal); break;
                    case "toggle-archive": handlers.toggleArchive(goal); break;
                    case "delete-op": handlers.deleteOperation(target.dataset.id); break;
                }
            });

            unsubscribers.push(
                deps.subscribeGoals(render),
                deps.subscribeAccounts(render),
                deps.subscribeOperations((list) => { operations = list; render(); }, () => { operations = []; render(); })
            );
            render();
        },
        onClose: () => unsubscribers.forEach((unsubscribe) => unsubscribe())
    });
}
