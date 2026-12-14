/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Бюджет»: окна «Лимит по категории» и «Настройки бюджета».
 *
 * Экспортирует: openLimitForm, openSettingsForm.
 * Зависит от: core/ui.js, utils/*, services/budgets.model.js, budget.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "../../core/icons.js";
import { openModal } from "../../core/ui.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney, formatPercent, minorToInput, parseMoneyToMinor, parsePercent } from "../../utils/money.js";
import { validateLimit, validateSettings } from "../../services/budgets.model.js";
import { getLimitCategoryOptions } from "./budget.logic.js";

/* ==============================
   #Вспомогательные
   ============================== */
function field({ name, label, control, hint = "" }) {
    return `
        <div class="field" data-field="${name}">
            <label class="field__label" for="bud-${name}">${label}</label>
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

/** Общая отправка: блокирует кнопку, показывает ошибку сохранения в окне. */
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
   #Окно «Лимит»
   ============================== */
/**
 * Параметры: item — редактируемый лимит (или null); categoryId — категория для нового;
 * tree — действующие категории расходов; limits — текущие лимиты; categoriesById; incomeBasis — доход,
 * от которого считаются проценты; currency; onSubmit(limit) — async.
 */
export function openLimitForm({ item = null, categoryId = "", tree, limits, categoriesById, incomeBasis, currency, onSubmit }) {
    const editing = Boolean(item);
    const keep = editing ? categoriesById.get(item.categoryId) ?? null : null;
    const options = getLimitCategoryOptions(tree, limits.map((limit) => limit.categoryId).filter((id) => id !== item?.categoryId), keep);
    const kind = item?.kind ?? "fixed";
    const selected = item?.categoryId ?? categoryId;
    const amountText = item ? (item.kind === "percent" ? String(item.percent).replace(".", ",") : minorToInput(item.amountMinor)) : "";

    const bodyHtml = `
        <form class="bud-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            ${field({
                name: "categoryId",
                label: "Категория",
                control: `<select class="input" id="bud-categoryId" name="categoryId">
                    <option value="">Выберите категорию</option>
                    ${options.map((option) => `<option value="${escapeHtml(option.id)}" ${option.id === selected ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}
                </select>`,
                hint: "Лимит основной категории считает и расходы её подкатегорий."
            })}
            <div class="tabs bud-kind-tabs" role="radiogroup" aria-label="Вид лимита">
                <label class="tabs__tab bud-kind"><input type="radio" class="sr-only" name="kind" value="fixed" ${kind === "fixed" ? "checked" : ""}><span>Сумма</span></label>
                <label class="tabs__tab bud-kind"><input type="radio" class="sr-only" name="kind" value="percent" ${kind === "percent" ? "checked" : ""}><span>% от дохода</span></label>
            </div>
            ${field({
                name: "amount",
                label: `<span data-amount-label></span>`,
                control: `<input class="input input--amount num" id="bud-amount" name="amount" type="text" inputmode="decimal" autocomplete="off" value="${escapeHtml(amountText)}">`,
                hint: `<span data-amount-hint></span>`
            })}
            <div class="modal__actions">
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>${editing ? "Сохранить" : "Добавить"}</span></button>
            </div>
        </form>`;

    return openModal({
        title: editing ? "Изменить лимит" : "Новый лимит",
        bodyHtml,
        onMount: (dialog, close) => {
            const form = dialog.querySelector("form");
            const label = dialog.querySelector("[data-amount-label]");
            const hint = dialog.querySelector("[data-amount-hint]");
            const currentKind = () => form.elements.kind.value;

            const paint = () => {
                const percent = currentKind() === "percent";
                label.textContent = percent ? "Процент от дохода" : `Сумма, ${currency}`;
                const parsed = percent ? parsePercent(form.elements.amount.value) : null;
                if (percent) {
                    hint.textContent = incomeBasis > 0
                        ? (parsed?.ok ? `Это около ${formatMoney(Math.round(incomeBasis * parsed.value / 100), currency)} при доходе ${formatMoney(incomeBasis, currency)}.` : `Доход, от которого считается: ${formatMoney(incomeBasis, currency)}.`)
                        : "Доход пока неизвестен: задайте «Ожидаемый доход» в настройках или добавьте доходы за месяц.";
                } else {
                    hint.textContent = "Больше нуля.";
                }
            };
            form.addEventListener("input", paint);
            form.addEventListener("change", paint);
            paint();

            bindSubmit(form, close, {
                validate: () => {
                    const percent = currentKind() === "percent";
                    const draft = { categoryId: form.elements.categoryId.value, kind: currentKind() };
                    let amountError = "";
                    if (percent) {
                        const parsed = parsePercent(form.elements.amount.value);
                        if (parsed.ok) draft.percent = parsed.value; else amountError = parsed.error;
                    } else {
                        const parsed = parseMoneyToMinor(form.elements.amount.value);
                        if (parsed.ok) draft.amountMinor = parsed.value; else amountError = parsed.error;
                    }
                    const errors = validateLimit(draft, { limits, categoriesById, editingCategoryId: item?.categoryId ?? null });
                    if (amountError) errors.amount = amountError; else if (errors.amount && !percent) delete errors.amount;
                    return { errors, value: draft };
                },
                save: (draft) => onSubmit(draft)
            });
            form.elements.categoryId.focus();
        }
    });
}

/* ==============================
   #Окно «Настройки бюджета»
   ============================== */
/**
 * budget — текущий бюджет месяца; monthTitle — подпись месяца; currency;
 * onSubmit(settings) — async; onReset() — async, true если сбросили.
 */
export function openSettingsForm({ budget, monthTitle, currency, onSubmit, onReset, canReset }) {
    const money = (value) => (value == null ? "" : minorToInput(value));
    const bodyHtml = `
        <form class="bud-form" novalidate>
            <div class="auth-alert-slot" data-slot="alert" aria-live="polite"></div>
            <p class="bud-form__lead">Бюджет на ${escapeHtml(monthTitle)}. Всё необязательно: оставьте поле пустым, чтобы не задавать.</p>
            ${field({
                name: "totalLimit",
                label: `Общий лимит расходов, ${escapeHtml(currency)}`,
                control: `<input class="input num" id="bud-totalLimit" name="totalLimit" type="text" inputmode="decimal" autocomplete="off" value="${escapeHtml(money(budget.totalLimitMinor))}">`,
                hint: "Если не задан, общим считается сумма лимитов по категориям."
            })}
            ${field({
                name: "reserve",
                label: `Резерв на непредвиденное, ${escapeHtml(currency)}`,
                control: `<input class="input num" id="bud-reserve" name="reserve" type="text" inputmode="decimal" autocomplete="off" value="${escapeHtml(money(budget.reserveMinor))}">`,
                hint: "Входит в общий лимит и не распределяется по категориям."
            })}
            ${field({
                name: "plannedIncome",
                label: `Ожидаемый доход, ${escapeHtml(currency)}`,
                control: `<input class="input num" id="bud-plannedIncome" name="plannedIncome" type="text" inputmode="decimal" autocomplete="off" value="${escapeHtml(money(budget.plannedIncomeMinor))}">`,
                hint: "От него считаются лимиты в процентах. Если не задан, берётся фактический доход месяца."
            })}
            ${field({
                name: "warnPercent",
                label: "Предупреждать, когда потрачено, %",
                control: `<input class="input num" id="bud-warnPercent" name="warnPercent" type="text" inputmode="numeric" autocomplete="off" value="${budget.warnPercent}">`,
                hint: "Порог «Близко к лимиту»: от 1 до 99 процентов лимита."
            })}
            <label class="checkbox"><input type="checkbox" name="rollover" ${budget.rollover ? "checked" : ""}><span>Переносить неизрасходованный остаток прошлого месяца</span></label>
            <div class="modal__actions tx-form__actions">
                ${canReset ? `<button type="button" class="btn btn--secondary tx-form__delete" data-act="reset">${icon("trash", 18)}<span>Сбросить бюджет</span></button>` : ""}
                <button type="button" class="btn btn--secondary" data-modal-close>Отмена</button>
                <button type="submit" class="btn btn--primary"><span data-label>Сохранить</span></button>
            </div>
        </form>`;

    return openModal({
        title: "Настройки бюджета",
        bodyHtml,
        onMount: (dialog, close) => {
            const form = dialog.querySelector("form");

            bindSubmit(form, close, {
                validate: () => {
                    const errors = {};
                    const optional = (name, key) => {
                        const raw = form.elements[name].value.trim();
                        if (!raw) return null;
                        const parsed = parseMoneyToMinor(raw, { allowZero: true });
                        if (!parsed.ok) { errors[name] = parsed.error; return null; }
                        return parsed.value;
                    };
                    const settings = {
                        totalLimitMinor: optional("totalLimit"),
                        reserveMinor: optional("reserve"),
                        plannedIncomeMinor: optional("plannedIncome"),
                        warnPercent: Number(form.elements.warnPercent.value.trim()),
                        rollover: form.elements.rollover.checked
                    };
                    const model = validateSettings(settings);
                    return { errors: { ...model, ...errors }, value: settings };
                },
                save: (settings) => onSubmit(settings)
            });

            form.querySelector('[data-act="reset"]')?.addEventListener("click", async () => {
                const done = await onReset();
                if (done) close();
            });
            form.elements.totalLimit.focus();
        }
    });
}
