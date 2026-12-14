/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Операции»: разметка. Только шаблоны, без обработчиков (их навешивает transactions.js).
 * Три части: каркас (заголовок и два места под содержимое), панель управления (аккаунты, период,
 * вид показа, фильтры) и тело (итоги и выбранный вид: список, календарь, по категориям).
 *
 * Экспортирует: renderShell, renderToolbar, renderBody.
 * Зависит от: core/icons.js, utils/*, services/transactions.model.js, transactions.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { icon } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { formatAmount, formatMoney } from "../../utils/money.js";
import { buildMonthGrid, formatDayLong, formatMonthTitle, getWeekdayLabels } from "../../utils/dates.js";
import { TX_TYPES } from "../../services/transactions.model.js";
import { breakdownByCategory, buildDayTotals, groupByDay, summarize } from "../../services/transactions.model.js";
import { VIEWS, describeTransaction } from "./transactions.logic.js";

/* ==============================
   #Каркас
   ============================== */
export function renderShell() {
    return `
        <div class="view tx">
            <header class="view__head view__head--spread">
                <h1 class="view__title">Операции</h1>
                <div class="head-actions">
                    <button type="button" class="btn btn--secondary" data-action="manage-accounts">${icon("wallet", 18)}<span>Аккаунты</span></button>
                    <button type="button" class="btn btn--primary" data-action="add">${icon("plus", 18)}<span>Добавить операцию</span></button>
                </div>
            </header>
            <div data-slot="toolbar"></div>
            <div data-slot="body" aria-live="polite"></div>
        </div>`;
}

/* ==============================
   #Панель управления
   ============================== */
function renderAccountCards(model) {
    const active = model.accounts.filter((account) => !account.archived);
    if (!active.length) return "";
    const cards = active.map((account) => `
        <button type="button" class="acc-card" data-action="filter-account" data-id="${escapeHtml(account.id)}"
                aria-pressed="${model.filters.accountId === account.id}" style="--chip-color: ${escapeHtml(account.color)}">
            <span class="chip" aria-hidden="true">${escapeHtml(account.icon)}</span>
            <span class="acc-card__text">
                <span class="acc-card__name">${escapeHtml(account.name)}</span>
                <span class="acc-card__balance">${formatMoney(account.balanceMinor, account.currency)}</span>
            </span>
        </button>`).join("");
    return `<div class="acc-strip" role="group" aria-label="Аккаунты: нажмите, чтобы показать операции одного аккаунта">${cards}</div>`;
}

function renderCategoryFilter(model) {
    const groups = TX_TYPES.filter((type) => type.id !== "transfer").map((type) => {
        const items = model.allCategories.filter((category) => category.type === type.id);
        const options = items.map((category) => {
            const mark = category.archived ? " (в архиве)" : category.hidden ? " (скрыта)" : "";
            const indent = category.parentId ? "\u00a0\u00a0\u00a0" : "";
            return `<option value="${escapeHtml(category.id)}">${indent}${escapeHtml(category.icon)} ${escapeHtml(category.name)}${mark}</option>`;
        }).join("");
        return `<optgroup label="${type.title}ы">${options}</optgroup>`;
    }).join("");
    return `<select class="input tx-filters__category" data-filter="category" aria-label="Категория"><option value="">Все категории</option>${groups}</select>`;
}

/** Панель собирается заново только при смене списка аккаунтов или категорий; состояние кнопок обновляет transactions.js. */
export function renderToolbar(model) {
    const views = VIEWS.map((view) => `
        <button type="button" class="tabs__tab" role="tab" aria-selected="${view.id === model.view}" data-action="set-view" data-view="${view.id}"
                tabindex="${view.id === model.view ? 0 : -1}">${icon(view.icon, 16)}<span>${view.title}</span></button>`).join("");

    const types = [{ id: "all", title: "Все" }, ...TX_TYPES.map((type) => ({ id: type.id, title: `${type.title}ы` })), { id: "goal", title: "В цели" }, { id: "debt", title: "Долги" }].map((type) => `
        <button type="button" class="chip-btn" data-action="set-type" data-type="${type.id}" aria-pressed="${model.filters.type === type.id}">${type.title}</button>`).join("");

    return `
        ${renderAccountCards(model)}
        <div class="tx-bar">
            <div class="period-nav" role="group" aria-label="Период">
                <button type="button" class="icon-btn" data-action="period-prev" aria-label="Предыдущий месяц">${icon("back", 20)}</button>
                <span class="period-nav__title" data-period-title>${formatMonthTitle(model.period.year, model.period.month)}</span>
                <button type="button" class="icon-btn" data-action="period-next" aria-label="Следующий месяц">${icon("chevronRight", 20)}</button>
                <button type="button" class="btn btn--secondary period-nav__today" data-action="period-today">Сегодня</button>
            </div>
            <div class="tabs tx-views" role="tablist" aria-label="Вид показа операций">${views}</div>
        </div>
        <div class="tx-filters">
            <div class="tx-types" role="group" aria-label="Вид операции">${types}</div>
            ${renderCategoryFilter(model)}
            <label class="tx-search">
                <span class="tx-search__icon">${icon("search", 18)}</span>
                <input class="input" type="search" data-filter="query" value="${escapeHtml(model.filters.query)}" placeholder="Поиск" aria-label="Поиск по операциям" autocomplete="off">
            </label>
            <button type="button" class="link" data-action="clear-filters" hidden>Сбросить фильтры</button>
        </div>`;
}

/* ==============================
   #Список
   ============================== */
function renderRow(tx, model) {
    const info = describeTransaction(tx, model);
    return `
        <li>
            <button type="button" class="tx-row" data-action="edit-tx" data-id="${escapeHtml(tx.id)}" style="--chip-color: ${escapeHtml(info.color ?? "transparent")}">
                <span class="chip${info.color ? "" : " chip--plain"}" aria-hidden="true">${escapeHtml(info.icon)}</span>
                <span class="tx-row__text">
                    <span class="tx-row__title">${escapeHtml(info.title)}${info.auto ? `<span class="tx-row__auto" role="img" aria-label="Создана автоплатежом" title="Создана автоплатежом">${icon("autopays", 14)}</span>` : ""}${info.credit ? `<span class="tx-row__auto" role="img" aria-label="Платёж по кредиту" title="Платёж по кредиту">${icon("debts", 14)}</span>` : ""}</span>
                    ${info.subtitle ? `<span class="tx-row__subtitle">${escapeHtml(info.subtitle)}</span>` : ""}
                </span>
                <span class="tx-row__amount tx-row__amount--${info.kind} num">${info.amountText}</span>
            </button>
        </li>`;
}

function renderDayGroup(day, model) {
    const net = day.income - day.expense;
    const netText = day.income || day.expense ? formatMoney(net, model.currency, { signed: true }) : "";
    return `
        <section class="tx-day">
            <header class="tx-day__head">
                <h2 class="tx-day__title">${escapeHtml(model.formatHeading(day.date))}</h2>
                ${netText ? `<span class="tx-day__net num">${netText}</span>` : ""}
            </header>
            <ul class="tx-list">${day.items.map((tx) => renderRow(tx, model)).join("")}</ul>
        </section>`;
}

function renderListView(model) {
    return groupByDay(model.list).map((day) => renderDayGroup(day, model)).join("");
}

/* ==============================
   #Календарь
   ============================== */
function renderCalendarView(model) {
    const totals = buildDayTotals(model.list);
    const weeks = buildMonthGrid(model.period.year, model.period.month, model.weekStart);
    const weekdays = getWeekdayLabels(model.weekStart).map((label) => `<span>${label}</span>`).join("");

    const cells = weeks.flat().map((cell) => {
        if (!cell.inMonth) return `<span class="cal-day cal-day--outside" aria-hidden="true">${cell.day}</span>`;
        const total = totals.get(cell.date);
        const label = `${formatDayLong(cell.date)}${total ? `: доходы ${formatAmount(total.income)}, расходы ${formatAmount(total.expense)}` : ": операций нет"}`;
        return `
            <button type="button" class="cal-day${total ? " has-data" : ""}" data-action="calendar-day" data-date="${cell.date}"
                    aria-pressed="${cell.date === model.selectedDay}" ${cell.date === model.today ? 'aria-current="date"' : ""} aria-label="${escapeHtml(label)}">
                <span class="cal-day__num">${cell.day}</span>
                ${total?.income ? `<span class="cal-day__sum cal-day__sum--income num">${formatAmount(total.income, { signed: true })}</span>` : ""}
                ${total?.expense ? `<span class="cal-day__sum cal-day__sum--expense num">${formatAmount(-total.expense)}</span>` : ""}
                ${total ? `<span class="cal-day__dots" aria-hidden="true">${total.income ? '<i class="dot dot--income"></i>' : ""}${total.expense ? '<i class="dot dot--expense"></i>' : ""}</span>` : ""}
            </button>`;
    }).join("");

    const dayItems = model.list.filter((tx) => tx.date === model.selectedDay);
    const dayList = dayItems.length
        ? `<ul class="tx-list">${groupByDay(dayItems)[0].items.map((tx) => renderRow(tx, model)).join("")}</ul>`
        : `<p class="tx-day-panel__empty">В этот день операций нет.</p>`;

    return `
        <div class="cal">
            <div class="cal__weekdays" aria-hidden="true">${weekdays}</div>
            <div class="cal__grid">${cells}</div>
        </div>
        <section class="tx-day-panel">
            <header class="tx-day__head">
                <h2 class="tx-day__title">${escapeHtml(formatDayLong(model.selectedDay))}</h2>
                <button type="button" class="btn btn--secondary" data-action="add-on-day" data-date="${model.selectedDay}">${icon("plus", 16)}<span>Добавить</span></button>
            </header>
            ${dayList}
        </section>`;
}

/* ==============================
   #По категориям
   ============================== */
function renderBreakdownRow(row, { child = false, clickable = true, currency }) {
    const percent = Math.round(row.share * 100);
    const category = row.category;
    const name = category?.name ?? "Без категории";
    const content = `
        <span class="chip${category ? "" : " chip--plain"}" aria-hidden="true" style="--chip-color: ${escapeHtml(category?.color ?? "transparent")}">${escapeHtml(category?.icon ?? "❓")}</span>
        <span class="bd-row__body">
            <span class="bd-row__line">
                <span class="bd-row__name">${escapeHtml(name)}</span>
                <span class="bd-row__amount num">${formatMoney(row.amount, currency)}</span>
                <span class="bd-row__percent num">${percent}%</span>
            </span>
            <span class="bd-bar" aria-hidden="true"><span class="bd-bar__fill" style="--share: ${percent}%; --chip-color: ${escapeHtml(category?.color ?? "transparent")}"></span></span>
        </span>`;
    const classes = `bd-row${child ? " bd-row--child" : ""}`;
    return clickable && category
        ? `<button type="button" class="${classes}" data-action="filter-category" data-id="${escapeHtml(category.id)}" aria-label="Показать операции: ${escapeHtml(name)}">${content}</button>`
        : `<div class="${classes}">${content}</div>`;
}

function renderBreakdownSection(title, type, model) {
    const { total, rows } = breakdownByCategory(model.list, type, model.categoriesById);
    if (!rows.length) return "";
    const items = rows.map((row) => `
        <li>
            ${renderBreakdownRow(row, { currency: model.currency })}
            ${row.children.map((child) => renderBreakdownRow(child, { child: true, currency: model.currency })).join("")}
        </li>`).join("");
    return `
        <section class="bd">
            <header class="tx-day__head"><h2 class="tx-day__title">${title}</h2><span class="tx-day__net num">${formatMoney(total, model.currency)}</span></header>
            <ul class="bd-list">${items}</ul>
        </section>`;
}

function renderBreakdownView(model) {
    const html = renderBreakdownSection("Расходы", "expense", model) + renderBreakdownSection("Доходы", "income", model);
    return html || `<p class="tx-day-panel__empty">Расходов и доходов за период нет: переводы между своими аккаунтами сюда не входят.</p>`;
}

/* ==============================
   #Тело
   ============================== */
const VIEW_RENDERERS = { list: renderListView, calendar: renderCalendarView, categories: renderBreakdownView };

function renderMetrics(model) {
    const sum = summarize(model.list);
    return `
        <div class="tx-summary" role="group" aria-label="Итоги периода">
            <div class="tx-metric"><span class="tx-metric__label">Доходы</span><span class="tx-metric__value tx-metric__value--income num">${formatMoney(sum.income, model.currency)}</span></div>
            <div class="tx-metric"><span class="tx-metric__label">Расходы</span><span class="tx-metric__value tx-metric__value--expense num">${formatMoney(sum.expense, model.currency)}</span></div>
            <div class="tx-metric"><span class="tx-metric__label">Итог</span><span class="tx-metric__value num">${formatMoney(sum.net, model.currency, { signed: true })}</span></div>
        </div>`;
}

function renderMessage(title, text, buttons = "") {
    return `<div class="empty-state"><p class="empty-state__title">${title}</p><p class="empty-state__text">${text}</p>${buttons}</div>`;
}

/** Тело: итоги и выбранный вид либо сообщение (загрузка, ошибка, нет аккаунтов, пусто). */
export function renderBody(model) {
    if (model.accountsStatus === "error" || model.txStatus === "error") {
        const denied = model.txError?.code === "permission-denied" || model.accountsError?.code === "permission-denied";
        return renderMessage("Операции не загрузились", denied
            ? "Нет доступа к базе данных. Опубликуйте правила Firestore (файл firestore.rules) и обновите страницу."
            : "Проверьте интернет и обновите страницу.");
    }
    if (model.accountsStatus !== "ready") return renderMessage("Загружаем…", "");
    if (!model.accounts.length) {
        return renderMessage("Сначала создайте аккаунт",
            "Аккаунт — это место, где лежат деньги: наличные, зарплатный счёт, накопления. Операции записываются на аккаунты.",
            `<button type="button" class="btn btn--primary" data-action="manage-accounts-new">${icon("plus", 18)}<span>Создать аккаунт</span></button>`);
    }
    if (model.txStatus !== "ready") return renderMessage("Загружаем операции…", "");

    // Аккаунты есть, но все в архиве: операции видны, а добавлять некуда — подсказываем, что делать.
    const hasActiveAccount = model.accounts.some((account) => !account.archived);
    const banner = hasActiveAccount ? "" : `<div class="alert alert--info tx-banner" role="status">Все аккаунты в архиве. Чтобы добавлять операции, <button type="button" class="link" data-action="manage-accounts">создайте новый или верните из архива</button>.</div>`;

    const metrics = banner + renderMetrics(model);
    if (!model.list.length && model.view !== "calendar") {
        const empty = model.filtersActive
            ? renderMessage("Ничего не найдено", "Измените или сбросьте фильтры.", `<button type="button" class="btn btn--secondary" data-action="clear-filters">Сбросить фильтры</button>`)
            : renderMessage("За этот период операций нет", "Добавьте первую: доход, расход или перевод между аккаунтами.",
                `<button type="button" class="btn btn--primary" data-action="add">${icon("plus", 18)}<span>Добавить операцию</span></button>`);
        return metrics + empty;
    }
    return metrics + (VIEW_RENDERERS[model.view] ?? renderListView)(model);
}
