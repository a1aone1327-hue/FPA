/* ==============================
   #Описание
   ============================== */
/*
 * Тема оформления. Ставит на <html> атрибут data-theme="light" или "dark"
 * (стили — css/05-themes.css). Выбор «system» следует за настройкой системы.
 *
 * Экспортирует: applyTheme(preference).
 */

/* ==============================
   #Состояние
   ============================== */
const media = window.matchMedia("(prefers-color-scheme: dark)");
let preference = "system";

/* ==============================
   #Основные функции
   ============================== */
function resolveTheme() {
    if (preference === "light" || preference === "dark") return preference;
    return media.matches ? "dark" : "light";
}

function paint() {
    document.documentElement.dataset.theme = resolveTheme();
}

/** preference: "light" | "dark" | "system". Неизвестное значение считается «system». */
export function applyTheme(newPreference = "system") {
    preference = ["light", "dark"].includes(newPreference) ? newPreference : "system";
    paint();
}

/* ==============================
   #Обработчики
   ============================== */
media.addEventListener("change", paint);
