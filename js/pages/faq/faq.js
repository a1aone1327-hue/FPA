/* ==============================
   #Описание
   ============================== */
/*
 * Страница профиля «Частые вопросы». ЗАГЛУШКА: настоящее содержимое появится на отдельном шаге.
 * Файлы раздела (по образцу pages/auth): faq.js, faq.view.js, faq.logic.js.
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
    icon: "faq",
    title: "Частые вопросы",
    description: "Ответы на частые вопросы о приложении.",
    back: true
});

export const init = section.init;
export const destroy = section.destroy;
