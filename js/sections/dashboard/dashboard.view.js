/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Главная»: разметка. Только шаблоны, без обработчиков (их навешивает dashboard.js).
 * График рисуется встроенным SVG без библиотек; цвета берутся из токенов через классы dash-bar--*.
 *
 * Экспортирует: renderShell, renderBody.
 * Зависит от: core/icons.js, utils/*, services/budgets.model.js, dashboard.logic.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { renderBarChart } from "../../components/bar-chart.js";
import { icon } from "../../core/icons.js";
import { escapeHtml } from "../../utils/html.js";
import { formatMoney } from "../../utils/money.js";
import { formatDayHeading, formatDayLong, formatMonthTitle } from "../../utils/dates.js";
import { STATUS_LABELS } from "../../services/budgets.model.js";
import { PERIODS } from "./dashboard.logic.js";

/* ==============================
   #Вспомогательные
   ============================== */
const plural = (n, forms) => {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return forms[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1];
    return forms[2];
};

function renderMessage(title, text, buttons = "") {
    return `<div class="empty-state"><p class="empty-state__title">${title}</p><p class="empty-state__text">${text}</p>${buttons}</div>`;
}

/* ==============================
   #Каркас
   ============================== */
export function renderShell() {
    return `
        <div class="view dashboard">
            <header class="view__head view__head--spread">
                <div>
                    <h1 class="view__title">Главная</h1>
                    <p class="dash-subtitle" data-slot="subtitle"></p>
                </div>
                <div class="dash-actions" data-slot="actions"></div>
            </header>
            <div data-slot="body" aria-live="polite"></div>
        </div>`;
}

/** Быстрые действия. «Пополнить цель» недоступна, пока нет цели, в которую можно положить деньги. */
export function renderActions(model) {
    return `
        <button type="button" class="btn btn--primary" data-action="add-transaction">${icon("plus", 18)}<span>Добавить операцию</span></button>
        <button type="button" class="btn btn--secondary" data-action="move-goal" ${model.mainGoal ? "" : 'disabled title="Сначала создайте цель в разделе «Цели»"'}>${icon("goals", 18)}<span>Пополнить цель</span></button>`;
}

export function renderSubtitle(model) {
    return escapeHtml(formatMonthTitle(Number(model.today.slice(0, 4)), Number(model.today.slice(5, 7))));
}

/* ==============================
   #Подсказка новичку
   ============================== */
const INSIGHTS = {
    account: { title: "Начните с аккаунта", text: "Аккаунт — это кошелёк, карта или счёт. Создайте первый, и на главной появятся баланс и графики.", button: "Создать аккаунт" },
    transaction: { title: "Запишите первую операцию", text: "Доход или расход — и сюда придут итоги месяца и график.", button: "Добавить операцию" },
    budget: { title: "Задайте бюджет месяца", text: "Лимиты по категориям покажут остаток бюджета, превышения и серию дней без нарушений.", link: { href: "#/budget", title: "Открыть бюджет" } }
};

function renderInsight(model) {
    const insight = INSIGHTS[model.insight];
    if (!insight) return "";
    const action = insight.link
        ? `<a class="btn btn--primary" href="${insight.link.href}">${insight.link.title}</a>`
        : `<button type="button" class="btn btn--primary" data-action="add-transaction">${insight.button}</button>`;
    return `<section class="dash-insight" aria-label="С чего начать"><div><p class="dash-insight__title">${insight.title}</p><p class="dash-insight__text">${insight.text}</p></div>${action}</section>`;
}

/* ==============================
   #Карточки-метрики
   ============================== */
function card({ href, label, value, valueClass = "", sub = "", extra = "" }) {
    return `
        <a class="dash-card" href="${href}">
            <span class="dash-card__label">${escapeHtml(label)}</span>
            <span class="dash-card__value ${valueClass}">${value}</span>
            ${extra}
            ${sub ? `<span class="dash-card__sub">${sub}</span>` : ""}
        </a>`;
}

function renderCards(model) {
    const { currency, today } = model;
    const money = (value, options) => formatMoney(value, currency, options);
    const accountsWord = plural(model.balance.count, ["аккаунт", "аккаунта", "аккаунтов"]);

    // Остаток бюджета
    const budget = model.budgetCard;
    const budgetCard = budget
        ? card({
            href: "#/budget", label: "Остаток бюджета", value: `<span class="num">${money(budget.remaining)}</span>`,
            valueClass: budget.remaining < 0 ? "is-negative" : "",
            sub: `из ${money(budget.planned)} · ${STATUS_LABELS[budget.status]}`
        })
        : card({ href: "#/budget", label: "Остаток бюджета", value: "Не задан", sub: "Лимиты задаются в разделе «Бюджет»" });

    // Ближайший платёж
    const next = model.nextPayment;
    const nextCard = next
        ? card({
            href: next.source === "credit" ? "#/debts" : "#/autopays", label: "Ближайший платёж", value: `<span class="num">${money(next.amountMinor)}</span>`,
            sub: `${escapeHtml(next.title)} · ${next.overdue ? "просрочен" : escapeHtml(formatDayHeading(next.date, today))}`
        })
        : card({ href: "#/autopays", label: "Ближайший платёж", value: "Нет", sub: "В ближайшие 90 дней платежей нет" });

    // Главная цель
    const main = model.mainGoal;
    const goalCard = main
        ? card({
            href: "#/goals", label: "Главная цель", value: escapeHtml(main.goal.name),
            extra: `<span class="cr-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${main.progress.percent}" aria-label="Накоплено ${main.progress.percent} %"><span class="cr-progress__bar" style="width: ${main.progress.percent}%"></span></span>`,
            sub: `${main.progress.percent} % · ${money(main.goal.savedMinor)} из ${money(main.goal.targetMinor)}${main.perMonthMinor ? ` · откладывать ${money(main.perMonthMinor)} в месяц` : ""}`
        })
        : card({ href: "#/goals", label: "Главная цель", value: "Нет целей", sub: "Создайте цель в разделе «Цели»" });

    return `
        <div class="dash-cards">
            ${card({
                href: "#/transactions", label: "Общий баланс", value: `<span class="num">${money(model.balance.balanceMinor)}</span>`,
                sub: `${model.balance.count} ${accountsWord}${model.inGoalsMinor ? ` · в целях ${money(model.inGoalsMinor)}` : ""}`
            })}
            ${card({ href: "#/transactions", label: "Доходы за месяц", value: `<span class="num">${money(model.month.income)}</span>`, valueClass: "is-income" })}
            ${card({
                href: "#/transactions", label: "Расходы за месяц", value: `<span class="num">${money(model.month.expense)}</span>`, valueClass: "is-expense",
                sub: `Итог месяца: <span class="num">${money(model.month.net, { signed: true })}</span>`
            })}
            ${budgetCard}
            ${nextCard}
            ${goalCard}
        </div>`;
}

/* ==============================
   #График «Доходы / Расходы»
   ============================== */
function renderChartSvg(series, currency, period) {
    // Подписи оси: у дней — первое число и каждое пятое, у месяцев — все.
    return renderBarChart(series.buckets, series.max, {
        currency,
        titleId: "dash-chart-title",
        showLabel: (index) => period !== "month" || index === 0 || (index + 1) % 5 === 0,
        titleOf: (bucket) => period === "month"
            ? formatDayLong(bucket.key)
            : formatMonthTitle(Number(bucket.key.slice(0, 4)), Number(bucket.key.slice(5, 7)))
    });
}

function renderChart(model) {
    const { chart, currency } = model;
    const tabs = PERIODS.map((period) => `
        <button type="button" class="tabs__tab" role="tab" aria-selected="${period.id === chart.period}" data-action="set-period" data-period="${period.id}"
                tabindex="${period.id === chart.period ? 0 : -1}">${period.title}</button>`).join("");
    const empty = chart.series.totalIncome === 0 && chart.series.totalExpense === 0;
    const periodName = PERIODS.find((period) => period.id === chart.period).title.toLowerCase();

    // Для чтения с экрана: итоги словами и таблица значений.
    const rows = chart.series.buckets.filter((bucket) => bucket.income || bucket.expense).map((bucket) =>
        `<tr><th scope="row">${escapeHtml(bucket.key)}</th><td>${escapeHtml(formatMoney(bucket.income, currency))}</td><td>${escapeHtml(formatMoney(bucket.expense, currency))}</td></tr>`).join("");

    return `
        <section class="dash-panel dash-chart" aria-labelledby="dash-chart-title">
            <header class="dash-panel__head">
                <h2 class="dash-panel__title" id="dash-chart-title">Доходы и расходы, ${periodName}</h2>
                <div class="tabs dash-periods" role="tablist" aria-label="Период графика">${tabs}</div>
            </header>
            <div class="dash-legend">
                <span class="dash-legend__item"><i class="dash-dot dash-dot--income"></i>Доходы <b class="num">${formatMoney(chart.series.totalIncome, currency)}</b></span>
                <span class="dash-legend__item"><i class="dash-dot dash-dot--expense"></i>Расходы <b class="num">${formatMoney(chart.series.totalExpense, currency)}</b></span>
            </div>
            ${empty
                ? `<p class="dash-empty">За этот период операций нет.</p>`
                : `${renderChartSvg(chart.series, currency, chart.period)}
                   <table class="sr-only"><caption>Доходы и расходы по периодам</caption><thead><tr><th>Период</th><th>Доходы</th><th>Расходы</th></tr></thead><tbody>${rows}</tbody></table>`}
        </section>`;
}

/* ==============================
   #План и факт месяца
   ============================== */
function renderPlanFact(model) {
    const { planFact, currency } = model;
    const money = (value) => formatMoney(value, currency);
    const noPlan = planFact.state === "none";
    const fill = noPlan ? 0 : Math.min(100, Math.round(planFact.ratio * 100));
    const forecastAt = !noPlan && planFact.forecast != null ? Math.min(100, Math.round((planFact.forecast / planFact.planned) * 100)) : null;
    const stateText = {
        none: "План не задан", ok: "В норме", warn: "Близко к лимиту", over: "План превышен", "forecast-over": "По прогнозу выйдем за план"
    }[planFact.state];

    return `
        <section class="dash-panel dash-plan" aria-labelledby="dash-plan-title">
            <header class="dash-panel__head">
                <h2 class="dash-panel__title" id="dash-plan-title">План и факт месяца</h2>
                <span class="dash-state dash-state--${planFact.state}">${stateText}</span>
            </header>
            <div class="dash-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${fill}" aria-label="Потрачено ${fill} % от плана">
                <span class="dash-track__fill dash-track__fill--${planFact.state}" style="width: ${fill}%"></span>
                ${forecastAt != null ? `<span class="dash-track__mark" style="left: ${forecastAt}%" title="Прогноз на конец месяца"></span>` : ""}
            </div>
            <dl class="dash-plan__facts">
                <div><dt>Потрачено</dt><dd class="num">${money(planFact.spent)}</dd></div>
                <div><dt>Запланировано</dt><dd class="num">${noPlan ? "—" : money(planFact.planned)}</dd></div>
                <div><dt>Прогноз на конец месяца</dt><dd class="num">${planFact.forecast == null ? "—" : money(planFact.forecast)}</dd></div>
            </dl>
            ${noPlan ? `<p class="dash-hint">Задайте общий лимит или лимиты по категориям в <a href="#/budget">бюджете</a>: тогда здесь появится план.</p>`
                : planFact.forecast == null ? `<p class="dash-hint">Прогноз появится на третий день месяца.</p>` : ""}
        </section>`;
}

/* ==============================
   #Виджеты
   ============================== */
function renderUpcoming(model) {
    const { upcoming, currency, today } = model;
    const rows = upcoming.slice(0, 6).map((item) => `
        <li class="dash-list__item dash-list__item--two">
            <span class="dash-list__main">
                <span class="dash-list__name">${escapeHtml(item.title)}</span>
                <span class="dash-list__date">${item.overdue ? '<span class="cr-badge cr-badge--over">Просрочен</span>' : escapeHtml(formatDayHeading(item.date, today))}</span>
            </span>
            <span class="dash-list__amount dash-list__amount--${item.type} num">${formatMoney(item.type === "income" ? item.amountMinor : -item.amountMinor, currency, { signed: true })}</span>
        </li>`).join("");
    return `
        <section class="dash-panel" aria-labelledby="dash-upcoming-title">
            <header class="dash-panel__head"><h2 class="dash-panel__title" id="dash-upcoming-title">Ближайшие списания</h2><a class="link" href="#/autopays">Все</a></header>
            ${rows ? `<ul class="dash-list">${rows}</ul>` : `<p class="dash-empty">В ближайшие 14 дней платежей нет.</p>`}
        </section>`;
}

function renderOverruns(model) {
    const { overruns, currency, budgetSet } = model;
    const rows = overruns.rows.map((row) => `
        <li class="dash-list__item dash-list__item--two">
            <span class="dash-list__name">${escapeHtml(row.category?.icon ?? "")} ${escapeHtml(row.category?.name ?? "Без категории")}</span>
            <span class="dash-list__amount dash-list__amount--expense num">+${formatMoney(row.over, currency)}</span>
        </li>`).join("");
    const total = overruns.total ? `<li class="dash-list__item dash-list__item--two"><span class="dash-list__name"><b>Общий лимит месяца</b></span><span class="dash-list__amount dash-list__amount--expense num">+${formatMoney(overruns.total.over, currency)}</span></li>` : "";
    return `
        <section class="dash-panel" aria-labelledby="dash-over-title">
            <header class="dash-panel__head"><h2 class="dash-panel__title" id="dash-over-title">Превышения бюджета</h2><a class="link" href="#/budget">Бюджет</a></header>
            ${!budgetSet ? `<p class="dash-empty">Бюджет не задан.</p>`
                : rows || total ? `<ul class="dash-list">${total}${rows}</ul>` : `<p class="dash-empty">Превышений нет.</p>`}
        </section>`;
}

function renderStreak(model) {
    const { streak } = model;
    let body;
    if (!streak) body = `<p class="dash-empty">Задайте лимиты в бюджете, и здесь появится серия дней без превышения.</p>`;
    else {
        const word = plural(streak.days, ["день", "дня", "дней"]);
        const note = streak.violatedOn
            ? `Последнее превышение: ${escapeHtml(formatDayLong(streak.violatedOn))}.`
            : "В этом месяце превышений не было.";
        body = `<p class="dash-streak"><span class="dash-streak__value num">${streak.days}</span><span class="dash-streak__unit">${word} подряд без превышения бюджета</span></p><p class="dash-hint">${note}</p>`;
    }
    return `
        <section class="dash-panel" aria-labelledby="dash-streak-title">
            <header class="dash-panel__head"><h2 class="dash-panel__title" id="dash-streak-title">Серия без нарушений</h2></header>
            ${body}
        </section>`;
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

    return `
        ${renderInsight(model)}
        ${renderCards(model)}
        <div class="dash-row">
            ${renderChart(model)}
            ${renderPlanFact(model)}
        </div>
        <div class="dash-widgets">
            ${renderUpcoming(model)}
            ${renderOverruns(model)}
            ${renderStreak(model)}
        </div>`;
}
