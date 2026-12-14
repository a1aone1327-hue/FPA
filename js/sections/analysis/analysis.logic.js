/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Аналитика»: расчёты без DOM и Firebase. Раздел ничего не хранит, только вычисляет по операциям и бюджету.
 * Считаются только доходы и расходы: переводы, взносы в цели и операции по долгам в аналитику не входят
 * (так же, как в итогах «Операций», поэтому цифры совпадают). Проверяются в dev-tools/test-analysis.mjs.
 *
 * Экспортирует: KINDS, ALL_TIME_FROM, weekdayIndex, resolvePeriod, shiftAnchor, canShiftForward, periodLabel,
 * comparisonPeriods, dataRange, effectivePeriod, statsRange, periodTotals, compareValues, buildStructure, donutSlices, buildDynamics,
 * weekdayTotals, topExpenses, singleMonthOf, buildDeviations.
 */

/* ==============================
   #Импорты
   ============================== */
import { addDays, daysBetween, formatMonthTitle, monthRange, parseDateString, shiftMonth } from "../../utils/dates.js";

/* ==============================
   #Константы
   ============================== */
export const KINDS = Object.freeze([
    { id: "day", title: "День" },
    { id: "week", title: "Неделя" },
    { id: "month", title: "Месяц" },
    { id: "year", title: "Год" },
    { id: "all", title: "Всё время" },
    { id: "custom", title: "Свой период" }
]);

/** Нижняя граница запроса для «всего времени»: раньше приложение ничего не знает. */
export const ALL_TIME_FROM = "2000-01-01";

const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const MONTHS_GENITIVE_SHORT = ["янв.", "фев.", "мар.", "апр.", "мая", "июн.", "июл.", "авг.", "сен.", "окт.", "нояб.", "дек."];
const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const pad = (number) => String(number).padStart(2, "0");

/* ==============================
   #Даты
   ============================== */
/** День недели с понедельника: 0 — пн, 6 — вс. */
export function weekdayIndex(dateText) {
    return (parseDateString(dateText).getDay() + 6) % 7;
}

const partsOf = (dateText) => ({ year: Number(dateText.slice(0, 4)), month: Number(dateText.slice(5, 7)), day: Number(dateText.slice(8, 10)) });

/** Дата через `months` месяцев; день не выходит за конец месяца (29 февраля − 12 месяцев = 28 февраля). */
function addMonthsClamped(dateText, months) {
    const { year, month, day } = partsOf(dateText);
    const target = shiftMonth({ year, month }, months);
    const last = Number(monthRange(target.year, target.month).to.slice(8, 10));
    return `${target.year}-${pad(target.month)}-${pad(Math.min(day, last))}`;
}

const weekStart = (dateText) => addDays(dateText, -weekdayIndex(dateText));

/** Календарный месяц { from, to }, сдвинутый от месяца даты на delta месяцев. */
function monthShifted(dateText, delta) {
    const target = partsOf(addMonthsClamped(dateText, delta));
    return monthRange(target.year, target.month);
}

/* ==============================
   #Период
   ============================== */
/**
 * Период из выбора человека: { kind, from, to } (даты включительно).
 * selection: { kind, anchor — любой день внутри периода, custom: { from, to } }. «Всё время» — от ALL_TIME_FROM до сегодня.
 * Свой период с неверными датами заменяется месяцем якоря, чтобы раздел никогда не показывал пустой экран.
 */
export function resolvePeriod({ kind, anchor, custom }, today) {
    const { year, month } = partsOf(anchor);
    switch (kind) {
        case "day": return { kind, from: anchor, to: anchor };
        case "week": return { kind, from: weekStart(anchor), to: addDays(weekStart(anchor), 6) };
        case "year": return { kind, from: `${year}-01-01`, to: `${year}-12-31` };
        case "all": return { kind, from: ALL_TIME_FROM, to: today };
        case "custom": {
            const valid = custom && parseDateString(custom.from) && parseDateString(custom.to) && custom.from <= custom.to;
            if (valid) return { kind, from: custom.from, to: custom.to };
            return { kind, ...monthRange(year, month) };
        }
        default: return { kind: "month", ...monthRange(year, month) };
    }
}

/** Сдвиг якоря на delta периодов (−1 — назад, 1 — вперёд). Для «всего времени» и своего периода якорь не меняется. */
export function shiftAnchor(kind, anchor, delta) {
    switch (kind) {
        case "day": return addDays(anchor, delta);
        case "week": return addDays(anchor, 7 * delta);
        case "month": return addMonthsClamped(anchor, delta).slice(0, 8) + "01";
        case "year": return addMonthsClamped(anchor, 12 * delta);
        default: return anchor;
    }
}

/** В будущее листать нельзя: кнопка «вперёд» доступна, пока период не дошёл до сегодняшнего дня. */
export function canShiftForward(period, today) {
    return ["day", "week", "month", "year"].includes(period.kind) && period.to < today;
}

const formatShortDate = (dateText, withYear) => {
    const { year, month, day } = partsOf(dateText);
    return `${day} ${MONTHS_GENITIVE_SHORT[month - 1]}${withYear ? ` ${year}` : ""}`;
};

/** Подпись периода для заголовка: «Декабрь 2026», «7–13 дек. 2026», «5 декабря 2026», «2026 год», «Всё время». */
export function periodLabel(period) {
    const { from, to } = period;
    const a = partsOf(from);
    const b = partsOf(to);
    switch (period.kind) {
        case "month": return formatMonthTitle(a.year, a.month);
        case "year": return `${a.year} год`;
        case "all": return "Всё время";
        case "day": return `${formatShortDate(from, false)} ${a.year}`;
        default:
            if (a.year !== b.year) return `${formatShortDate(from, true)} – ${formatShortDate(to, true)}`;
            if (a.month === b.month) return `${a.day}–${b.day} ${MONTHS_GENITIVE_SHORT[b.month - 1]} ${b.year}`;
            return `${formatShortDate(from, false)} – ${formatShortDate(to, false)} ${b.year}`;
    }
}

/**
 * С чем сравнивать: { previous, yearAgo } — периоды { from, to } или null.
 * previous — период такой же длины сразу перед текущим (для месяца — прошлый календарный месяц, для года — прошлый год),
 * yearAgo — те же даты год назад. «Всё время» не сравнивается; для года «прошлый период» и «год назад» — одно и то же,
 * поэтому остаётся только previous.
 */
export function comparisonPeriods(period) {
    const { kind, from, to } = period;
    if (kind === "all") return { previous: null, yearAgo: null };

    let previous;
    if (kind === "month") previous = monthShifted(from, -1);
    else if (kind === "year") previous = { from: addMonthsClamped(from, -12), to: addMonthsClamped(to, -12) };
    else {
        const length = daysBetween(from, to) + 1;
        previous = { from: addDays(from, -length), to: addDays(from, -1) };
    }
    const yearAgo = kind === "year" ? null
        : kind === "month" ? monthShifted(from, -12)
            : { from: addMonthsClamped(from, -12), to: addMonthsClamped(to, -12) };
    return { previous, yearAgo };
}

/** Какие операции нужно загрузить: от самой ранней даты из периода и сравнений до конца периода. */
export function dataRange(period, comparisons) {
    const froms = [period.from, comparisons.previous?.from, comparisons.yearAgo?.from].filter(Boolean);
    return { from: froms.reduce((min, value) => (value < min ? value : min)), to: period.to };
}

/** Для «всего времени» начало — день первой операции (а не ALL_TIME_FROM); пустая история — один день сегодняшний. */
export function effectivePeriod(period, txList) {
    if (period.kind !== "all") return period;
    const dates = txList.filter((tx) => tx.type === "income" || tx.type === "expense").map((tx) => tx.date);
    const first = dates.reduce((min, value) => (value < min ? value : min), period.to);
    return { ...period, from: first };
}

/**
 * Период для средних значений: до сегодняшнего дня. Будущие дни текущего месяца не должны «разбавлять» среднее
 * (в декабре пять вторников, но если прошёл один, среднее считается по одному).
 */
export function statsRange(period, today) {
    return { from: period.from, to: period.to > today ? today : period.to };
}

/* ==============================
   #Итоги и сравнение
   ============================== */
const inRange = (tx, from, to) => tx.date >= from && tx.date <= to;
const isMoney = (tx) => tx.type === "income" || tx.type === "expense";

/** Итоги периода: { income, expense, net, count, savingsRate }. savingsRate — доля сбережённого от дохода, % (null без дохода). */
export function periodTotals(txList, from, to) {
    let income = 0;
    let expense = 0;
    let count = 0;
    for (const tx of txList) {
        if (!isMoney(tx) || !inRange(tx, from, to)) continue;
        count += 1;
        if (tx.type === "income") income += tx.amountMinor;
        else expense += tx.amountMinor;
    }
    const net = income - expense;
    return { income, expense, net, count, savingsRate: income > 0 ? Math.round((net / income) * 100) : null };
}

/** Изменение к прошлому значению: { delta, percent }. percent — null, если сравнивать не с чем (прошлое значение 0). */
export function compareValues(current, previous) {
    if (previous == null) return null;
    const delta = current - previous;
    return { delta, percent: previous > 0 ? Math.round((delta / previous) * 100) : null };
}

/* ==============================
   #Структура по категориям
   ============================== */
/** Верхняя категория для суммирования: у подкатегории — её родитель, у остальных — она сама, у неизвестной — «Без категории». */
function topCategoryOf(categoryId, categoriesById) {
    const category = categoriesById.get(categoryId);
    if (!category) return { id: "_none", name: "Без категории", icon: "❓", color: null, own: "_none" };
    const parent = category.parentId ? categoriesById.get(category.parentId) : null;
    return { ...(parent ?? category), own: category.id };
}

function groupByCategory(txList, from, to, type, categoriesById) {
    const groups = new Map();
    let total = 0;
    for (const tx of txList) {
        if (tx.type !== type || !inRange(tx, from, to)) continue;
        const top = topCategoryOf(tx.categoryId, categoriesById);
        const group = groups.get(top.id) ?? { id: top.id, name: top.name, icon: top.icon, color: top.color ?? null, amount: 0, own: new Map() };
        group.amount += tx.amountMinor;
        group.own.set(top.own, (group.own.get(top.own) ?? 0) + tx.amountMinor);
        groups.set(top.id, group);
        total += tx.amountMinor;
    }
    return { groups, total };
}

/**
 * Структура расходов (type «expense») или доходов («income») по категориям за период:
 * { total, rows: [{ id, name, icon, color, amount, share, previous, deltaPercent, children }] } по убыванию суммы.
 * Подкатегории входят в свою родительскую категорию; children — разбивка внутри неё (траты прямо в родительской
 * категории при наличии подкатегорий — строка «Без подкатегории»). previousList — операции предыдущего периода
 * ({ list, from, to }) для сравнения; share — доля от общей суммы, %.
 */
export function buildStructure(txList, { from, to }, type, categoriesById, previousList = null) {
    const { groups, total } = groupByCategory(txList, from, to, type, categoriesById);
    const before = previousList ? groupByCategory(previousList.list, previousList.from, previousList.to, type, categoriesById).groups : null;

    const rows = [...groups.values()].map((group) => {
        const children = [...group.own.entries()]
            .filter(([ownId]) => ownId !== group.id || group.own.size > 1)
            .map(([ownId, amount]) => {
                const category = categoriesById.get(ownId);
                return {
                    id: ownId,
                    name: ownId === group.id ? "Без подкатегории" : category?.name ?? "Без категории",
                    icon: ownId === group.id ? "" : category?.icon ?? "",
                    amount,
                    share: group.amount > 0 ? Math.round((amount / group.amount) * 100) : 0
                };
            })
            .sort((a, b) => b.amount - a.amount);
        const previous = before ? (before.get(group.id)?.amount ?? 0) : null;
        return {
            id: group.id, name: group.name, icon: group.icon, color: group.color, amount: group.amount,
            share: total > 0 ? Math.round((group.amount / total) * 100) : 0,
            previous,
            deltaPercent: previous > 0 ? Math.round(((group.amount - previous) / previous) * 100) : null,
            children: children.length > 1 || (children.length === 1 && children[0].id !== group.id) ? children : []
        };
    }).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, "ru"));

    return { total, rows };
}

/** Сектора кольцевой диаграммы: крупнейшие max категорий, остальное — одним сектором «Остальное» (id «_rest», без цвета). */
export function donutSlices(rows, total, max = 6) {
    if (total <= 0) return [];
    const head = rows.slice(0, max).map((row) => ({ id: row.id, name: row.name, color: row.color, amount: row.amount, share: row.amount / total }));
    const rest = rows.slice(max).reduce((sum, row) => sum + row.amount, 0);
    return rest > 0 ? [...head, { id: "_rest", name: "Остальное", color: null, amount: rest, share: rest / total }] : head;
}

/* ==============================
   #Динамика
   ============================== */
/** Крупность столбцов: до 31 дня — по дням, до 120 дней — по неделям, дальше — по месяцам. */
function granularityFor(from, to) {
    const days = daysBetween(from, to) + 1;
    return days <= 31 ? "day" : days <= 120 ? "week" : "month";
}

/**
 * Доходы и расходы по корзинам для графика: { granularity, buckets: [{ key, label, from, to, income, expense }],
 * totalIncome, totalExpense, max }. Подписи месяцев получают год, если период длиннее года.
 */
export function buildDynamics(txList, from, to) {
    const granularity = granularityFor(from, to);
    const buckets = [];

    if (granularity === "day") {
        for (let date = from; date <= to; date = addDays(date, 1)) buckets.push({ key: date, label: String(partsOf(date).day), from: date, to: date });
    } else if (granularity === "week") {
        for (let start = weekStart(from); start <= to; start = addDays(start, 7)) {
            buckets.push({ key: start, label: `${partsOf(start).day}.${pad(partsOf(start).month)}`, from: start < from ? from : start, to: addDays(start, 6) > to ? to : addDays(start, 6) });
        }
    } else {
        const withYear = daysBetween(from, to) > 366;
        for (let month = { year: partsOf(from).year, month: partsOf(from).month }; `${month.year}-${pad(month.month)}` <= to.slice(0, 7); month = shiftMonth(month, 1)) {
            const range = monthRange(month.year, month.month);
            buckets.push({
                key: `${month.year}-${pad(month.month)}`,
                label: `${MONTHS_SHORT[month.month - 1]}${withYear ? ` ${String(month.year).slice(2)}` : ""}`,
                from: range.from < from ? from : range.from,
                to: range.to > to ? to : range.to
            });
        }
    }

    for (const bucket of buckets) { bucket.income = 0; bucket.expense = 0; }
    for (const tx of txList) {
        if (!isMoney(tx) || !inRange(tx, from, to)) continue;
        const bucket = buckets.find((item) => tx.date >= item.from && tx.date <= item.to);
        if (!bucket) continue;
        if (tx.type === "income") bucket.income += tx.amountMinor;
        else bucket.expense += tx.amountMinor;
    }
    return {
        granularity,
        buckets,
        totalIncome: buckets.reduce((sum, bucket) => sum + bucket.income, 0),
        totalExpense: buckets.reduce((sum, bucket) => sum + bucket.expense, 0),
        max: Math.max(0, ...buckets.map((bucket) => Math.max(bucket.income, bucket.expense)))
    };
}

/* ==============================
   #Дни недели и крупные траты
   ============================== */
/**
 * Расходы по дням недели за период: [{ label, expense, average, days }] с понедельника. average — в среднем
 * за один такой день периода (сумма / число таких дней), days — сколько таких дней в периоде.
 */
export function weekdayTotals(txList, from, to) {
    const days = new Array(7).fill(0);
    for (let date = from; date <= to; date = addDays(date, 1)) days[weekdayIndex(date)] += 1;
    const sums = new Array(7).fill(0);
    for (const tx of txList) {
        if (tx.type === "expense" && inRange(tx, from, to)) sums[weekdayIndex(tx.date)] += tx.amountMinor;
    }
    return WEEKDAYS.map((label, index) => ({ label, expense: sums[index], days: days[index], average: days[index] ? Math.round(sums[index] / days[index]) : 0 }));
}

/** Самые крупные расходы периода: [{ tx, category }], по убыванию суммы, при равенстве — более новые первыми. */
export function topExpenses(txList, { from, to }, categoriesById, limit = 10) {
    return txList
        .filter((tx) => tx.type === "expense" && inRange(tx, from, to))
        .sort((a, b) => b.amountMinor - a.amountMinor || b.date.localeCompare(a.date))
        .slice(0, limit)
        .map((tx) => ({ tx, category: categoriesById.get(tx.categoryId) ?? null }));
}

/* ==============================
   #Отклонения от плана
   ============================== */
/** Если период — ровно один календарный месяц, возвращает { year, month }, иначе null: бюджет задаётся по месяцам. */
export function singleMonthOf(period) {
    const { year, month } = partsOf(period.from);
    const range = monthRange(year, month);
    return period.from === range.from && period.to === range.to ? { year, month } : null;
}

/**
 * Отклонения план/факт по лимитам категорий из результата бюджета (computeBudget): те же цифры, что в «Бюджете».
 * Строки по убыванию превышения: { category, limit, spent, diff, percent, status }. diff — потрачено минус лимит
 * (больше нуля — превышение), percent — diff от лимита, %. total — общий лимит месяца или null.
 */
export function buildDeviations(result) {
    const rows = result.rows
        .map((row) => ({
            category: row.category, limit: row.limitMinor, spent: row.spent, diff: row.spent - row.limitMinor,
            percent: row.limitMinor > 0 ? Math.round(((row.spent - row.limitMinor) / row.limitMinor) * 100) : null, status: row.status
        }))
        .sort((a, b) => b.diff - a.diff);
    const total = result.plannedTotal == null ? null : {
        limit: result.plannedTotal, spent: result.expenseTotal, diff: result.expenseTotal - result.plannedTotal,
        percent: result.plannedTotal > 0 ? Math.round(((result.expenseTotal - result.plannedTotal) / result.plannedTotal) * 100) : null,
        status: result.totalStatus
    };
    return { rows, total };
}
