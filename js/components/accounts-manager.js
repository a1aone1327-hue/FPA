/* ==============================
   #Описание
   ============================== */
/*
 * Окно «Аккаунты»: список аккаунтов с остатками, добавление, изменение, архив.
 * Общий компонент: его открывают из «Операций», позже — с «Главной».
 * Аккаунт — это место, где лежат деньги (наличные, счёт, накопления). Банковских карт нет.
 *
 * Экспортирует: openAccountsManager({ startWithForm }).
 * Зависит от: core/ui.js, core/store.js, core/icons.js, services/accounts.service.js,
 * services/accounts.model.js, utils/money.js, utils/html.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "../core/icons.js";
import { getState } from "../core/store.js";
import { confirmDialog, openModal, showToast } from "../core/ui.js";
import {
    createAccount,
    getAccountState,
    setAccountArchived,
    subscribeAccounts,
    updateAccount
} from "../services/accounts.service.js";
import {
    ACCOUNT_COLORS,
    ACCOUNT_ICONS,
    NAME_MAX,
    getActiveAccounts,
    getTotalBalance,
    validateAccountDraft
} from "../services/accounts.model.js";
import { formatMoney, minorToInput, parseMoneyToMinor } from "../utils/money.js";
import { escapeHtml } from "../utils/html.js";

/* ==============================
   #Константы
   ============================== */
const COLOR_NAMES = [
    "Красный", "Оранжевый", "Жёлтый", "Зелёный", "Бирюзовый", "Синий",
    "Индиго", "Фиолетовый", "Розовый", "Коричневый", "Серый", "Изумрудный"
];

function getCurrency() {
    return getState().profile?.settings?.currency || "RUB";
}

/* ==============================
   #Разметка
   ============================== */
function renderRow(account) {
    const archived = account.archived;
    const id = escapeHtml(account.id);
    return `
        <li class="acc-row${archived ? " is-inactive" : ""}" style="--chip-color: ${escapeHtml(account.color)}">
            <span class="chip" aria-hidden="true">${escapeHtml(account.icon)}</span>
            <div class="acc-row__text">
                <span class="acc-row__name">${escapeHtml(account.name)}${archived ? ` <span class="badge badge--muted">В архиве</span>` : ""}</span>
                <span class="acc-row__balance num">${formatMoney(account.balanceMinor, account.currency)}</span>
            </div>
            ${archived ? "" : `<button type="button" class="icon-btn" data-act="edit" data-id="${id}" aria-label="Изменить: ${escapeHtml(account.name)}">${icon("edit", 18)}</button>`}
            <button type="button" class="icon-btn" data-act="${archived ? "restore" : "archive"}" data-id="${id}"
                    aria-label="${archived ? "Вернуть из архива" : "В архив"}: ${escapeHtml(account.name)}">${icon(archived ? "restore" : "archive", 18)}</button>
        </li>`;
}

function renderList(accounts, currency) {
    if (!accounts.length) {
        return `
            <div class="empty-state">
                <p class="empty-state__title">Пока нет ни одного аккаунта</p>
                <p class="empty-state__text">Аккаунт — это место, где лежат деньги: наличные, зарплатный счёт, накопления. Операции записываются на аккаунты.</p>
                <button type="button" class="btn btn--primary" data-act="add">${icon("plus", 18)}<span>Добавить аккаунт</span></button>
            </div>`;
    }
    const total = getTotalBalance(accounts, currency);
    const hasActive = getActiveAccounts(accounts).length > 0;
    // Сначала действующие, потом архивные.
    const sorted = [...accounts.filter((a) => !a.archived), ...accounts.filter((a) => a.archived)];
    return `
        <ul class="acc-list">${sorted.map(renderRow).join("")}</ul>
        ${hasActive ? `<p class="acc-total">Всего: <strong class="num">${formatMoney(total, currency)}</strong></p>` : ""}
        <button type="button" class="btn btn--primary btn--block" data-act="add">${icon("plus", 18)}<span>Добавить аккаунт</span></button>`;
}

function renderPicker(name, legend, values, selected, { color = false } = {}) {
    const options = values.map((value, index) => `
        <label class="pick${color ? " pick--color" : ""}">
            <input type="radio" class="sr-only" name="${name}" value="${escapeHtml(value)}"
                   ${color ? `aria-label="${COLOR_NAMES[index]}"` : ""} ${value === selected ? "checked" : ""}>
            <span class="pick__face" ${color ? `style="--chip-color: ${value}"` : ""}>${color ? "" : escapeHtml(value)}</span>
        </label>`).join("");
    return `<fieldset class="field fieldset"><legend class="field__label">${legend}</legend>
        <div class="picker" role="radiogroup">${options}</div>
        <p class="field__error" data-error="${name}" hidden></p></fieldset>`;
}

function renderForm(account, currency) {
    const values = account
        ? { name: account.name, icon: account.icon, color: account.color, balance: minorToInput(account.initialBalanceMinor) }
        : { name: "", icon: ACCOUNT_ICONS[0], color: ACCOUNT_COLORS[5], balance: "0" };
    return `
        <form class="acc-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            <div class="field">
                <label class="field__label" for="acc-name">Название</label>
                <input class="input" id="acc-name" name="name" type="text" maxlength="${NAME_MAX}" autocomplete="off" value="${escapeHtml(values.name)}">
                <p class="field__error" data-error="name" hidden></p>
            </div>
            <div class="field">
                <label class="field__label" for="acc-balance">Начальный остаток, ${escapeHtml(currency)}</label>
                <input class="input num" id="acc-balance" name="balance" type="text" inputmode="decimal" autocomplete="off" value="${escapeHtml(values.balance)}">
                <p class="field__hint">${account ? "Если изменить, текущий остаток сдвинется на разницу. Операции останутся как есть." : "Сколько денег лежит там сейчас. Можно ноль."}</p>
                <p class="field__error" data-error="initialBalance" hidden></p>
            </div>
            ${renderPicker("icon", "Значок", ACCOUNT_ICONS, values.icon)}
            ${renderPicker("color", "Цвет", ACCOUNT_COLORS, values.color, { color: true })}
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-act="back">Назад</button>
                <button type="submit" class="btn btn--primary"><span data-label>${account ? "Сохранить" : "Добавить"}</span></button>
            </div>
        </form>`;
}

/* ==============================
   #Основные функции
   ============================== */
export function openAccountsManager({ startWithForm = false } = {}) {
    let dialog = null;
    let root = null;
    let unsubscribe = null;
    let view = { mode: startWithForm ? "form" : "list", editing: null };
    let busy = false;
    let lastHtml = "";   // если разметка не изменилась, DOM не трогаем (иначе клик во время обновления пропадает)

    const setTitle = (text) => { dialog.querySelector(".modal__title").textContent = text; };

    const render = () => {
        const { list } = getAccountState();
        const currency = getCurrency();
        const html = view.mode === "form" ? renderForm(view.editing, currency) : renderList(list, currency);
        if (html === lastHtml && view.mode === "list") return;
        lastHtml = html;
        setTitle(view.mode === "form" ? (view.editing ? "Изменить аккаунт" : "Новый аккаунт") : "Аккаунты");
        root.innerHTML = html;
        if (view.mode === "form") root.querySelector("#acc-name").focus();
    };

    const showErrors = (form, errors) => {
        form.querySelectorAll("[data-error]").forEach((element) => {
            const message = errors[element.dataset.error] || "";
            element.textContent = message;
            element.hidden = !message;
        });
        const name = form.elements.name;
        if (errors.name) { name.setAttribute("aria-invalid", "true"); name.focus(); } else name.removeAttribute("aria-invalid");
    };

    const submitForm = async (form) => {
        const balance = parseMoneyToMinor(form.elements.balance.value, { allowNegative: true, allowZero: true });
        const draft = {
            name: String(form.elements.name.value).replace(/\s+/g, " ").trim(),
            icon: form.elements.icon.value,
            color: form.elements.color.value,
            initialBalanceMinor: balance.ok ? balance.value : NaN
        };
        const errors = validateAccountDraft(draft, getAccountState().list, { editingId: view.editing?.id ?? null });
        if (!balance.ok) errors.initialBalance = balance.error;
        showErrors(form, errors);
        if (Object.keys(errors).length) return;

        busy = true;
        const submit = form.querySelector('[type="submit"]');
        submit.disabled = true;
        submit.setAttribute("aria-busy", "true");
        try {
            if (view.editing) await updateAccount(view.editing, draft);
            else await createAccount(draft, getCurrency());
            showToast(view.editing ? "Изменения сохранены." : "Аккаунт добавлен.", { type: "success" });
            view = { mode: "list", editing: null };
            busy = false;
            render();
        } catch (error) {
            console.error("[accounts]", error);
            busy = false;
            submit.disabled = false;
            submit.removeAttribute("aria-busy");
            const message = error?.code === "permission-denied"
                ? "Нет прав на это действие. Если вы владелец, опубликуйте правила Firestore (файл firestore.rules)."
                : "Не удалось сохранить. Попробуйте ещё раз.";
            form.querySelector('[data-slot="alert"]').innerHTML = `<div class="alert alert--error" role="alert">${escapeHtml(message)}</div>`;
        }
    };

    const archive = async (account, archived) => {
        if (archived) {
            const hasMoney = account.balanceMinor !== 0;
            const confirmed = await confirmDialog({
                title: "Отправить аккаунт в архив?",
                message: `Аккаунт «${account.name}» нельзя будет выбрать в новых операциях, старые операции сохранятся.${hasMoney ? ` На нём остаток ${formatMoney(account.balanceMinor, account.currency)}: он перестанет входить в общую сумму.` : ""} Из архива можно вернуть.`,
                confirmText: "В архив"
            });
            if (!confirmed) return;
        }
        try {
            await setAccountArchived(account, archived);
            showToast(archived ? "Аккаунт в архиве." : "Аккаунт возвращён.", { type: "success" });
        } catch (error) {
            console.error("[accounts]", error);
            showToast("Не удалось сохранить. Попробуйте ещё раз.", { type: "error" });
        }
    };

    openModal({
        title: "Аккаунты",
        bodyHtml: `<div data-accounts-root></div>`,
        onMount: (element) => {
            dialog = element;
            root = element.querySelector("[data-accounts-root]");

            root.addEventListener("click", (event) => {
                const target = event.target.closest("[data-act]");
                if (!target || busy) return;
                const account = getAccountState().byId.get(target.dataset.id);
                switch (target.dataset.act) {
                    case "add": view = { mode: "form", editing: null }; render(); break;
                    case "edit": view = { mode: "form", editing: account }; render(); break;
                    case "back": view = { mode: "list", editing: null }; render(); break;
                    case "archive": archive(account, true); break;
                    case "restore": archive(account, false); break;
                }
            });
            root.addEventListener("submit", (event) => {
                event.preventDefault();
                if (!busy) submitForm(event.target);
            });

            // Остатки меняются, пока окно открыто (например, из другой вкладки), — список обновляем, форму не трогаем.
            unsubscribe = subscribeAccounts(() => { if (view.mode === "list") render(); });
            render();
        },
        onClose: () => unsubscribe?.()
    });
}
