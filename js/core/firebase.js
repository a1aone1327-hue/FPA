/* ==============================
   #Описание
   ============================== */
/*
 * Инициализация Firebase. Только запуск — никакой бизнес-логики.
 * Всё остальное приложение берёт отсюда готовые { app, auth, db }.
 *
 * Экспортирует: app, auth, db, isFirebaseConfigured().
 * Зависит от: firebase-config.js, sdk/app.js, sdk/auth.js, sdk/firestore.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { initializeApp } from "./sdk/app.js";
import { getAuth } from "./sdk/auth.js";
import {
    getFirestore,
    initializeFirestore,
    persistentLocalCache,
    persistentMultipleTabManager
} from "./sdk/firestore.js";
import { firebaseConfig } from "./firebase-config.js";

/* ==============================
   #Проверка конфигурации
   ============================== */
const PLACEHOLDER_MARK = "ВСТАВЬТЕ";
const REQUIRED_KEYS = ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId"];

/** Названия ключей конфига, которые не заполнены (пусто или осталась заглушка). */
export function getMissingConfigKeys() {
    return REQUIRED_KEYS.filter((key) => {
        const value = firebaseConfig[key];
        return !value || String(value).includes(PLACEHOLDER_MARK);
    });
}

/** true, если все ключи из firebase-config.js заполнены. */
export function isFirebaseConfigured() {
    return getMissingConfigKeys().length === 0;
}

/* ==============================
   #Инициализация
   ============================== */
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

// Офлайн-кэш Firestore: данные доступны без сети и синхронизируются между вкладками.
// Если браузер не даёт IndexedDB (например, приватный режим), работаем без кэша.
let db;
try {
    db = initializeFirestore(app, {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    });
} catch (error) {
    console.warn("[firebase] Офлайн-кэш недоступен, работаем без него:", error);
    db = getFirestore(app);
}

/* ==============================
   #Экспорт
   ============================== */
export { app, auth, db };
