/* ==============================
   #Описание
   ============================== */
/*
 * Общий линейный график остатка денег на встроенном SVG, без библиотек. Умеет отрицательные значения, одну или две
 * линии (прогноз и сценарий), линию порога (нуль) и отметку кассового разрыва. Возвращает строку разметки:
 * подписи экранируются здесь. Стили — классы fc-* в css/sections/analysis.css (подключён на всех страницах).
 *
 * Экспортирует: renderLineChart, niceScale.
 * Зависит от: utils/html.js, utils/money.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { escapeHtml } from "../utils/html.js";
import { formatCompact, formatMoney } from "../utils/money.js";

/* ==============================
   #Константы
   ============================== */
const CHART = Object.freeze({ width: 640, height: 260, left: 66, right: 10, top: 12, bottom: 26 });
const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const STEPS = [1, 2, 2.5, 5, 10];

/* ==============================
   #Шкала
   ============================== */
/**
 * Круглая шкала оси: { min, max, step }. Границы кратны шагу, диапазон не уже [min, max], отметок не больше
 * ticks + 2. Если значения совпадают, диапазон раздвигается, чтобы график не вырождался в линию.
 */
export function niceScale(min, max, ticks = 4) {
    let low = min;
    let high = max;
    if (low === high) {
        const pad = Math.max(Math.abs(low) * 0.1, 10_000);
        low -= pad;
        high += pad;
    }
    const rough = (high - low) / ticks;
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    for (let power = 0; power < 3; power += 1) {
        for (const factor of STEPS) {
            const step = factor * magnitude * 10 ** power;
            const first = Math.floor(low / step) * step;
            const last = Math.ceil(high / step) * step;
            if (Math.round((last - first) / step) <= ticks + 2) return { min: first, max: last, step };
        }
    }
    return { min: low, max: high, step: (high - low) / ticks };
}

/* ==============================
   #Вспомогательные
   ============================== */
const signedCompact = (value) => `${value < 0 ? "−" : ""}${formatCompact(value)}`;

/* ==============================
   #Экспорт
   ============================== */
/**
 * series — [{ id, className, points: [{ date, balance }] }]: все линии на одних и тех же днях; первая — основная.
 * options: { currency, threshold — линия порога (нуль), gap — { date, balance } отметка разрыва или null, titleId }.
 */
export function renderLineChart(series, { currency, threshold = 0, gap = null, titleId }) {
    const base = series[0].points;
    const values = series.flatMap((line) => line.points.map((point) => point.balance));
    const scale = niceScale(Math.min(...values), Math.max(...values), 4);
    const innerW = CHART.width - CHART.left - CHART.right;
    const innerH = CHART.height - CHART.top - CHART.bottom;
    const x = (index) => CHART.left + (base.length > 1 ? (innerW * index) / (base.length - 1) : innerW / 2);
    const y = (value) => CHART.top + innerH - ((value - scale.min) / (scale.max - scale.min)) * innerH;

    const grid = [];
    for (let value = scale.min; value <= scale.max + scale.step / 2; value += scale.step) {
        grid.push(`<line class="fc-grid" x1="${CHART.left}" x2="${CHART.width - CHART.right}" y1="${y(value)}" y2="${y(value)}"/>
            <text class="dash-axis" x="${CHART.left - 6}" y="${y(value) + 4}" text-anchor="end">${signedCompact(value)}</text>`);
    }

    // Подписи по оси X: первые числа месяцев; на длинном горизонте — каждый второй или третий.
    const starts = base.map((point, index) => ({ point, index })).filter(({ point }) => point.date.endsWith("-01"));
    const every = Math.max(1, Math.ceil(starts.length / 8));
    const labels = starts.filter((_, order) => order % every === 0).map(({ point, index }) =>
        `<text class="dash-axis" x="${x(index)}" y="${CHART.height - 8}" text-anchor="middle">${MONTHS_SHORT[Number(point.date.slice(5, 7)) - 1]}</text>`).join("");

    const lines = series.map((line) => {
        const path = line.points.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(point.balance).toFixed(1)}`).join(" ");
        return `<path class="fc-line ${escapeHtml(line.className)}" d="${path}"/>`;
    }).join("");

    const thresholdLine = threshold >= scale.min && threshold <= scale.max
        ? `<line class="fc-threshold" x1="${CHART.left}" x2="${CHART.width - CHART.right}" y1="${y(threshold)}" y2="${y(threshold)}"/>` : "";
    const gapIndex = gap ? base.findIndex((point) => point.date === gap.date) : -1;
    const gapMark = gapIndex >= 0
        ? `<circle class="fc-gap" cx="${x(gapIndex)}" cy="${y(gap.balance)}" r="5"><title>${escapeHtml(gap.date)}: ${escapeHtml(formatMoney(gap.balance, currency))}</title></circle>` : "";

    return `<svg class="fc-chart" viewBox="0 0 ${CHART.width} ${CHART.height}" preserveAspectRatio="xMidYMid meet" role="img" aria-labelledby="${escapeHtml(titleId)}">${grid.join("")}${thresholdLine}${lines}${gapMark}${labels}</svg>`;
}
