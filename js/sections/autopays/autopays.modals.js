/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Автоплатежи»: окно создания и правки автоплатежа. Окно не обращается к базе:
 * действие приходит из autopays.js (onSubmit).
 *
 * Экспортирует: openAutopayForm.
 * Зависит от: core/ui.js, utils/*, services/autopays.model.js, autopays.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { openModal } from "../../core/ui.js";
import { escapeHtml } from "../../utils/html.js";
import { minorToInput, parseMoneyToMinor } from "../../utils/money.js";
import { addDays, formatDayLong } from "../../utils/dates.js";
import {
    FREQUENCY_PRESETS, MAX_BACKFILL_DAYS, NAME_MAX, NOTE_MAX, UNITS,
    countBackfill, describeFrequency, previewDates, validateAutopayDraft
} from "../../services/autopays.model.js";
import { getAccountOptions, getCategoryOptions } from "./autopays.logic.js";

/* ==============================
   #Константы
   ============================== */
// Подписи единиц после слова «каждые N»: «каждые 2 недели» собирается из числа и единицы.
const UNIT_LABELS = { day: "дн.", week: "нед.", month: "мес.", year: "г./лет" };

/* ==============================
   #Вспомогательные
   ============================== */
function renderOptions(options, selected, { placeholder = "" } = {}) {
    const first = placeholder ? `<option value="">${escapeHtml(placeholder)}</option>` : "";
    return first + options.map((option) =>
        `<option value="${escapeHtml(option.id)}" ${option.id === selected ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("");
}

function field({ name, label, control, hint = "" }) {
    return `
        <div class="field" data-field="${name}">
            <label class="field__label" for="ap-${name}">${label}</label>
            ${control}
            ${hint ? `<p class="field__hint">${hint}</p>` : ""}
            <p class="field__error" data-error="${name}" hidden></p>
        </div>`;
}

function showErrors(form, errors) {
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

/** Предустановка частоты по правилу: «каждый месяц» — month, иначе «Свой интервал». */
function presetOf(item) {
    if (!item) return "month";
    const preset = FREQUENCY_PRESETS.find((entry) => entry.unit === item.unit && entry.every === item.every);
    return preset ? preset.id : "custom";
}

/* ==============================
   #Окно «Автоплатёж» (создание и правка)
   ============================== */
/**
 * item — редактируемый автоплатёж (или null).
 * accounts — все аккаунты; categoriesById — Map; getCategoryTree(type) — дерево действующих категорий вида;
 * today — «ГГГГ-ММ-ДД»; onSubmit(draft) — async, бросает ошибку с userMessage.
 */
export function openAutopayForm({ item = null, accounts, categoriesById, getCategoryTree, today, onSubmit }) {
    const editing = Boolean(item);
    const accountOptions = getAccountOptions(accounts, { keepId: item?.accountId, currency: item?.currency });
    const values = item
        ? { name: item.name, note: item.note, type: item.type, amount: minorToInput(item.amountMinor), accountId: item.accountId,
            categoryId: item.categoryId, preset: presetOf(item), every: String(item.every), unit: item.unit, startDate: item.startDate, endDate: item.endDate ?? "" }
        : { name: "", note: "", type: "expense", amount: "", accountId: accountOptions[0]?.id ?? "", categoryId: "",
            preset: "month", every: "2", unit: "week", startDate: today, endDate: "" };

    const typeRadios = [{ id: "expense", title: "Расход" }, { id: "income", title: "Доход" }].map((type) => `
        <label class="tabs__tab ap-type${type.id === values.type ? " is-selected" : ""}">
            <input type="radio" class="sr-only" name="type" value="${type.id}" ${type.id === values.type ? "checked" : ""}>
            <span>${type.title}</span>
        </label>`).join("");
    const presetOptions = FREQUENCY_PRESETS.map((preset) =>
        `<option value="${preset.id}" ${preset.id === values.preset ? "selected" : ""}>${preset.title}</option>`).join("");
    const unitOptions = UNITS.map((unit) =>
        `<option value="${unit.id}" ${unit.id === values.unit ? "selected" : ""}>${UNIT_LABELS[unit.id]}</option>`).join("");
    const minStart = editing && item.startDate < addDays(today, -MAX_BACKFILL_DAYS) ? item.startDate : addDays(today, -MAX_BACKFILL_DAYS);

    const bodyHtml = `
        <form class="ap-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            ${field({ name: "name", label: "Название", control: `<input class="input" id="ap-name" name="name" type="text" maxlength="${NAME_MAX}" autocomplete="off" placeholder="Например, аренда" value="${escapeHtml(values.name)}">` })}
            <fieldset class="field fieldset" data-field="type"><legend class="field__label">Вид</legend>
                <div class="tabs ap-types" role="radiogroup" aria-label="Вид автоплатежа">${typeRadios}</div>
                <p class="field__error" data-error="type" hidden></p>
            </fieldset>
            ${field({ name: "amount", label: "Сумма", control: `<input class="input input--amount num" id="ap-amount" name="amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${escapeHtml(values.amount)}">` })}
            ${field({ name: "accountId", label: "Аккаунт", control: `<select class="input" id="ap-accountId" name="accountId">${renderOptions(accountOptions, values.accountId, { placeholder: "Выберите аккаунт" })}</select>` })}
            ${field({ name: "categoryId", label: "Категория", control: `<select class="input" id="ap-categoryId" name="categoryId"></select>` })}
            ${field({ name: "preset", label: "Повторять", control: `<select class="input" id="ap-preset" name="preset">${presetOptions}</select>` })}
            <div class="field" data-field="every" data-group="custom" ${values.preset === "custom" ? "" : "hidden"}>
                <span class="field__label" id="ap-every-label">Каждые</span>
                <div class="ap-every">
                    <input class="input num" id="ap-every" name="every" type="number" inputmode="numeric" min="1" max="365" step="1" aria-labelledby="ap-every-label" value="${escapeHtml(values.every)}">
                    <select class="input" name="unit" aria-label="Единица">${unitOptions}</select>
                </div>
                <p class="field__error" data-error="every" hidden></p>
                <p class="field__error" data-error="unit" hidden></p>
            </div>
            ${field({ name: "startDate", label: editing ? "Первый платёж по графику" : "Первый платёж", control: `<input class="input" id="ap-startDate" name="startDate" type="date" min="${minStart}" value="${escapeHtml(values.startDate)}">`,
                hint: editing ? "Если изменить график, платежи считаются с сегодняшнего дня: прошлое задним числом не создаётся." : "" })}
            ${field({ name: "endDate", label: "Закончить", control: `<input class="input" id="ap-endDate" name="endDate" type="date" value="${escapeHtml(values.endDate)}">`, hint: "Необязательно. Последний платёж — в этот день или раньше." })}
            ${field({ name: "note", label: "Комментарий", control: `<input class="input" id="ap-note" name="note" type="text" maxlength="${NOTE_MAX}" autocomplete="off" value="${escapeHtml(values.note)}">`, hint: "Необязательно. Попадёт в комментарий каждой операции." })}
            <div class="ap-hints" data-slot="hints" aria-live="polite"></div>
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>${editing ? "Сохранить" : "Создать"}</span></button>
            </div>
        </form>`;

    return openModal({
        title: editing ? "Изменить автоплатёж" : "Новый автоплатёж",
        bodyHtml,
        onMount: (dialog, close) => bindForm(dialog, close, { item, values, accounts, accountOptions, categoriesById, getCategoryTree, today, onSubmit })
    });
}

/* ==============================
   #Поведение формы
   ============================== */
function bindForm(dialog, close, { item, values, accounts, accountOptions, categoriesById, getCategoryTree, today, onSubmit }) {
    const form = dialog.querySelector("form");
    const alertSlot = form.querySelector('[data-slot="alert"]');
    const hintsSlot = form.querySelector('[data-slot="hints"]');
    const submit = form.querySelector('[type="submit"]');
    let busy = false;

    const currentType = () => form.elements.type.value;

    /** Частота из формы: либо готовый вариант, либо «каждые N единиц». */
    const readSchedule = () => {
        const preset = FREQUENCY_PRESETS.find((entry) => entry.id === form.elements.preset.value);
        if (preset && preset.unit) return { unit: preset.unit, every: preset.every };
        const raw = String(form.elements.every.value).trim();
        return { unit: form.elements.unit.value, every: /^\d+$/.test(raw) ? Number(raw) : null };
    };

    const readDraft = () => {
        const amount = parseMoneyToMinor(form.elements.amount.value);
        return {
            amount,
            draft: {
                name: String(form.elements.name.value).replace(/\s+/g, " ").trim(),
                note: form.elements.note.value.trim(),
                type: currentType(),
                amountMinor: amount.ok ? amount.value : null,
                accountId: form.elements.accountId.value,
                categoryId: form.elements.categoryId.value,
                ...readSchedule(),
                startDate: form.elements.startDate.value,
                endDate: form.elements.endDate.value || null
            }
        };
    };

    // Категории зависят от вида (расход или доход); при смене вида список собирается заново.
    const syncType = () => {
        const type = currentType();
        const keep = item && item.type === type ? categoriesById.get(item.categoryId) : null;
        const select = form.elements.categoryId;
        const previous = select.value || values.categoryId;
        select.innerHTML = renderOptions(getCategoryOptions(getCategoryTree(type), keep), previous, { placeholder: "Выберите категорию" });
        if (!select.value) select.selectedIndex = 0;
        dialog.querySelectorAll(".ap-type").forEach((label) => label.classList.toggle("is-selected", label.querySelector("input").checked));
    };

    const syncPreset = () => {
        form.querySelector('[data-group="custom"]').hidden = form.elements.preset.value !== "custom";
    };

    // Подсказка внизу: что будет создано сразу и какие платежи дальше. Считается по тем же функциям, что и сервис.
    const syncHints = () => {
        const { draft } = readDraft();
        const lines = [];
        const valid = draft.startDate && draft.unit && draft.every;
        if (valid) {
            const next = previewDates(draft, today, 3);
            if (next.length) lines.push(`${describeFrequency(draft)}. Дальше: ${next.map((date) => formatDayLong(date)).join("; ")}.`);
            else lines.push("По этому графику платежей больше не будет.");
            if (!item) {
                const backfill = countBackfill(draft, today);
                if (backfill > 0) lines.push(`Начало в прошлом: сразу будет создано операций — ${backfill}. Они изменят остаток аккаунта.`);
            }
        }
        hintsSlot.innerHTML = lines.map((line) => `<p class="field__hint">${escapeHtml(line)}</p>`).join("");
    };

    const fail = (error) => {
        busy = false;
        submit.disabled = false;
        submit.removeAttribute("aria-busy");
        alertSlot.innerHTML = `<div class="alert alert--error" role="alert">${escapeHtml(error?.userMessage || "Не удалось сохранить. Попробуйте ещё раз.")}</div>`;
    };

    form.addEventListener("change", (event) => {
        if (event.target.name === "type") syncType();
        if (event.target.name === "preset") syncPreset();
        syncHints();
    });

    form.addEventListener("input", (event) => {
        // Как только человек начал исправлять поле, ошибка под ним больше не нужна.
        const message = form.querySelector(`[data-error="${event.target.name}"]`);
        if (message && !message.hidden) {
            message.hidden = true;
            event.target.removeAttribute("aria-invalid");
        }
        syncHints();
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy) return;
        const { amount, draft } = readDraft();
        const errors = validateAutopayDraft(draft, { accounts, categoriesById, today, editing: item });
        if (!amount.ok) errors.amount = amount.error;
        else if (errors.amount) errors.amount = "Введите сумму больше нуля.";
        showErrors(form, errors);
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

    if (!accountOptions.length) {
        alertSlot.innerHTML = `<div class="alert alert--info" role="status">Нет подходящего аккаунта. Создайте аккаунт в разделе «Операции» — кнопка «Аккаунты».</div>`;
    }
    syncType();
    syncHints();
    form.elements.name.focus();
}
