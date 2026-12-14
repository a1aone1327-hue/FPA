/* ==============================
   #Описание
   ============================== */
/*
 * Категории в Firestore и их общее состояние.
 *
 * Синхронизация запускается один раз после входа (main.js) и держит три источника:
 *   settings/baseCategories           — базовые категории (пишет ADMIN);
 *   users/{uid}/categories            — свои категории пользователя;
 *   users/{uid}.hiddenCategoryIds     — какие базовые категории пользователь скрыл у себя.
 * Любой раздел может читать готовый список через getCategoryState() и
 * подписываться на изменения через subscribeCategories().
 *
 * Экспортирует: startCategories, stopCategories, getCategoryState, subscribeCategories,
 * getCategoryById, getActiveCategories, createCategory, updateCategory,
 * setCategoriesArchived, setBaseCategoryHidden.
 * Зависит от: core/firebase.js, core/sdk/firestore.js, categories.model.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { db } from "../core/firebase.js";
import { dataCollection, profileDoc, sharedDoc } from "../core/data-paths.js";
import {
    arrayRemove,
    arrayUnion,
    doc,
    onSnapshot,
    runTransaction,
    serverTimestamp,
    updateDoc,
    writeBatch
} from "../core/sdk/firestore.js";
import { buildTree, createDefaultBaseCategories, isActive, mergeCategories } from "./categories.model.js";

/* ==============================
   #Состояние
   ============================== */
const state = {
    status: "idle",        // idle | loading | ready | error
    error: null,
    uid: null,
    baseItems: createDefaultBaseCategories(),
    userItems: [],
    hiddenIds: [],
    list: [],              // объединённый список (см. mergeCategories)
    byId: new Map()
};

const listeners = new Set();
let unsubscribers = [];
let loaded = { base: false, user: false, profile: false };

/* ==============================
   #Вспомогательные
   ============================== */
function baseRef() {
    return sharedDoc("settings", "baseCategories");
}

function userCategoriesRef(uid) {
    return dataCollection(uid, "categories");
}

function rebuild() {
    state.list = mergeCategories({ base: state.baseItems, user: state.userItems, hiddenIds: state.hiddenIds });
    state.byId = new Map(state.list.map((item) => [item.id, item]));
}

function emit() {
    listeners.forEach((listener) => listener(state));
}

function markLoaded(key) {
    loaded[key] = true;
    if (state.status === "loading" && loaded.base && loaded.user && loaded.profile) state.status = "ready";
    rebuild();
    emit();
}

function fail(error) {
    console.error("[categories]", error);
    state.status = "error";
    state.error = error;
    emit();
}

function requireUid() {
    if (!state.uid) throw new Error("Категории не запущены: пользователь не вошёл.");
    return state.uid;
}

/* ==============================
   #Подписка
   ============================== */
/** Запускает синхронизацию для пользователя. Повторный вызов начинает заново. */
export function startCategories(uid) {
    stopCategories();
    state.uid = uid;
    state.status = "loading";
    state.error = null;
    loaded = { base: false, user: false, profile: false };
    rebuild();
    emit();

    unsubscribers = [
        // Базовые категории. Пока ADMIN ничего не менял, документа нет — берём список из кода.
        onSnapshot(baseRef(), (snapshot) => {
            const items = snapshot.exists() ? snapshot.data().items : null;
            state.baseItems = Array.isArray(items) ? items : createDefaultBaseCategories();
            markLoaded("base");
        }, fail),

        onSnapshot(userCategoriesRef(uid), (snapshot) => {
            state.userItems = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
            markLoaded("user");
        }, fail),

        onSnapshot(profileDoc(uid), (snapshot) => {
            const hidden = snapshot.exists() ? snapshot.data().hiddenCategoryIds : null;
            state.hiddenIds = Array.isArray(hidden) ? hidden : [];
            markLoaded("profile");
        }, fail)
    ];
}

export function stopCategories() {
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    unsubscribers = [];
    Object.assign(state, {
        status: "idle",
        error: null,
        uid: null,
        baseItems: createDefaultBaseCategories(),
        userItems: [],
        hiddenIds: []
    });
    rebuild();
    emit();
}

/* ==============================
   #Чтение
   ============================== */
export function getCategoryState() {
    return state;
}

/** Подписка на изменения. Возвращает функцию отписки. */
export function subscribeCategories(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Категория по id (любая, даже скрытая или из архива — на неё могут ссылаться старые операции). */
export function getCategoryById(id) {
    return state.byId.get(id) ?? null;
}

/** Действующие категории вида (для выбора в операциях и бюджете): дерево с подкатегориями. */
export function getActiveCategories(type) {
    return buildTree(state.list, type).map(({ item, children }) => ({ ...item, children }));
}

export { isActive };

/* ==============================
   #Запись: базовые категории (ADMIN)
   ============================== */
// Меняет весь список базовых категорий в одной транзакции. Первая правка сохраняет
// в базе список из кода вместе с изменением.
function changeBase(change) {
    return runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(baseRef());
        const current = snapshot.exists() && Array.isArray(snapshot.data().items)
            ? snapshot.data().items
            : createDefaultBaseCategories();
        const next = change(current.map((item) => ({ ...item })));
        transaction.set(baseRef(), { items: next, updatedAt: serverTimestamp() });
    });
}

function newBaseId() {
    return `base-${Math.random().toString(36).slice(2, 10)}`;
}

/* ==============================
   #Запись: категории
   ============================== */
/** draft: { name, type, parentId, icon, color }. source: "user" или "base" (только ADMIN). */
export async function createCategory(source, draft) {
    const data = {
        name: draft.name,
        type: draft.type,
        icon: draft.icon,
        color: draft.color,
        parentId: draft.parentId || null,
        archived: false
    };

    if (source === "base") {
        await changeBase((items) => [...items, { id: newBaseId(), ...data }]);
        return;
    }

    const uid = requireUid();
    const reference = doc(userCategoriesRef(uid));
    const batch = writeBatch(db);
    batch.set(reference, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    await batch.commit();
}

/** Меняет название, значок, цвет и родителя. Вид (type) менять нельзя. */
export async function updateCategory(item, patch) {
    const data = {
        name: patch.name,
        icon: patch.icon,
        color: patch.color,
        parentId: patch.parentId || null
    };

    if (item.source === "base") {
        await changeBase((items) => items.map((entry) => (entry.id === item.id ? { ...entry, ...data } : entry)));
        return;
    }
    await updateDoc(doc(userCategoriesRef(requireUid()), item.id), { ...data, updatedAt: serverTimestamp() });
}

/**
 * Отправляет в архив или возвращает из архива сразу несколько категорий
 * (основную вместе с подкатегориями). Все записи должны быть одного вида: base или user.
 */
export async function setCategoriesArchived(items, archived) {
    if (!items.length) return;

    if (items[0].source === "base") {
        const ids = new Set(items.map((item) => item.id));
        await changeBase((all) => all.map((entry) => (ids.has(entry.id) ? { ...entry, archived } : entry)));
        return;
    }

    const uid = requireUid();
    const batch = writeBatch(db);
    for (const item of items) {
        batch.update(doc(userCategoriesRef(uid), item.id), { archived, updatedAt: serverTimestamp() });
    }
    await batch.commit();
}

/** Скрывает или показывает базовую категорию только у текущего пользователя. */
export function setBaseCategoryHidden(categoryId, hidden) {
    return updateDoc(profileDoc(requireUid()), {
        hiddenCategoryIds: hidden ? arrayUnion(categoryId) : arrayRemove(categoryId)
    });
}
