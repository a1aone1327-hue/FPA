/* ==============================
   #Описание
   ============================== */
/*
 * Отложенное действие между разделами. Разделы не импортируют друг друга, поэтому «Главная» не может сама открыть
 * форму операции или взноса в цель. Она записывает здесь намерение и переходит в нужный раздел; тот при открытии
 * забирает его и открывает форму. Намерение живёт несколько секунд: если человек не дошёл до раздела,
 * оно не должно выстрелить потом, при случайном заходе.
 *
 * Экспортирует: setPendingAction, takePendingAction.
 */

/* ==============================
   #Константы
   ============================== */
const LIFETIME_MS = 5000;

let pending = null;

/* ==============================
   #Экспорт
   ============================== */
/** Запоминает действие: type — название («add-transaction», «goal-move»), payload — данные для него. */
export function setPendingAction(type, payload = null) {
    pending = { type, payload, at: Date.now() };
}

/** Забирает действие своего типа ({ payload } или null). Чужое или просроченное не отдаёт; своё удаляет. */
export function takePendingAction(type, now = Date.now()) {
    if (!pending || pending.type !== type) return null;
    const taken = pending;
    pending = null;
    return now - taken.at <= LIFETIME_MS ? { payload: taken.payload } : null;
}
