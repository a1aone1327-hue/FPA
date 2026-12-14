/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Аналитика»: разметка. Только шаблоны, без обработчиков (их навешивает analysis.js).
 * Три вкладки: «Обзор» (итоги и сравнение, структура по категориям, отклонения от плана), «Графики»
 * (динамика, дни недели, крупные траты) и «Прогноз» (остаток денег вперёд, кассовый разрыв, сценарий).
 * Кольцевая диаграмма — встроенный SVG, динамика — компонент bar-chart, остаток — компонент line-chart.
 *
 * Экспортирует: renderShell, renderControls, renderBody.
 * Зависит от: components/bar-chart.js, core/icons.js, utils/*, analysis.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { renderBarChart } from "../../components/bar-chart.js";
import { renderLineChart } from "../../components/line-chart.js";
import { icon } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney } from "../../utils/money.js";
import { formatDayLong, formatMonthTitle } from "../../utils/dates.js";
import { STATUS_LABELS } from "../../services/budgets.model.js";
import { KINDS, donutSlices } from "./analysis.logic.js";

/* ==============================
   #Константы
   ============================== */
export const TABS = Object.freeze([{ id: "overview", title: "Обзор" }, { id: "charts", title: "Графики" }, { id: "forecast", title: "Прогноз" }]);
export const HORIZONS = Object.freeze([3, 6, 12]);

const DONUT_RADIUS = 46;
const DONUT_LENGTH = 2 * Math.PI * DONUT_RADIUS;

/* ==============================
   #Вспомогательные
   ============================== */
/** Цвет категории попадает в style, поэтому пропускаем только обычную запись #RRGGBB. Иначе цвет не задаётся. */
const safeColor = (value) => (/^#[0-9a-fA-F]{3,8}$/.test(String(value ?? "")) ? value : null);

const sign = (value) => (value > 0 ? "+" : value < 0 ? "−" : "");

function renderMessage(title, text) {
    return `<div class="empty-state"><p class="empty-state__title">${title}</p><p class="empty-state__text">${text}</p></div>`;
}

/* ==============================
   #Каркас и управление периодом
   ============================== */
export function renderShell() {
    return `
        <div class="view analysis">
            <header class="view__head"><h1 class="view__title">Аналитика</h1></header>
            <div data-slot="controls"></div>
            <div data-slot="body" aria-live="polite"></div>
        </div>`;
}

/** Вкладки раздела; затем либо вид периода с листанием, либо (на вкладке «Прогноз») горизонт и параметры прогноза. */
export function renderControls(model) {
    const tabs = TABS.map((tab) => `
        <button type="button" class="tabs__tab" role="tab" aria-selected="${tab.id === model.session.tab}" data-action="set-tab" data-tab="${tab.id}"
                tabindex="${tab.id === model.session.tab ? 0 : -1}">${tab.title}</button>`).join("");
    const head = `<div class="tabs an-tabs" role="tablist" aria-label="Раздел аналитики">${tabs}</div>`;
    return model.session.tab === "forecast" ? head + renderForecastControls(model) : head + renderPeriodControls(model);
}

function renderPeriodControls(model) {
    const kinds = KINDS.map((kind) => `
        <button type="button" class="tabs__tab" role="tab" aria-selected="${kind.id === model.session.kind}" data-action="set-kind" data-kind="${kind.id}"
                tabindex="${kind.id === model.session.kind ? 0 : -1}">${kind.title}</button>`).join("");

    const navigable = ["day", "week", "month", "year"].includes(model.session.kind);
    const nav = navigable
        ? `<div class="period-nav" role="group" aria-label="Период">
                <button type="button" class="icon-btn" data-action="period-prev" aria-label="Предыдущий период">${icon("back", 20)}</button>
                <span class="period-nav__title">${escapeHtml(model.label)}</span>
                <button type="button" class="icon-btn" data-action="period-next" aria-label="Следующий период" ${model.canForward ? "" : "disabled"}>${icon("chevronRight", 20)}</button>
            </div>`
        : `<p class="an-label">${escapeHtml(model.label)}</p>`;

    const custom = model.session.kind === "custom"
        ? `<div class="an-custom">
                <label class="an-custom__field"><span>С</span><input class="input" type="date" name="from" max="${model.today}" value="${escapeHtml(model.session.custom.from)}"></label>
                <label class="an-custom__field"><span>По</span><input class="input" type="date" name="to" max="${model.today}" value="${escapeHtml(model.session.custom.to)}"></label>
                ${model.session.customError ? `<p class="field__error an-custom__error" role="alert">${escapeHtml(model.session.customError)}</p>` : ""}
            </div>`
        : "";

    return `
        <div class="tabs an-kinds" role="tablist" aria-label="Вид периода">${kinds}</div>
        <div class="an-period">${nav}${custom}</div>`;
}

/** Горизонт прогноза, порог предупреждения и сценарий «сократить категорию на X %». Поля применяются по событию change. */
function renderForecastControls(model) {
    const form = model.session.forecast;
    const errors = model.forecastErrors ?? {};
    const horizons = HORIZONS.map((months) => `
        <button type="button" class="tabs__tab" role="tab" aria-selected="${months === form.months}" data-action="set-horizon" data-months="${months}"
                tabindex="${months === form.months ? 0 : -1}">${months} мес.</button>`).join("");
    const categories = model.categories ?? [];
    const options = [`<option value="">Не использовать</option>`, ...categories.map((category) =>
        `<option value="${escapeHtml(category.id)}" ${category.id === form.categoryId ? "selected" : ""}>${escapeHtml(category.icon)} ${escapeHtml(category.name)} — ${escapeHtml(formatMoney(category.avgMinor, model.currency))} в месяц</option>`)].join("");
    const error = (text) => (text ? `<p class="field__error an-forecast-form__error" role="alert">${escapeHtml(text)}</p>` : "");

    return `
        <div class="tabs an-kinds" role="tablist" aria-label="Горизонт прогноза">${horizons}</div>
        <div class="an-forecast-form">
            <label class="an-forecast-form__field">
                <span>Предупреждать, если остаток ниже</span>
                <span class="an-forecast-form__input"><input class="input num" type="text" inputmode="decimal" name="threshold" placeholder="0" value="${escapeHtml(form.threshold)}"><span>${escapeHtml(model.currency)}</span></span>
                ${error(errors.threshold)}
            </label>
            <label class="an-forecast-form__field">
                <span>Сценарий «что если»: сократить расходы на</span>
                <select class="input" name="scenarioCategory" ${categories.length ? "" : "disabled"}>${options}</select>
                ${error(errors.categoryId)}
            </label>
            <label class="an-forecast-form__field an-forecast-form__field--short">
                <span>На сколько, %</span>
                <input class="input num" type="number" inputmode="numeric" min="1" max="100" step="1" name="scenarioPercent" value="${escapeHtml(form.percent)}">
                ${error(errors.percent)}
            </label>
        </div>`;
}

/* ==============================
   #Итоги и сравнение
   ============================== */
/**
 * Изменение к прошлому значению: «+12 % (+5 000 ₽)». good — в какую сторону изменение хорошее
 * («down» для расходов, «up» для доходов и итога). Без периода сравнения — пустая строка.
 */
function renderDelta(comparison, good, currency) {
    if (!comparison) return "";
    const { delta, percent } = comparison;
    if (delta === 0) return `<span class="an-delta an-delta--flat">без изменений</span>`;
    const better = good === "up" ? delta > 0 : delta < 0;
    const text = `${percent == null ? "" : `${sign(delta)}${Math.abs(percent)} % `}(${sign(delta)}${formatMoney(Math.abs(delta), currency)})`;
    return `<span class="an-delta ${better ? "an-delta--good" : "an-delta--bad"}">${escapeHtml(text.trim())}</span>`;
}

function renderKpi({ label, value, valueClass, good, current, previous, yearAgo, currency, extra = "" }, compareLabels) {
    const row = (title, base) => base == null ? "" : `<span class="an-kpi__row"><span>${title}: <span class="num">${formatMoney(base, currency)}</span></span>${renderDelta({ delta: current - base, percent: base > 0 ? Math.round(((current - base) / base) * 100) : null }, good, currency)}</span>`;
    return `
        <div class="an-kpi">
            <span class="an-kpi__label">${escapeHtml(label)}</span>
            <span class="an-kpi__value num ${valueClass}">${formatMoney(value, currency)}</span>
            ${extra}
            ${row(compareLabels.previous, previous)}
            ${row(compareLabels.yearAgo, yearAgo)}
        </div>`;
}

function renderKpis(model) {
    const { totals, previousTotals, yearAgoTotals, currency } = model;
    const labels = { previous: "Прошлый период", yearAgo: "Год назад" };
    const pick = (field) => ({ previous: previousTotals?.[field], yearAgo: yearAgoTotals?.[field] });
    const savings = totals.savingsRate == null ? "" : `<span class="an-kpi__row">Норма сбережений: <b class="num">${totals.savingsRate} %</b></span>`;
    return `
        <div class="an-kpis" role="group" aria-label="Итоги периода">
            ${renderKpi({ label: "Доходы", value: totals.income, valueClass: "is-income", good: "up", current: totals.income, ...pick("income"), currency }, labels)}
            ${renderKpi({ label: "Расходы", value: totals.expense, valueClass: "is-expense", good: "down", current: totals.expense, ...pick("expense"), currency }, labels)}
            ${renderKpi({ label: "Итог (доходы − расходы)", value: totals.net, valueClass: totals.net < 0 ? "is-expense" : "", good: "up", current: totals.net, ...pick("net"), currency, extra: savings }, labels)}
        </div>`;
}

/* ==============================
   #Структура по категориям
   ============================== */
function renderDonut(structure, currency) {
    const slices = donutSlices(structure.rows, structure.total);
    let offset = 0;
    const segments = slices.map((slice) => {
        const length = slice.share * DONUT_LENGTH;
        const color = safeColor(slice.color);
        const html = `<circle class="an-donut__segment${slice.color || slice.id !== "_rest" ? "" : " an-donut__segment--rest"}" cx="60" cy="60" r="${DONUT_RADIUS}"
            stroke-dasharray="${length} ${DONUT_LENGTH - length}" stroke-dashoffset="${-offset}" ${color ? `style="stroke: ${color}"` : ""}>
            <title>${escapeHtml(slice.name)}: ${escapeHtml(formatMoney(slice.amount, currency))} (${Math.round(slice.share * 100)} %)</title></circle>`;
        offset += length;
        return html;
    }).join("");
    return `<svg class="an-donut" viewBox="0 0 120 120" role="img" aria-label="Структура по категориям: ${escapeHtml(formatMoney(structure.total, currency))}">
        <g transform="rotate(-90 60 60)"><circle class="an-donut__track" cx="60" cy="60" r="${DONUT_RADIUS}"/>${segments}</g>
        <text class="an-donut__total" x="60" y="64" text-anchor="middle">${escapeHtml(formatMoney(structure.total, currency))}</text></svg>`;
}

function renderStructureRow(row, currency, hasPrevious) {
    const color = safeColor(row.color);
    const change = hasPrevious && row.deltaPercent != null
        ? `<span class="an-delta ${row.deltaPercent > 0 ? "an-delta--up" : row.deltaPercent < 0 ? "an-delta--down" : "an-delta--flat"}">${row.deltaPercent === 0 ? "0 %" : `${sign(row.deltaPercent)}${Math.abs(row.deltaPercent)} %`}</span>`
        : "";
    const head = `
        <span class="an-row__dot" ${color ? `style="background: ${color}"` : ""}></span>
        <span class="an-row__name">${escapeHtml(row.icon)} ${escapeHtml(row.name)}</span>
        <span class="an-row__change">${change}</span>
        <span class="an-row__share num">${row.share} %</span>
        <span class="an-row__amount num">${formatMoney(row.amount, currency)}</span>`;
    if (!row.children.length) return `<li class="an-row">${head}</li>`;
    const children = row.children.map((child) => `
        <li class="an-row an-row--child"><span></span><span class="an-row__name">${escapeHtml(child.icon)} ${escapeHtml(child.name)}</span><span></span><span class="an-row__share num">${child.share} %</span><span class="an-row__amount num">${formatMoney(child.amount, currency)}</span></li>`).join("");
    return `<li class="an-group"><details><summary class="an-row">${head}</summary><ul class="an-list">${children}</ul></details></li>`;
}

function renderStructure(model) {
    const { structure, currency, session } = model;
    const tabs = [{ id: "expense", title: "Расходы" }, { id: "income", title: "Доходы" }].map((type) => `
        <button type="button" class="tabs__tab" role="tab" aria-selected="${type.id === session.structureType}" data-action="set-structure" data-type="${type.id}"
                tabindex="${type.id === session.structureType ? 0 : -1}">${type.title}</button>`).join("");
    const body = structure.total === 0
        ? `<p class="an-empty">${session.structureType === "expense" ? "Расходов" : "Доходов"} за этот период нет.</p>`
        : `<div class="an-structure">
                <div class="an-structure__chart">${renderDonut(structure, currency)}</div>
                <ul class="an-list an-list--table">${structure.rows.map((row) => renderStructureRow(row, currency, model.hasPrevious)).join("")}</ul>
            </div>
            ${model.hasPrevious ? `<p class="an-hint">Процент справа от названия — изменение суммы к прошлому периоду.</p>` : ""}`;
    return `
        <section class="dash-panel" aria-labelledby="an-structure-title">
            <header class="dash-panel__head">
                <h2 class="dash-panel__title" id="an-structure-title">Структура по категориям</h2>
                <div class="tabs an-structure-tabs" role="tablist" aria-label="Что показать">${tabs}</div>
            </header>
            ${body}
        </section>`;
}

/* ==============================
   #Отклонения от плана
   ============================== */
function renderDeviations(model) {
    const { deviations, currency } = model;
    let body;
    if (!model.monthOfPeriod) {
        body = `<p class="an-empty">Бюджет задаётся по календарным месяцам. Выберите период «Месяц», чтобы увидеть отклонения от плана.</p>`;
    } else if (!deviations) {
        body = `<p class="an-empty">Бюджет на этот месяц не задан. Лимиты задаются в разделе <a href="#/budget">«Бюджет»</a>.</p>`;
    } else {
        const money = (value) => formatMoney(value, currency);
        const diffText = (value, percent) => `${sign(value)}${money(Math.abs(value))}${percent == null ? "" : ` (${sign(percent)}${Math.abs(percent)} %)`}`;
        const rows = deviations.rows.map((row) => `
            <tr><th scope="row">${escapeHtml(row.category?.icon ?? "")} ${escapeHtml(row.category?.name ?? "Без категории")}</th>
                <td class="num">${money(row.limit)}</td><td class="num">${money(row.spent)}</td>
                <td class="num an-diff an-diff--${row.diff > 0 ? "over" : "ok"}">${diffText(row.diff, row.percent)}</td>
                <td><span class="an-status an-status--${row.status}">${STATUS_LABELS[row.status]}</span></td></tr>`).join("");
        const total = deviations.total
            ? `<tr class="an-total"><th scope="row">Всего за месяц</th><td class="num">${money(deviations.total.limit)}</td><td class="num">${money(deviations.total.spent)}</td>
                <td class="num an-diff an-diff--${deviations.total.diff > 0 ? "over" : "ok"}">${diffText(deviations.total.diff, deviations.total.percent)}</td>
                <td><span class="an-status an-status--${deviations.total.status}">${STATUS_LABELS[deviations.total.status]}</span></td></tr>` : "";
        body = `<div class="an-table-wrap"><table class="an-table">
            <thead><tr><th>Категория</th><th>План</th><th>Факт</th><th>Отклонение</th><th>Статус</th></tr></thead>
            <tbody>${rows}${total}</tbody></table></div>
            <p class="an-hint">Отклонение — на сколько потрачено больше (+) или меньше (−) лимита. Цифры те же, что в разделе «Бюджет».</p>`;
    }
    return `
        <section class="dash-panel" aria-labelledby="an-dev-title">
            <header class="dash-panel__head"><h2 class="dash-panel__title" id="an-dev-title">Отклонения от плана</h2><a class="link" href="#/budget">Бюджет</a></header>
            ${body}
        </section>`;
}

/* ==============================
   #Вкладка «Графики»
   ============================== */
function renderDynamics(model) {
    const { dynamics, currency } = model;
    const unit = { day: "по дням", week: "по неделям", month: "по месяцам" }[dynamics.granularity];
    const empty = dynamics.totalIncome === 0 && dynamics.totalExpense === 0;
    const step = Math.max(1, Math.ceil(dynamics.buckets.length / 12));
    const chart = empty ? `<p class="an-empty">За этот период операций нет.</p>`
        : renderBarChart(dynamics.buckets, dynamics.max, {
            currency, titleId: "an-dynamics-title", showLabel: (index) => index % step === 0,
            titleOf: (bucket) => bucket.from === bucket.to ? formatDayLong(bucket.from) : `${formatDayLong(bucket.from)} – ${formatDayLong(bucket.to)}`
        });
    return `
        <section class="dash-panel dash-chart" aria-labelledby="an-dynamics-title">
            <header class="dash-panel__head"><h2 class="dash-panel__title" id="an-dynamics-title">Динамика ${unit}</h2></header>
            <div class="dash-legend">
                <span class="dash-legend__item"><i class="dash-dot dash-dot--income"></i>Доходы <b class="num">${formatMoney(dynamics.totalIncome, currency)}</b></span>
                <span class="dash-legend__item"><i class="dash-dot dash-dot--expense"></i>Расходы <b class="num">${formatMoney(dynamics.totalExpense, currency)}</b></span>
            </div>
            ${chart}
        </section>`;
}

function renderWeekdays(model) {
    const { weekdays, currency } = model;
    const max = Math.max(0, ...weekdays.map((day) => day.average));
    const empty = weekdays.every((day) => day.expense === 0);
    const rows = weekdays.map((day) => `
        <li class="an-wd">
            <span class="an-wd__label">${day.label}</span>
            <span class="an-wd__bar"><span class="an-wd__fill" style="width: ${max ? Math.round((day.average / max) * 100) : 0}%"></span></span>
            <span class="an-wd__value num">${formatMoney(day.average, currency)}</span>
        </li>`).join("");
    return `
        <section class="dash-panel" aria-labelledby="an-wd-title">
            <header class="dash-panel__head"><h2 class="dash-panel__title" id="an-wd-title">Расходы по дням недели</h2></header>
            ${empty ? `<p class="an-empty">За этот период расходов нет.</p>` : `<ul class="an-wds">${rows}</ul><p class="an-hint">В среднем за один такой день периода.</p>`}
        </section>`;
}

function renderTop(model) {
    const { top, currency } = model;
    const rows = top.map(({ tx, category }) => `
        <li class="an-top">
            <span class="an-top__date">${escapeHtml(formatDayLong(tx.date))}</span>
            <span class="an-top__name">${escapeHtml(category?.icon ?? "❓")} ${escapeHtml(category?.name ?? "Без категории")}${tx.note ? `<span class="an-top__note">${escapeHtml(tx.note)}</span>` : ""}</span>
            <span class="an-top__amount num">${formatMoney(tx.amountMinor, currency)}</span>
        </li>`).join("");
    return `
        <section class="dash-panel" aria-labelledby="an-top-title">
            <header class="dash-panel__head"><h2 class="dash-panel__title" id="an-top-title">Самые крупные расходы</h2></header>
            ${rows ? `<ul class="an-list">${rows}</ul>` : `<p class="an-empty">За этот период расходов нет.</p>`}
        </section>`;
}

/* ==============================
   #Вкладка «Прогноз»
   ============================== */
function renderForecast(model) {
    const { forecast, currency } = model;
    const { base, scenario, compare } = forecast;
    const money = (value) => formatMoney(value, currency);
    const monthTitle = (key, index) => `${formatMonthTitle(Number(key.slice(0, 4)), Number(key.slice(5, 7)))}${index === 0 ? " (до конца месяца)" : ""}`;

    const gapAlert = base.gap
        ? `<div class="alert alert--error" role="alert">Деньги могут закончиться ${escapeHtml(formatDayLong(base.gap.date))}: остаток уйдёт ниже ${escapeHtml(money(forecast.thresholdMinor))} и не хватит ${escapeHtml(money(base.gap.shortfall))}.${
            scenario && compare.resolved ? ` По сценарию разрыва нет.` : ""}</div>`
        : `<div class="alert alert--success" role="status">В пределах прогноза остаток не опускается ниже ${escapeHtml(money(forecast.thresholdMinor))}.</div>`;

    const cards = `
        <div class="an-kpis an-kpis--four" role="group" aria-label="Итоги прогноза">
            <div class="an-kpi"><span class="an-kpi__label">Остаток сегодня</span><span class="an-kpi__value num">${money(forecast.startBalance)}</span></div>
            <div class="an-kpi"><span class="an-kpi__label">Остаток через ${forecast.months} мес.</span><span class="an-kpi__value num ${base.endBalance < 0 ? "is-expense" : ""}">${money(base.endBalance)}</span>
                ${scenario ? `<span class="an-kpi__row">По сценарию: <b class="num">${money(scenario.endBalance)}</b></span>` : ""}</div>
            <div class="an-kpi"><span class="an-kpi__label">Минимальный остаток</span><span class="an-kpi__value num ${base.min.balance < 0 ? "is-expense" : ""}">${money(base.min.balance)}</span>
                <span class="an-kpi__row">${escapeHtml(formatDayLong(base.min.date))}</span></div>
            <div class="an-kpi"><span class="an-kpi__label">Кассовый разрыв</span><span class="an-kpi__value ${base.gap ? "is-expense" : "is-income"}">${base.gap ? escapeHtml(formatDayLong(base.gap.date)) : "Нет"}</span></div>
        </div>`;

    const series = [{ id: "base", className: "fc-line--base", points: base.points }];
    if (scenario) series.push({ id: "scenario", className: "fc-line--scenario", points: scenario.points });
    const chart = `
        <section class="dash-panel" aria-labelledby="fc-chart-title">
            <header class="dash-panel__head"><h2 class="dash-panel__title" id="fc-chart-title">Остаток денег по дням</h2></header>
            <div class="dash-legend">
                <span class="dash-legend__item"><i class="dash-dot fc-dot--base"></i>Прогноз</span>
                ${scenario ? `<span class="dash-legend__item"><i class="dash-dot fc-dot--scenario"></i>Со сценарием</span>` : ""}
                <span class="dash-legend__item"><i class="fc-dash"></i>Порог ${escapeHtml(money(forecast.thresholdMinor))}</span>
            </div>
            ${renderLineChart(series, { currency, threshold: forecast.thresholdMinor, gap: base.gap, titleId: "fc-chart-title" })}
        </section>`;

    const scenarioPanel = scenario
        ? `<section class="dash-panel" aria-labelledby="fc-scenario-title">
                <header class="dash-panel__head"><h2 class="dash-panel__title" id="fc-scenario-title">Сценарий «что если»</h2></header>
                <p class="an-scenario">Если сократить «${escapeHtml(forecast.scenarioInfo.name)}» на ${forecast.scenarioInfo.percent} % (−${escapeHtml(money(forecast.scenarioInfo.reductionMinor))} в месяц), через ${forecast.months} мес. денег будет больше на <b class="num an-delta--good">${escapeHtml(money(compare.endDelta))}</b>.${
                    compare.resolved ? " Кассового разрыва не будет." : compare.gapAfter ? ` Разрыв сдвинется на ${escapeHtml(formatDayLong(compare.gapAfter.date))}.` : ""}</p>
            </section>` : "";

    const rows = base.months.map((month, index) => {
        const withScenario = scenario?.months[index];
        return `<tr><th scope="row">${escapeHtml(monthTitle(month.key, index))}</th>
            <td class="num">${money(month.income)}</td><td class="num">${money(month.expense)}</td>
            <td class="num an-diff an-diff--${month.net < 0 ? "over" : "ok"}">${money(month.net)}</td>
            <td class="num ${month.endBalance < 0 ? "an-diff--over" : ""}">${money(month.endBalance)}</td>
            ${scenario ? `<td class="num">${money(withScenario.endBalance)}</td>` : ""}</tr>`;
    }).join("");
    const table = `
        <section class="dash-panel" aria-labelledby="fc-table-title">
            <header class="dash-panel__head"><h2 class="dash-panel__title" id="fc-table-title">По месяцам</h2></header>
            <div class="an-table-wrap"><table class="an-table">
                <thead><tr><th>Месяц</th><th>Доходы</th><th>Расходы</th><th>Итог</th><th>Остаток на конец</th>${scenario ? "<th>Со сценарием</th>" : ""}</tr></thead>
                <tbody>${rows}</tbody></table></div>
        </section>`;

    const a = base.assumptions;
    const assumptions = `
        <section class="dash-panel" aria-labelledby="fc-notes-title">
            <header class="dash-panel__head"><h2 class="dash-panel__title" id="fc-notes-title">Из чего построен прогноз</h2></header>
            <ul class="an-notes">
                <li><b>Точные платежи:</b> ${a.fixedCount} по действующим автоплатежам и кредитам.</li>
                <li><b>Обычные расходы:</b> ${a.historyMonths ? `${escapeHtml(money(a.baseExpenseMinor))} в месяц` : "истории нет, не учитываются"}; <b>обычные доходы:</b> ${a.historyMonths ? `${escapeHtml(money(a.variable.incomeMinor))} в месяц` : "не учитываются"}${a.historyMonths ? ` — среднее за ${a.historyMonths} ${a.historyMonths === 1 ? "полный месяц" : "полных месяца"} до текущего` : ""}.</li>
                <li><b>Не входят:</b> долги между людьми, взносы в цели, разовые крупные траты и доходы, которых раньше не было.</li>
                <li>Это ориентир, а не обещание: чем ровнее вы тратили раньше, тем он точнее.</li>
            </ul>
        </section>`;

    return `${gapAlert}${cards}${chart}${scenarioPanel}${table}${assumptions}`;
}

/* ==============================
   #Тело
   ============================== */
export function renderBody(model) {
    if (model.status === "error") {
        const denied = model.error?.code === "permission-denied";
        return renderMessage("Не удалось загрузить данные", denied
            ? "Нет доступа к базе данных. Опубликуйте правила Firestore (файл firestore.rules) и обновите страницу."
            : "Проверьте интернет и обновите страницу.");
    }
    if (model.status !== "ready") return renderMessage("Загружаем данные…", "");

    if (model.session.tab === "forecast") return renderForecast(model);
    if (model.session.tab === "charts") return `${renderDynamics(model)}<div class="an-grid">${renderWeekdays(model)}${renderTop(model)}</div>`;
    return `${renderKpis(model)}${renderStructure(model)}${renderDeviations(model)}`;
}
