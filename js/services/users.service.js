/* ==============================
   #Описание
   ============================== */
/*
 * Профиль пользователя в Firestore: документ users/{uid}.
 * Поле privilege пользователь менять не может (правила Firestore); при создании
 * оно всегда 0, ADMIN назначается вручную в консоли Firebase.
 *
 * Экспортирует: DEFAULT_SETTINGS, getUserProfile, ensureUserProfile.
 * Зависит от: core/firebase.js, core/sdk/firestore.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { db } from "../core/firebase.js";
import { profileDoc } from "../core/data-paths.js";
import { getDoc, serverTimestamp, setDoc } from "../core/sdk/firestore.js";

/* ==============================
   #Константы
   ============================== */
// Настройки нового пользователя. Валюта по умолчанию — рубль; меняется на странице «Профиль».
export const DEFAULT_SETTINGS = Object.freeze({
    currency: "RUB",
    dateFormat: "DD.MM.YYYY",
    weekStart: 1,
    theme: "system",
    language: "ru"
});

/* ==============================
   #Чтение
   ============================== */
/** Профиль по uid или null, если документа нет. */
export async function getUserProfile(uid) {
    const snapshot = await getDoc(profileDoc(uid));
    return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
}

/* ==============================
   #Запись
   ============================== */
/** Возвращает профиль; если его ещё нет — создаёт из данных Firebase Auth. */
export async function ensureUserProfile(authUser) {
    const existing = await getUserProfile(authUser.uid);
    if (existing) return existing;

    await setDoc(profileDoc(authUser.uid), {
        displayName: authUser.displayName || "",
        email: authUser.email || "",
        photoURL: authUser.photoURL || "",
        privilege: 0,
        settings: { ...DEFAULT_SETTINGS },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    });

    // Перечитываем, чтобы получить настоящие значения серверных меток времени.
    return getUserProfile(authUser.uid);
}
