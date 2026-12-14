/* ==============================
   #Описание
   ============================== */
/*
 * Каркас приложения: чистые функции без DOM и Firebase.
 * Проверяются в dev-tools/test-shell-logic.mjs.
 *
 * Экспортирует: getInitials, getSafePhotoUrl, splitSections.
 */

/* ==============================
   #Основные функции
   ============================== */
/** Одна или две буквы для аватара: из имени, иначе из email, иначе «?». */
export function getInitials(name, email) {
    const words = String(name ?? "").trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    if (words.length === 1) return words[0].slice(0, 1).toUpperCase();
    const letter = String(email ?? "").trim().slice(0, 1);
    return letter ? letter.toUpperCase() : "?";
}

/** Адрес фото для аватара — только https, иначе пустая строка (защита от чужих схем вроде javascript:). */
export function getSafePhotoUrl(url) {
    const value = String(url ?? "").trim();
    return /^https:\/\//i.test(value) ? value : "";
}

/** Делит разделы на закреплённые в нижней панели телефона и остальные («Ещё»). */
export function splitSections(sections, primaryIds) {
    return {
        primary: primaryIds.map((id) => sections.find((section) => section.id === id)).filter(Boolean),
        more: sections.filter((section) => !primaryIds.includes(section.id))
    };
}
