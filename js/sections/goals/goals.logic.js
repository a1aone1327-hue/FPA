/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Цели»: правила интерфейса без DOM и Firebase.
 * Проверяются в dev-tools/test-goals-ui.mjs.
 *
 * Экспортирует: TABS, SORTS, DEFAULT_VIEW, getDeadlineLabel, describeVerdict, monthlyNet,
 * getMoveAccountOptions, getWriteErrorMessage.
 */

/* ==============================
   #Импорты
   ============================== */
import { formatMoney } from "../../utils/money.js";
import { addDays, daysBetween, formatDayLong } from "../../utils/dates.js";

/* ==============================
   #Константы
   ============================== */
export const TABS = Object.freeze([
    { id: "active", title: "В работе" },
    { id: "achieved", title: "Достигнутые" },
    { id: "archived", title: "Архив" }
]);

export const SORTS = Object.freeze([
    { id: "progress", title: "По прогрессу" },
    { id: "deadline", title: "По сроку" },
    { id: "name", title: "По названию" },
    { id: "created", title: "Сначала новые" }
]);

export const DEFAULT_VIEW = Object.freeze({ tab: "active", sort: "progress", query: "" });

/* ==============================
   #Срок
   ============================== */
const plural = (n, forms) => {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return forms[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1];
    return forms[2];
};

/** Подпись срока: { text, tone } или null, если срока нет. tone: "ok" | "warn" | "over". */
export function getDeadlineLabel(goal, today) {
    if (!goal.deadline || goal.status === "achieved") return null;
    const days = daysBetween(today, goal.deadline);
    if (days < 0) return { text: `Срок прошёл ${-days} ${plural(-days, ["день", "дня", "дней"])} назад`, tone: "over" };
    if (days === 0) return { text: "Срок — сегодня", tone: "warn" };
    return { text: `Осталось ${days} ${plural(days, ["день", "дня", "дней"])}`, tone: days <= 30 ? "warn" : "ok" };
}

/* ==============================
   #План словами
   ============================== */
/**
 * Фраза про план цели: { text, tone } — tone: "ok" | "warn" | "over" | "muted".
 * verdict — результат planVerdict(); perMonth — сколько откладывать в месяц (или null).
 */
export function describeVerdict(verdict, goal, perMonth) {
    const currency = goal.currency;
    switch (verdict.state) {
        case "achieved":
            return { tone: "ok", text: goal.achievedAt ? `Цель достигнута: ${formatDayLong(goal.achievedAt)}.` : "Цель достигнута." };
        case "overdue":
            return { tone: "over", text: "Срок прошёл, а цель не достигнута. Продлите срок в настройках цели или внесите недостающее." };
        case "on-track":
            return { tone: "ok", text: `При текущем темпе накопите к ${formatDayLong(verdict.forecast.date)} — раньше срока или в срок.` };
        case "behind": {
            const advice = perMonth ? ` Чтобы успеть, откладывайте около ${formatMoney(perMonth, currency)} в месяц.` : "";
            return { tone: "warn", text: `При текущем темпе накопите к ${formatDayLong(verdict.forecast.date)} — на ${verdict.delayDays} ${plural(verdict.delayDays, ["день", "дня", "дней"])} позже срока.${advice}` };
        }
        case "forecast":
            return { tone: "muted", text: `При текущем темпе накопите к ${formatDayLong(verdict.forecast.date)}.` };
        default:
            return { tone: "muted", text: "Прогноз появится, когда будет несколько взносов." };
    }
}

/* ==============================
   #Накопления по месяцам
   ============================== */
/**
 * Чистое движение денег по цели за последние count месяцев (включая текущий): [{ key: «ГГГГ-ММ», net }],
 * старые месяцы первыми. Взнос — плюс, снятие — минус.
 */
export function monthlyNet(operations, today, count = 6) {
    const [year, month] = today.split("-").map(Number);
    const months = Array.from({ length: count }, (_, index) => {
        const offset = index - (count - 1);
        const total = year * 12 + (month - 1) + offset;
        const y = Math.floor(total / 12);
        const m = (total % 12) + 1;
        return { key: `${y}-${String(m).padStart(2, "0")}`, net: 0 };
    });
    const byKey = new Map(months.map((entry) => [entry.key, entry]));
    for (const op of operations) {
        const entry = byKey.get(op.date.slice(0, 7));
        if (entry) entry.net += op.type === "goal_in" ? op.amountMinor : op.type === "goal_out" ? -op.amountMinor : 0;
    }
    return months;
}

/* ==============================
   #Аккаунты для взноса
   ============================== */
/** Действующие аккаунты той же валюты, что и цель: [{ id, label, balanceMinor }]. */
export function getMoveAccountOptions(accounts, goal) {
    return accounts
        .filter((account) => !account.archived && account.currency === goal.currency)
        .map((account) => ({ id: account.id, label: `${account.icon} ${account.name}`, balanceMinor: account.balanceMinor }));
}

/* ==============================
   #Ошибки
   ============================== */
export function getWriteErrorMessage(error) {
    switch (error?.code) {
        case "permission-denied":
            return "Нет прав на это действие. Если вы владелец, опубликуйте правила Firestore (файл firestore.rules).";
        case "unavailable":
            return "Нет соединения с базой данных. Проверьте интернет и повторите.";
        case "not-found":
            return "Цель или аккаунт уже удалены. Обновите страницу.";
        case "goal-archived":
            return "Цель в архиве: сначала верните её из архива.";
        case "goal-remaining":
            return "Сумма больше, чем осталось до цели. Данные изменились: обновите окно и повторите.";
        case "goal-saved":
            return "На цели меньше денег, чем нужно для этого действия. Данные изменились: обновите окно.";
        case "insufficient-funds":
            return "На аккаунте не хватает денег. Данные изменились: проверьте остаток.";
        case "currency-mismatch":
            return "Валюта аккаунта и цели не совпадает.";
        default:
            return "Не удалось сохранить. Попробуйте ещё раз.";
    }
}
