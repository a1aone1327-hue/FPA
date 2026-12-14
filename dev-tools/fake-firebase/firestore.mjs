/* ==============================
   #Описание
   ============================== */
/*
 * Подставка Cloud Firestore в памяти — только для проверок в dev-tools (в приложение не попадает).
 * Повторяет то, что важно для логики приложения: пути и подколлекции, снимки onSnapshot, запросы where/orderBy,
 * пакеты, ТРАНЗАКЦИИ с теми же ограничениями, что у настоящего Firestore (все чтения до записей;
 * при конфликте транзакция выполняется заново), а также increment и serverTimestamp.
 * Правила безопасности (firestore.rules) подставка НЕ проверяет: для них нужен эмулятор Firebase.
 */

/* ==============================
   #Хранилище
   ============================== */
const docs = new Map();        // путь → { data, version }
const listeners = new Set();   // { target, next }
export const __stats = { commits: 0, retries: 0, failNextCommit: null };

export class Timestamp {
    constructor(ms) { this.ms = ms; }
    toMillis() { return this.ms; }
    valueOf() { return this.ms; }   // чтобы Timestamp сравнивались при orderBy
}

const INCREMENT = Symbol("increment");
const SERVER_TIME = Symbol("serverTimestamp");
const ARRAY_UNION = Symbol("arrayUnion");
const ARRAY_REMOVE = Symbol("arrayRemove");
export const increment = (value) => ({ [INCREMENT]: value });
export const arrayUnion = (...items) => ({ [ARRAY_UNION]: items });
export const arrayRemove = (...items) => ({ [ARRAY_REMOVE]: items });
export const serverTimestamp = () => ({ [SERVER_TIME]: true });

export function __reset() {
    docs.clear();
    listeners.clear();
    __stats.commits = 0;
    __stats.retries = 0;
    __stats.failNextCommit = null;
}

/** Кладёт документ в хранилище напрямую (для подготовки данных в проверках). */
export function __seed(path, data) {
    docs.set(path, { data: structuredClone(data), version: 1 });
}

export function __read(path) {
    const entry = docs.get(path);
    return entry ? structuredClone(entry.data) : undefined;
}

export function __list(collectionPath) {
    const depth = collectionPath.split("/").length + 1;
    return [...docs].filter(([path]) => path.startsWith(collectionPath + "/") && path.split("/").length === depth)
        .map(([path, entry]) => ({ id: path.split("/").pop(), ...structuredClone(entry.data) }));
}

/* ==============================
   #Ссылки
   ============================== */
export const getFirestore = () => ({ fake: true });
export const initializeFirestore = () => ({ fake: true });
export const persistentLocalCache = () => ({});
export const persistentMultipleTabManager = () => ({});

const randomId = () => Array.from({ length: 20 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");

export function collection(_db, ...segments) {
    return { kind: "collection", path: segments.join("/") };
}

const docRef = (path) => ({ kind: "doc", path, id: path.split("/").pop() });

export function doc(base, ...segments) {
    if (base.kind === "collection") return docRef(`${base.path}/${segments[0] ?? randomId()}`);
    return docRef(segments.join("/"));
}

export const where = (field, op, value) => ({ type: "where", field, op, value });
export const orderBy = (field, direction = "asc") => ({ type: "orderBy", field, direction });
export const query = (source, ...constraints) => ({ kind: "query", source, constraints });

/* ==============================
   #Чтение
   ============================== */
const snapshotOf = (path) => {
    const entry = docs.get(path);
    return {
        id: path.split("/").pop(),
        ref: docRef(path),
        exists: () => Boolean(entry),
        data: () => (entry ? structuredClone(entry.data) : undefined)
    };
};

function runQuery(target) {
    const source = target.kind === "query" ? target.source : target;
    const constraints = target.kind === "query" ? target.constraints : [];
    let list = __list(source.path);
    for (const c of constraints.filter((item) => item.type === "where")) {
        list = list.filter((item) => {
            const v = item[c.field];
            if (c.op === "==") return v === c.value;
            if (c.op === ">=") return v >= c.value;
            if (c.op === "<=") return v <= c.value;
            throw new Error(`Подставка не знает оператор ${c.op}`);
        });
    }
    const order = constraints.find((item) => item.type === "orderBy");
    if (order) list.sort((a, b) => (a[order.field] < b[order.field] ? -1 : a[order.field] > b[order.field] ? 1 : 0) * (order.direction === "desc" ? -1 : 1));
    return { docs: list.map(({ id, ...data }) => ({ id, data: () => structuredClone(data), exists: () => true })) };
}

export async function getDoc(reference) {
    return snapshotOf(reference.path);
}

export function onSnapshot(target, next, onError) {
    const listener = { target, next };
    listeners.add(listener);
    const fire = () => {
        if (!listeners.has(listener)) return;
        next(target.kind === "doc" ? snapshotOf(target.path) : runQuery(target));
    };
    Promise.resolve().then(fire);
    listener.fire = fire;
    return () => listeners.delete(listener);
}

const notifyAll = () => Promise.resolve().then(() => [...listeners].forEach((listener) => listener.fire()));

/* ==============================
   #Запись
   ============================== */
function resolveValue(previous, value) {
    if (value && typeof value === "object") {
        if (INCREMENT in value) return (typeof previous === "number" ? previous : 0) + value[INCREMENT];
        if (SERVER_TIME in value) return new Timestamp(Date.now());
        const list = Array.isArray(previous) ? previous : [];
        if (ARRAY_UNION in value) return [...list, ...value[ARRAY_UNION].filter((item) => !list.includes(item))];
        if (ARRAY_REMOVE in value) return list.filter((item) => !value[ARRAY_REMOVE].includes(item));
    }
    return value;
}

const resolveData = (previous, data) => Object.fromEntries(Object.entries(data).map(([key, value]) => [key, resolveValue(previous?.[key], value)]));

function applyWrites(writes) {
    for (const write of writes) {
        const entry = docs.get(write.path);
        if (write.type === "delete") { docs.delete(write.path); continue; }
        if (write.type === "set") docs.set(write.path, { data: resolveData(null, write.data), version: (entry?.version ?? 0) + 1 });
        if (write.type === "update") {
            if (!entry) throw Object.assign(new Error(`Документ ${write.path} не существует (update)`), { code: "not-found" });
            docs.set(write.path, { data: { ...entry.data, ...resolveData(entry.data, write.data) }, version: entry.version + 1 });
        }
    }
    __stats.commits += 1;
    notifyAll();
}

export async function setDoc(reference, data) { applyWrites([{ type: "set", path: reference.path, data }]); }
export async function updateDoc(reference, data) { applyWrites([{ type: "update", path: reference.path, data }]); }
export async function deleteDoc(reference) { applyWrites([{ type: "delete", path: reference.path }]); }

export function writeBatch() {
    const writes = [];
    return {
        set: (ref, data) => writes.push({ type: "set", path: ref.path, data }),
        update: (ref, data) => writes.push({ type: "update", path: ref.path, data }),
        delete: (ref) => writes.push({ type: "delete", path: ref.path }),
        commit: async () => applyWrites(writes)
    };
}

/* ==============================
   #Транзакции
   ============================== */
export async function runTransaction(_db, updateFunction) {
    for (let attempt = 0; attempt < 6; attempt += 1) {
        const reads = new Map();   // путь → версия, которую мы видели
        const writes = [];
        const transaction = {
            async get(reference) {
                if (writes.length) throw new Error("Подставка: все чтения в транзакции должны идти до записей (так в настоящем Firestore).");
                await Promise.resolve();   // чтение асинхронно, как в настоящем Firestore: даёт шанс другой транзакции вклиниться
                reads.set(reference.path, docs.get(reference.path)?.version ?? 0);
                return snapshotOf(reference.path);
            },
            set: (ref, data) => { writes.push({ type: "set", path: ref.path, data }); return transaction; },
            update: (ref, data) => { writes.push({ type: "update", path: ref.path, data }); return transaction; },
            delete: (ref) => { writes.push({ type: "delete", path: ref.path }); return transaction; }
        };
        const result = await updateFunction(transaction);
        const conflict = [...reads].some(([path, version]) => (docs.get(path)?.version ?? 0) !== version);
        if (conflict) { __stats.retries += 1; continue; }
        if (__stats.failNextCommit) {
            const code = __stats.failNextCommit;
            __stats.failNextCommit = null;
            throw Object.assign(new Error(`Подставка: сбой записи ${code}`), { code });
        }
        applyWrites(writes);
        return result;
    }
    throw Object.assign(new Error("Подставка: транзакция не смогла завершиться из-за конфликтов"), { code: "aborted" });
}
