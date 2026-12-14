/* ==============================
   #Описание
   ============================== */
/*
 * Страница профиля «Тех. поддержка». ЗАГЛУШКА: настоящее содержимое появится на отдельном шаге.
 * Файлы раздела (по образцу pages/auth): techsupport.js, techsupport.view.js, techsupport.logic.js.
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
    icon: "techsupport",
    title: "Тех. поддержка",
    description: "Чат с поддержкой.",
    back: true
});

export const init = section.init;
export const destroy = section.destroy;
