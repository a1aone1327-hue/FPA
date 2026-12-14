/* ==============================
   #Описание
   ============================== */
/*
 * Общее состояние приложения: кто вошёл и какой у него профиль.
 * Данные разделов здесь НЕ хранятся — ими владеют сервисы (js/services/).
 *
 * Экспортирует: getState, setState, subscribe.
 */

/* ==============================
   #Состояние
   ============================== */
const state = {
    status: "loading",   // loading | signed-out | ready
    user: null,          // пользователь Firebase Auth
    profile: null        // документ users/{uid}
};

const listeners = new Set();

/* ==============================
   #Основные функции
   ============================== */
export function getState() {
    return state;
}

/** Обновляет состояние и сообщает подписчикам. */
export function setState(patch) {
    Object.assign(state, patch);
    listeners.forEach((listener) => listener(state));
}

/** Подписка на изменения. Возвращает функцию отписки. */
export function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
