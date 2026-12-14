/* ==============================
   #Описание
   ============================== */
/*
 * Прогноз остатка денег: расчёты без DOM и Firebase. Нужны «Аналитике» и (позже) уведомлениям и «умному прогнозу».
 * Суммы — целые в минимальных единицах валюты (копейки).
 *
 * ИЗ ЧЕГО СОСТОИТ ПРОГНОЗ. Остаток аккаунтов сегодня, затем день за днём, начиная с завтрашнего:
 *   1) ТОЧНЫЕ платежи по расписанию: будущие операции действующих автоплатежей (доходы и расходы) и платежи по
 *      действующим кредитам (по графику; просроченный платёж попадает на первый день прогноза);
 *   2) ПРИБЛИЗИТЕЛЬНЫЙ фон: средний месячный темп «обычных» расходов и доходов за последние три полных месяца
 *      (без операций, созданных автоплатежами и платежами по кредитам: они уже учтены точно в п. 1),
 *      равномерно распределённый по дням месяца.
 * В прогноз НЕ входят: долги между людьми, взносы в цели, разовые крупные покупки и доходы, которых раньше не было.
 * Это ориентир, а не обещание: чем ровнее вы тратили раньше, тем он точнее.
 *
 * Горизонт: остаток текущего месяца и ещё `months` календарных месяцев.
 * Кассовый разрыв — первый день, когда остаток ниже порога (по умолчанию нуля).
 *
 * Экспортирует: HISTORY_MONTHS, historyRange, isOrdinary, averageMonthly, categoryAverages, fixedEvents, simulate,
 * runForecast, compareScenario, validateScenario.
 */

/* ==============================
   #Импорты
   ============================== */
import { addDays, monthRange, shiftMonth } from "../utils/dates.js";
import { getAutopayPhase, listOccurrences } from "./autopays.model.js";
import { scheduleWithDates } from "./credits.model.js";

/* ==============================
   #Константы
   ============================== */
export const HISTORY_MONTHS = 3;

const pad = (number) => String(number).padStart(2, "0");
const monthKey = ({ year, month }) => `${year}-${pad(month)}`;
const monthOf = (dateText) => ({ year: Number(dateText.slice(0, 4)), month: Number(dateText.slice(5, 7)) });

/* ==============================
   #История
   ============================== */
/** Какие операции нужны для средних: три ПОЛНЫХ месяца перед текущим. { from, to }. */
export function historyRange(today) {
    const current = monthOf(today);
    const start = shiftMonth(current, -HISTORY_MONTHS);
    const end = shiftMonth(current, -1);
    return { from: monthRange(start.year, start.month).from, to: monthRange(end.year, end.month).to };
}

/** «Обычная» операция: доход или расход, созданный человеком (не автоплатежом и не платежом по кредиту). */
export const isOrdinary = (tx) => (tx.type === "expense" || tx.type === "income") && !tx.autopayId && !tx.creditId;

/**
 * Средний месячный темп обычных расходов и доходов: { expenseMinor, incomeMinor, months }.
 * months — сколько полных месяцев истории учтено (от месяца первой операции, не больше трёх); 0 — истории нет,
 * средние нулевые. Операции вне трёх полных месяцев перед сегодняшним днём игнорируются.
 */
export function averageMonthly(txList, today) {
    const { from, to } = historyRange(today);
    const inHistory = txList.filter((tx) => (tx.type === "expense" || tx.type === "income") && tx.date >= from && tx.date <= to);
    if (!inHistory.length) return { expenseMinor: 0, incomeMinor: 0, months: 0 };

    const firstMonth = inHistory.map((tx) => tx.date.slice(0, 7)).sort()[0];
    const last = shiftMonth(monthOf(today), -1);
    const first = monthOf(`${firstMonth}-01`);
    const months = Math.min(HISTORY_MONTHS, (last.year - first.year) * 12 + (last.month - first.month) + 1);

    let expense = 0;
    let income = 0;
    for (const tx of inHistory) {
        if (!isOrdinary(tx)) continue;
        if (tx.type === "expense") expense += tx.amountMinor;
        else income += tx.amountMinor;
    }
    return { expenseMinor: Math.round(expense / months), incomeMinor: Math.round(income / months), months };
}

/**
 * Средние месячные обычные расходы по категориям (подкатегории входят в родительскую): [{ id, name, icon, avgMinor }]
 * по убыванию. Нужны для сценария «сократить категорию». Те же месяцы истории, что у averageMonthly.
 */
export function categoryAverages(txList, today, categoriesById) {
    const { months } = averageMonthly(txList, today);
    if (!months) return [];
    const { from, to } = historyRange(today);
    const sums = new Map();
    for (const tx of txList) {
        if (tx.type !== "expense" || !isOrdinary(tx) || tx.date < from || tx.date > to) continue;
        const category = categoriesById.get(tx.categoryId);
        const top = category?.parentId ? categoriesById.get(category.parentId) ?? category : category;
        const id = top?.id ?? "_none";
        const entry = sums.get(id) ?? { id, name: top?.name ?? "Без категории", icon: top?.icon ?? "❓", total: 0 };
        entry.total += tx.amountMinor;
        sums.set(id, entry);
    }
    return [...sums.values()]
        .map((entry) => ({ id: entry.id, name: entry.name, icon: entry.icon, avgMinor: Math.round(entry.total / months) }))
        .sort((a, b) => b.avgMinor - a.avgMinor || a.name.localeCompare(b.name, "ru"));
}

/* ==============================
   #Точные события
   ============================== */
/**
 * Будущие платежи по расписанию в днях from…to включительно: [{ date, amountMinor (доход +, расход −), kind, title }].
 * Автоплатежи — только действующие, начиная с курсора nextDate (то, что до него, уже создано как операции).
 * Кредиты — только действующие и не в архиве, по оставшемуся графику; платёж с прошедшей датой (просрочка)
 * ставится на первый день прогноза (from).
 */
export function fixedEvents({ autopays, credits, from, to }) {
    const events = [];
    for (const rule of autopays) {
        if (getAutopayPhase(rule) !== "active") continue;
        const start = rule.nextDate > from ? rule.nextDate : from;
        for (const date of listOccurrences(rule, start, to)) {
            events.push({ date, amountMinor: rule.type === "income" ? rule.amountMinor : -rule.amountMinor, kind: "autopay", title: rule.name });
        }
    }
    for (const credit of credits) {
        if (credit.status !== "active" || credit.archived) continue;
        for (const row of scheduleWithDates(credit)) {
            const date = row.date < from ? from : row.date;
            if (date > to) break;
            events.push({ date, amountMinor: -row.paymentMinor, kind: "credit", title: credit.name });
        }
    }
    return events.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, "ru"));
}

/* ==============================
   #Симуляция
   ============================== */
/**
 * День за днём от завтрашнего до конца горизонта.
 * params: { startBalance, today, months, events, variable: { expenseMinor, incomeMinor }, threshold = 0 }.
 * Месячный фон делится по дням месяца так, что за полный месяц набегает ровно заданная сумма
 * (накопительное округление), а в первом (неполном) месяце считаются только оставшиеся дни.
 * Возвращает { points: [{ date, balance }], months: [{ key, income, expense, fixedExpense, variableExpense, net, endBalance, minBalance }],
 * endBalance, min: { date, balance }, gap: { date, balance, shortfall } | null }.
 */
export function simulate({ startBalance, today, months, events, variable, threshold = 0 }) {
    const current = monthOf(today);
    const lastMonth = shiftMonth(current, months);
    const end = monthRange(lastMonth.year, lastMonth.month).to;

    const byDate = new Map();
    for (const event of events) byDate.set(event.date, [...(byDate.get(event.date) ?? []), event]);

    const buckets = new Map();
    const bucketOf = (date) => {
        const key = date.slice(0, 7);
        if (!buckets.has(key)) buckets.set(key, { key, income: 0, expense: 0, fixedExpense: 0, variableExpense: 0, net: 0, endBalance: 0, minBalance: Infinity });
        return buckets.get(key);
    };

    let balance = startBalance;
    let min = { date: today, balance };
    let gap = null;
    const points = [];

    for (let date = addDays(today, 1); date <= end; date = addDays(date, 1)) {
        const dayOfMonth = Number(date.slice(8, 10));
        const days = Number(monthRange(Number(date.slice(0, 4)), Number(date.slice(5, 7))).to.slice(8, 10));
        const share = (total) => Math.round((total * dayOfMonth) / days) - Math.round((total * (dayOfMonth - 1)) / days);
        const bucket = bucketOf(date);

        for (const event of byDate.get(date) ?? []) {
            if (event.amountMinor >= 0) bucket.income += event.amountMinor;
            else { bucket.expense -= event.amountMinor; bucket.fixedExpense -= event.amountMinor; }
            balance += event.amountMinor;
        }
        const spend = share(variable.expenseMinor);
        const earn = share(variable.incomeMinor);
        bucket.expense += spend;
        bucket.variableExpense += spend;
        bucket.income += earn;
        balance += earn - spend;

        bucket.minBalance = Math.min(bucket.minBalance, balance);
        bucket.endBalance = balance;
        if (balance < min.balance) min = { date, balance };
        if (!gap && balance < threshold) gap = { date, balance, shortfall: threshold - balance };
        points.push({ date, balance });
    }

    const list = [...buckets.values()].map((bucket) => ({ ...bucket, net: bucket.income - bucket.expense }));
    return { points, months: list, endBalance: balance, min, gap };
}

/* ==============================
   #Прогноз и сценарий
   ============================== */
/**
 * Полный прогноз по данным приложения.
 * params: { today, startBalance, months, autopays, credits, txList, threshold, reductionMinor }.
 * reductionMinor — на сколько в месяц сокращены обычные расходы (сценарий), по умолчанию 0.
 * Возвращает результат simulate() плюс assumptions: { variable, historyMonths, fixedCount }.
 */
export function runForecast({ today, startBalance, months, autopays, credits, txList, threshold = 0, reductionMinor = 0 }) {
    const current = monthOf(today);
    const lastMonth = shiftMonth(current, months);
    const from = addDays(today, 1);
    const to = monthRange(lastMonth.year, lastMonth.month).to;
    const average = averageMonthly(txList, today);
    const events = fixedEvents({ autopays, credits, from, to });
    const variable = { expenseMinor: Math.max(0, average.expenseMinor - reductionMinor), incomeMinor: average.incomeMinor };
    const result = simulate({ startBalance, today, months, events, variable, threshold });
    return { ...result, assumptions: { variable, historyMonths: average.months, fixedCount: events.length, baseExpenseMinor: average.expenseMinor } };
}

/**
 * Сравнение с базовым прогнозом: { endDelta, gapBefore, gapAfter, resolved, monthsDelta }.
 * endDelta — на сколько больше денег в конце горизонта; resolved — сценарий устраняет кассовый разрыв.
 */
export function compareScenario(base, scenario) {
    return {
        endDelta: scenario.endBalance - base.endBalance,
        gapBefore: base.gap,
        gapAfter: scenario.gap,
        resolved: Boolean(base.gap) && !scenario.gap
    };
}

/**
 * Проверка сценария «сократить категорию на X %»: { errors, reductionMinor }.
 * categories — результат categoryAverages(); percent — число от 1 до 100.
 */
export function validateScenario({ categoryId, percent }, categories) {
    const errors = {};
    const category = categories.find((item) => item.id === categoryId);
    if (!category) errors.categoryId = "Выберите категорию.";
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) errors.percent = "Процент — целое число от 1 до 100.";
    return { errors, reductionMinor: category && !errors.percent ? Math.round((category.avgMinor * percent) / 100) : 0 };
}
