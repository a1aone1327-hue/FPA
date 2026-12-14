/* ==============================
   #Описание
   ============================== */
/*
 * Аккаунты в Firestore (users/{uid}/accounts) и их общее состояние.
 * Синхронизация запускается один раз после входа (main.js); любой раздел читает
 * готовый список через getAccountState() и подписывается через subscribeAccounts().
 *
 * Остаток аккаунта (balanceMinor) меняют операции — см. transactions.service.js.
 * Удалять аккаунты нельзя, только архивировать: на них ссылаются операции.
 *
 * Экспортирует: startAccounts, stopAccounts, getAccountState, subscribeAccounts,
 * createAccount, updateAccount, setAccountArchived.
 * Зависит от: core/firebase.js, core/sdk/firestore.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { db } from "../core/firebase.js";
import { dataCollection } from "../core/data-paths.js";
import {
    doc,
    increment,
    onSnapshot,
    serverTimestamp,
    updateDoc,
    writeBatch
} from "../core/sdk/firestore.js";

/* ==============================
   #Состояние
   ============================== */
const state = {
    status: "idle",   // idle | loading | ready | error
    error: null,
    uid: null,
    list: [],         // все аккаунты, включая архивные, в порядке создания
    byId: new Map()
};

const listeners = new Set();
let unsubscribe = null;

/* ==============================
   #Вспомогательные
   ============================== */
function accountsRef(uid) {
    return dataCollection(uid, "accounts");
}

function emit() {
    listeners.forEach((listener) => listener(state));
}

function requireUid() {
    if (!state.uid) throw new Error("Аккаунты не запущены: пользователь не вошёл.");
    return state.uid;
}

/* ==============================
   #Подписка
   ============================== */
/** Запускает синхронизацию для пользователя. Повторный вызов начинает заново. */
export function startAccounts(uid) {
    stopAccounts();
    state.uid = uid;
    state.status = "loading";
    emit();

    unsubscribe = onSnapshot(accountsRef(uid), (snapshot) => {
        state.list = snapshot.docs
            .map((item) => ({ id: item.id, ...item.data() }))
            .sort((a, b) => (a.createdAt?.toMillis?.() ?? a.createdAt ?? 0) - (b.createdAt?.toMillis?.() ?? b.createdAt ?? 0));
        state.byId = new Map(state.list.map((account) => [account.id, account]));
        state.status = "ready";
        state.error = null;
        emit();
    }, (error) => {
        console.error("[accounts]", error);
        state.status = "error";
        state.error = error;
        emit();
    });
}

export function stopAccounts() {
    unsubscribe?.();
    unsubscribe = null;
    Object.assign(state, { status: "idle", error: null, uid: null, list: [], byId: new Map() });
    emit();
}

export function getAccountState() {
    return state;
}

/** Подписка на изменения. Возвращает функцию отписки. */
export function subscribeAccounts(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/* ==============================
   #Запись
   ============================== */
/** draft: { name, icon, color, initialBalanceMinor }. Текущий остаток нового аккаунта равен начальному. */
export async function createAccount(draft, currency) {
    const uid = requireUid();
    const batch = writeBatch(db);
    batch.set(doc(accountsRef(uid)), {
        name: draft.name,
        icon: draft.icon,
        color: draft.color,
        currency,
        initialBalanceMinor: draft.initialBalanceMinor,
        balanceMinor: draft.initialBalanceMinor,
        archived: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    });
    await batch.commit();
}

/**
 * Меняет название, значок, цвет и начальный остаток. Если начальный остаток изменился,
 * текущий сдвигается на разницу (операции при этом остаются нетронутыми).
 */
export async function updateAccount(account, draft) {
    const delta = draft.initialBalanceMinor - account.initialBalanceMinor;
    await updateDoc(doc(accountsRef(requireUid()), account.id), {
        name: draft.name,
        icon: draft.icon,
        color: draft.color,
        initialBalanceMinor: draft.initialBalanceMinor,
        ...(delta ? { balanceMinor: increment(delta) } : {}),
        updatedAt: serverTimestamp()
    });
}

export function setAccountArchived(account, archived) {
    return updateDoc(doc(accountsRef(requireUid()), account.id), { archived, updatedAt: serverTimestamp() });
}
