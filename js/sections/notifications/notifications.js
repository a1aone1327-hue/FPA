/* ==============================
   #Описание
   ============================== */
/*
 * Раздел «Уведомления». ЗАГЛУШКА: настоящее содержимое появится на отдельном шаге.
 * Файлы раздела (по образцу pages/auth): notifications.js, notifications.view.js, notifications.logic.js.
 *
 * Экспортирует: init(container, context), destroy().
 */

/* ==============================
   #Импорты
   ============================== */
import { createStubSection } from "../../core/section-stub.js";

/* ==============================
   #Экспорт
   ============================== */
const section = createStubSection({
    icon: "notifications",
    title: "Уведомления",
    description: "Превышения бюджета, ближайшие платежи и ответы поддержки.",
    back: false
});

export const init = section.init;
export const destroy = section.destroy;
