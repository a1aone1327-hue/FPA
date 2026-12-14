/* ==============================
   #Описание
   ============================== */
/*
 * Привилегии аккаунта (по возрастанию): 0 — обычный пользователь,
 * 1 — Premium, 2 — VIP, 3 — ADMIN (владелец сайта).
 * Уровень хранится в users/{uid}.privilege. Это ТОЛЬКО подсказка для интерфейса:
 * настоящую защиту обеспечивают правила Firestore (firestore.rules).
 *
 * Экспортирует: PRIVILEGE, getPrivilegeLevel, getPrivilegeLabel, hasPrivilege.
 */

/* ==============================
   #Константы
   ============================== */
export const PRIVILEGE = Object.freeze({
    USER: 0,
    PREMIUM: 1,
    VIP: 2,
    ADMIN: 3
});

const LABELS = {
    [PRIVILEGE.USER]: "Обычный пользователь",
    [PRIVILEGE.PREMIUM]: "Premium",
    [PRIVILEGE.VIP]: "VIP",
    [PRIVILEGE.ADMIN]: "ADMIN"
};

/* ==============================
   #Основные функции
   ============================== */
/** Уровень привилегии профиля: целое от 0 до 3 (всё некорректное — 0). */
export function getPrivilegeLevel(profile) {
    const level = Number(profile?.privilege);
    return Number.isInteger(level) && level >= PRIVILEGE.USER && level <= PRIVILEGE.ADMIN ? level : PRIVILEGE.USER;
}

export function getPrivilegeLabel(profile) {
    return LABELS[getPrivilegeLevel(profile)];
}

/** true, если уровень профиля не ниже требуемого. */
export function hasPrivilege(profile, minLevel) {
    return getPrivilegeLevel(profile) >= minLevel;
}
