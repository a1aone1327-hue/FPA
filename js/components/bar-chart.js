/* ==============================
   #Описание
   ============================== */
/*
 * Общий столбчатый график «доходы и расходы» на встроенном SVG, без библиотек. Им пользуются «Главная» и «Аналитика».
 * Цвета берутся из токенов через классы dash-bar--income и dash-bar--expense (стили в css/sections/dashboard.css,
 * они подключены на всех страницах). Возвращает строку разметки: подписи и подсказки экранируются здесь.
 *
 * Экспортирует: renderBarChart, niceMax.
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
const CHART = Object.freeze({ width: 640, height: 240, left: 62, right: 8, top: 12, bottom: 26 });

/* ==============================
   #Вспомогательные
   ============================== */
/** Верхняя граница оси: ближайшее «круглое» число (1, 2, 5 × 10^k рублей) не меньше максимума, в минимальных единицах. */
export function niceMax(maxMinor) {
    const rubles = Math.max(maxMinor / 100, 1);
    const magnitude = 10 ** Math.floor(Math.log10(rubles));
    const step = [1, 2, 5, 10].find((factor) => factor * magnitude >= rubles);
    return step * magnitude * 100;
}

/* ==============================
   #Экспорт
   ============================== */
/**
 * buckets — [{ label, income, expense, ... }]; max — наибольшее значение среди столбцов (минимальные единицы).
 * options: { currency, titleOf(bucket, index) — подсказка к столбцу, showLabel(index) — показывать ли подпись оси,
 * titleId — id заголовка, на который ссылается график для чтения с экрана }.
 */
export function renderBarChart(buckets, max, { currency, titleOf, showLabel = () => true, titleId }) {
    const innerW = CHART.width - CHART.left - CHART.right;
    const innerH = CHART.height - CHART.top - CHART.bottom;
    const top = niceMax(max);
    const group = innerW / buckets.length;
    const barW = Math.min(group * 0.36, 18);
    const y = (value) => CHART.top + innerH - (value / top) * innerH;

    const grid = [0, 1, 2, 3, 4].map((step) => {
        const value = (top / 4) * step;
        return `<line class="dash-grid" x1="${CHART.left}" x2="${CHART.width - CHART.right}" y1="${y(value)}" y2="${y(value)}"/>
            <text class="dash-axis" x="${CHART.left - 6}" y="${y(value) + 4}" text-anchor="end">${formatCompact(value)}</text>`;
    }).join("");

    const bars = buckets.map((bucket, index) => {
        const center = CHART.left + group * index + group / 2;
        const incomeH = (bucket.income / top) * innerH;
        const expenseH = (bucket.expense / top) * innerH;
        const label = showLabel(index)
            ? `<text class="dash-axis" x="${center}" y="${CHART.height - 8}" text-anchor="middle">${escapeHtml(bucket.label)}</text>` : "";
        return `
            <g>
                <title>${escapeHtml(titleOf(bucket, index))}: доходы ${escapeHtml(formatMoney(bucket.income, currency))}, расходы ${escapeHtml(formatMoney(bucket.expense, currency))}</title>
                <rect class="dash-bar dash-bar--income" x="${center - barW - 1}" y="${CHART.top + innerH - incomeH}" width="${barW}" height="${incomeH}" rx="2"/>
                <rect class="dash-bar dash-bar--expense" x="${center + 1}" y="${CHART.top + innerH - expenseH}" width="${barW}" height="${expenseH}" rx="2"/>
                ${label}
            </g>`;
    }).join("");

    return `<svg class="dash-chart__svg" viewBox="0 0 ${CHART.width} ${CHART.height}" preserveAspectRatio="xMidYMid meet" role="img" aria-labelledby="${escapeHtml(titleId)}">${grid}${bars}</svg>`;
}
