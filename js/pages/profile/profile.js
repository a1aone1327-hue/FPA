/* ==============================
   #Описание
   ============================== */
/*
 * Страница профиля «Профиль». ЗАГЛУШКА: настоящее содержимое появится на отдельном шаге.
 * Файлы раздела (по образцу pages/auth): profile.js, profile.view.js, profile.logic.js.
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
    icon: "profile",
    title: "Профиль",
    description: "Данные аккаунта и настройки.",
    back: true
});

export const init = section.init;
export const destroy = section.destroy;
