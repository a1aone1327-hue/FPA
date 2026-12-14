/* ==============================
   #Описание
   ============================== */
/*
 * Операции (доходы, расходы, переводы): правила и расчёты без DOM и Firebase.
 * Нужны и разделу «Операции», и разделам, которые считают по операциям
 * (главная, бюджет, аналитика).
 *
 * Операция хранится в users/{uid}/transactions:
 *   type            — "expense" | "income" | "transfer" | "goal_in" | "goal_out" | "debt_in" | "debt_out"
 *   amountMinor     — сумма, целое больше нуля, в минимальных единицах
 *   currency        — валюта аккаунта
 *   date            — «ГГГГ-ММ-ДД»
 *   accountId, categoryId   — для расхода и дохода
 *   fromAccountId, toAccountId — для перевода (категории у перевода нет)
 *   accountId, goalId       — для взноса в цель («goal_in») и снятия с цели («goal_out»):
 *                             их создаёт только раздел «Цели», категории у них нет
 *   autopayId       — только у расхода и дохода, созданных автоплатежом (ставит services/autopays.service.js)
 *   note, tags      — комментарий и теги
 *   createdAt, updatedAt
 *
 * Экспортирует: TX_TYPES, GOAL_TYPES, isGoalType, DEBT_TYPES, isDebtType, NOTE_MAX, TAG_MAX, TAGS_MAX, normalizeTags, validateTransaction,
 * toStoredTransaction, computeBalanceDeltas, computeGoalDeltas, applyFilters, groupByDay, summarize,
 * buildDayTotals, breakdownByCategory, getTxTypeTitle.
 */

/* ==============================
   #Импорты
   ============================== */
import { MAX_MINOR } from "../utils/money.js";
import { isValidDateString } from "../utils/dates.js";

/* ==============================
   #Константы
   ============================== */
export const TX_TYPES = Object.freeze([
    { id: "expense", title: "Расход" },
    { id: "income", title: "Доход" },
    { id: "transfer", title: "Перевод" }
]);

// Взнос в цель и снятие с цели: двигают деньги между аккаунтом и целью. Создаются только в разделе «Цели»
// и в форме операции не выбираются. В доходы и расходы не входят.
export const GOAL_TYPES = Object.freeze(["goal_in", "goal_out"]);

export function isGoalType(type) {
    return GOAL_TYPES.includes(type);
}

// Долги между людьми: «debt_out» — деньги ушли с аккаунта (дал в долг или вернул долг), «debt_in» — пришли
// (взял в долг или мне вернули). Создаются только в разделе «Кредиты и долги», в форме операции не выбираются.
// Меняют остаток аккаунта, но в доходы и расходы не входят.
export const DEBT_TYPES = Object.freeze(["debt_in", "debt_out"]);

export function isDebtType(type) {
    return DEBT_TYPES.includes(type);
}

export const NOTE_MAX = 200;
export const TAG_MAX = 24;
export const TAGS_MAX = 5;

export function getTxTypeTitle(typeId) {
    if (typeId === "goal_in") return "Взнос в цель";
    if (typeId === "goal_out") return "Снятие с цели";
    if (typeId === "debt_out") return "Долг: деньги ушли";
    if (typeId === "debt_in") return "Долг: деньги пришли";
    return TX_TYPES.find((type) => type.id === typeId)?.title ?? typeId;
}

/* ==============================
   #Теги
   ============================== */
/** «#еда, отпуск  работа» → ["еда", "отпуск", "работа"]: без решёток, без повторов, не больше TAG_MAX символов. */
export function normalizeTags(input) {
    const parts = Array.isArray(input) ? input : String(input ?? "").split(/[,;\s]+/);
    const tags = [];
    for (const part of parts) {
        const tag = String(part).replace(/^#+/, "").trim().slice(0, TAG_MAX);
        if (tag && !tags.some((existing) => existing.toLocaleLowerCase("ru") === tag.toLocaleLowerCase("ru"))) tags.push(tag);
    }
    return tags;
}

/* ==============================
   #Проверка
   ============================== */
/**
 * draft: { type, amountMinor, date, accountId, fromAccountId, toAccountId, categoryId, note, tags }.
 * accounts — все аккаунты, categoriesById — Map id → категория.
 * editing — запись, которую правим (ей разрешено ссылаться на архивный аккаунт или категорию).
 * Возвращает { поле: текст ошибки }.
 */
export function validateTransaction(draft, { accounts, categoriesById, editing = null }) {
    const errors = {};
    const accountsById = new Map(accounts.map((account) => [account.id, account]));

    if (!TX_TYPES.some((type) => type.id === draft.type)) errors.type = "Выберите вид операции.";

    if (!Number.isInteger(draft.amountMinor) || draft.amountMinor <= 0 || draft.amountMinor > MAX_MINOR) {
        errors.amount = "Введите сумму больше нуля.";
    }
    if (!isValidDateString(draft.date)) errors.date = "Выберите дату.";

    // Архивный аккаунт нельзя выбрать для новой операции, но уже выбранный в редактируемой остаётся.
    const accountAllowed = (id, previousId) => {
        const account = accountsById.get(id);
        return Boolean(account) && (!account.archived || id === previousId);
    };

    if (draft.type === "transfer") {
        if (!accountAllowed(draft.fromAccountId, editing?.fromAccountId)) errors.fromAccountId = "Выберите аккаунт, откуда переводим.";
        if (!accountAllowed(draft.toAccountId, editing?.toAccountId)) errors.toAccountId = "Выберите аккаунт, куда переводим.";
        if (!errors.fromAccountId && !errors.toAccountId && draft.fromAccountId === draft.toAccountId) {
            errors.toAccountId = "Аккаунты должны быть разными.";
        }
        const from = accountsById.get(draft.fromAccountId);
        const to = accountsById.get(draft.toAccountId);
        if (from && to && from.currency !== to.currency) errors.toAccountId = "Переводы между разными валютами пока не поддерживаются.";
    } else if (draft.type === "expense" || draft.type === "income") {
        if (!accountAllowed(draft.accountId, editing?.accountId)) errors.accountId = "Выберите аккаунт.";
        const category = categoriesById.get(draft.categoryId);
        if (!category) errors.categoryId = "Выберите категорию.";
        else if (category.type !== draft.type) errors.categoryId = "Категория другого вида.";
        else if (draft.categoryId !== editing?.categoryId && (category.archived || category.hidden)) errors.categoryId = "Эта категория в архиве или скрыта.";
    }

    if (String(draft.note ?? "").length > NOTE_MAX) errors.note = `Комментарий — не длиннее ${NOTE_MAX} символов.`;
    const tags = normalizeTags(draft.tags);
    if (tags.length > TAGS_MAX) errors.tags = `Не больше ${TAGS_MAX} тегов.`;
    return errors;
}

/** Готовит запись к сохранению: оставляет только поля, нужные для вида операции. */
export function toStoredTransaction(draft, currency) {
    const stored = {
        type: draft.type,
        amountMinor: draft.amountMinor,
        currency,
        date: draft.date,
        note: String(draft.note ?? "").trim(),
        tags: normalizeTags(draft.tags).slice(0, TAGS_MAX)
    };
    if (draft.type === "transfer") {
        stored.fromAccountId = draft.fromAccountId;
        stored.toAccountId = draft.toAccountId;
    } else {
        stored.accountId = draft.accountId;
        stored.categoryId = draft.categoryId;
    }
    return stored;
}

/* ==============================
   #Остатки на аккаунтах
   ============================== */
/** Как операция меняет остатки: Map «id аккаунта → изменение». Пустая операция (null) ничего не меняет. */
function effectOf(tx) {
    const effect = new Map();
    if (!tx) return effect;
    const add = (id, delta) => effect.set(id, (effect.get(id) ?? 0) + delta);
    if (tx.type === "income") add(tx.accountId, tx.amountMinor);
    else if (tx.type === "expense") add(tx.accountId, -tx.amountMinor);
    else if (tx.type === "transfer") {
        add(tx.fromAccountId, -tx.amountMinor);
        add(tx.toAccountId, tx.amountMinor);
    } else if (tx.type === "goal_in") add(tx.accountId, -tx.amountMinor);    // деньги ушли с аккаунта в цель
    else if (tx.type === "goal_out") add(tx.accountId, tx.amountMinor);      // деньги вернулись с цели на аккаунт
    else if (tx.type === "debt_out") add(tx.accountId, -tx.amountMinor);     // дал в долг или вернул долг
    else if (tx.type === "debt_in") add(tx.accountId, tx.amountMinor);       // взял в долг или мне вернули
    return effect;
}

/**
 * Что нужно прибавить к остаткам при замене oldTx на newTx.
 * Создание: oldTx = null. Удаление: newTx = null. Нулевые изменения не возвращаются.
 */
export function computeBalanceDeltas(oldTx, newTx) {
    const deltas = new Map();
    for (const [id, value] of effectOf(newTx)) deltas.set(id, (deltas.get(id) ?? 0) + value);
    for (const [id, value] of effectOf(oldTx)) deltas.set(id, (deltas.get(id) ?? 0) - value);
    for (const [id, value] of [...deltas]) if (value === 0) deltas.delete(id);
    return deltas;
}

/** Как операция меняет накопленное на целях: Map «id цели → изменение». Работает так же, как computeBalanceDeltas. */
export function computeGoalDeltas(oldTx, newTx) {
    const deltas = new Map();
    const apply = (tx, sign) => {
        if (!tx || !isGoalType(tx.type)) return;
        const value = tx.type === "goal_in" ? tx.amountMinor : -tx.amountMinor;
        deltas.set(tx.goalId, (deltas.get(tx.goalId) ?? 0) + sign * value);
    };
    apply(newTx, 1);
    apply(oldTx, -1);
    for (const [id, value] of [...deltas]) if (value === 0) deltas.delete(id);
    return deltas;
}

/* ==============================
   #Фильтры и подсчёты
   ============================== */
/**
 * filters: { type: "all" | "expense" | "income" | "transfer" | "goal" | "debt", accountId: "" | id, categoryId: "" | id, query: "" }.
 * Фильтр по основной категории захватывает и её подкатегории.
 * Поиск — по комментарию, тегам, названиям категории и аккаунтов (без учёта регистра).
 */
export function applyFilters(list, filters, { categoriesById, accountsById, goalsById = new Map(), debtsById = new Map() }) {
    const query = String(filters.query ?? "").trim().toLocaleLowerCase("ru");
    const categoryIds = new Set();
    if (filters.categoryId) {
        categoryIds.add(filters.categoryId);
        for (const category of categoriesById.values()) if (category.parentId === filters.categoryId) categoryIds.add(category.id);
    }

    return list.filter((tx) => {
        // «goal» — это и взносы, и снятия; «debt» — любые операции по долгам.
        if (filters.type === "goal") {
            if (!isGoalType(tx.type)) return false;
        } else if (filters.type === "debt") {
            if (!isDebtType(tx.type)) return false;
        } else if (filters.type && filters.type !== "all" && tx.type !== filters.type) return false;
        if (filters.accountId && ![tx.accountId, tx.fromAccountId, tx.toAccountId].includes(filters.accountId)) return false;
        if (filters.categoryId && !categoryIds.has(tx.categoryId)) return false;
        if (query) {
            const haystack = [
                tx.note,
                ...(tx.tags ?? []),
                categoriesById.get(tx.categoryId)?.name,
                accountsById.get(tx.accountId)?.name,
                accountsById.get(tx.fromAccountId)?.name,
                accountsById.get(tx.toAccountId)?.name,
                goalsById.get(tx.goalId)?.name,
                debtsById.get(tx.debtId)?.person
            ].filter(Boolean).join(" ").toLocaleLowerCase("ru");
            if (!haystack.includes(query)) return false;
        }
        return true;
    });
}

const byDateDesc = (a, b) => b.date.localeCompare(a.date) || (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0);

/** Доходы, расходы и итог (доходы минус расходы). Переводы — это движение между своими аккаунтами и сюда не входят. */
export function summarize(list) {
    let income = 0;
    let expense = 0;
    for (const tx of list) {
        if (tx.type === "income") income += tx.amountMinor;
        else if (tx.type === "expense") expense += tx.amountMinor;
    }
    return { income, expense, net: income - expense, count: list.length };
}

/** По дням: [{ date, items, income, expense, net }], новые дни сверху. */
export function groupByDay(list) {
    const days = new Map();
    for (const tx of [...list].sort(byDateDesc)) {
        if (!days.has(tx.date)) days.set(tx.date, []);
        days.get(tx.date).push(tx);
    }
    return [...days].map(([date, items]) => ({ date, items, ...summarize(items) }));
}

/** Для календаря: Map «дата → { income, expense, count }». */
export function buildDayTotals(list) {
    const totals = new Map();
    for (const tx of list) {
        const day = totals.get(tx.date) ?? { income: 0, expense: 0, count: 0 };
        if (tx.type === "income") day.income += tx.amountMinor;
        else if (tx.type === "expense") day.expense += tx.amountMinor;
        day.count += 1;
        totals.set(tx.date, day);
    }
    return totals;
}

/**
 * Разбивка по категориям для вида ("expense" или "income"):
 * { total, rows: [{ id, category, amount, share, children: [{ id, category, amount, share }] }] }.
 * Подкатегории входят в сумму основной. Операции с неизвестной категорией идут в «Без категории» (category = null).
 * share — доля от общей суммы, число от 0 до 1.
 */
export function breakdownByCategory(list, type, categoriesById) {
    const rows = new Map();
    let total = 0;

    for (const tx of list) {
        if (tx.type !== type) continue;
        total += tx.amountMinor;
        const category = categoriesById.get(tx.categoryId) ?? null;
        const parent = category?.parentId ? categoriesById.get(category.parentId) ?? category : category;
        const key = parent?.id ?? "none";
        const row = rows.get(key) ?? { id: key, category: parent, amount: 0, share: 0, children: new Map() };
        row.amount += tx.amountMinor;
        if (category && parent && category.id !== parent.id) {
            const child = row.children.get(category.id) ?? { id: category.id, category, amount: 0, share: 0 };
            child.amount += tx.amountMinor;
            row.children.set(category.id, child);
        }
        rows.set(key, row);
    }

    const finish = (row) => ({ ...row, share: total ? row.amount / total : 0 });
    const result = [...rows.values()].map((row) => ({
        ...finish(row),
        children: [...row.children.values()].map(finish).sort((a, b) => b.amount - a.amount)
    }));
    result.sort((a, b) => b.amount - a.amount);
    return { total, rows: result };
}
