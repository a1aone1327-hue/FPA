/* ==============================
   #Описание
   ============================== */
/*
 * Ключи Firebase-проекта FP&A — ЕДИНСТВЕННЫЙ файл, который нужно заполнить
 * для подключения базы данных.
 *
 * Где взять значения:
 *   Firebase Console → ⚙ Параметры проекта → «Ваши приложения» → Веб-приложение (</>)
 *   → «Конфигурация SDK» → вариант «Config».
 *
 * Про безопасность: apiKey веб-приложения Firebase — не секрет, он лишь
 * указывает, к какому проекту подключаться. Защищают данные правила Firestore
 * (файл firestore.rules), а не скрытие этих ключей.
 *
 * Экспортирует: firebaseConfig.
 * Используется в: js/core/firebase.js.
 */

/* ==============================
   #Конфигурация проекта
   ============================== */
export const firebaseConfig = {
    apiKey: "AIzaSyDWTgijfkHMkIuCAfT1ZyX6XJyGNyPVftQ",
    authDomain: "fpa-manager-109f7.firebaseapp.com",
    projectId: "fpa-manager-109f7",
    storageBucket: "fpa-manager-109f7.firebasestorage.app",
    messagingSenderId: "408058340544",
    appId: "1:408058340544:web:35ad8bbc13e89404447925"
    // measurementId (Google Analytics) — по желанию, можно добавить сюда
};
