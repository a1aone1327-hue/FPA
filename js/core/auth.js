/* ==============================
   #Описание
   ============================== */
/*
 * Работа с Firebase Authentication: регистрация, вход, Google, сброс пароля,
 * подтверждение email, выход. Только действия — без интерфейса и без Firestore.
 * Документ профиля users/{uid} создаёт js/main.js через services/users.service.js.
 *
 * Экспортирует: registerWithEmail, loginWithEmail, loginWithGoogle,
 * completeRedirectLogin, sendResetEmail, resendVerificationEmail,
 * reloadCurrentUser, logout, onUserChanged, needsEmailVerification,
 * whenRegistrationSettled.
 * Зависит от: firebase.js, sdk/auth.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { auth } from "./firebase.js";
import {
    GoogleAuthProvider,
    browserLocalPersistence,
    browserSessionPersistence,
    createUserWithEmailAndPassword,
    getRedirectResult,
    onAuthStateChanged,
    sendEmailVerification,
    sendPasswordResetEmail,
    setPersistence,
    signInWithEmailAndPassword,
    signInWithPopup,
    signInWithRedirect,
    signOut,
    updateProfile
} from "./sdk/auth.js";

/* ==============================
   #Состояние
   ============================== */
// Регистрация — это несколько шагов (создать аккаунт → записать имя → отправить письмо),
// а Firebase сообщает о новом пользователе уже после первого. Чтобы профиль создавался
// с правильным именем, main.js дожидается этого обещания.
let pendingRegistration = Promise.resolve();

/* ==============================
   #Регистрация и вход
   ============================== */
/** Создаёт аккаунт, записывает имя и отправляет письмо для подтверждения email. */
export function registerWithEmail({ name, email, password }) {
    const run = (async () => {
        await setPersistence(auth, browserLocalPersistence);
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(credential.user, { displayName: name.trim() });
        await sendEmailVerification(credential.user);
        return credential.user;
    })();
    pendingRegistration = run.catch(() => {});
    return run;
}

/** remember = true — вход сохраняется между сессиями, false — только до закрытия вкладки. */
export async function loginWithEmail({ email, password, remember }) {
    await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    return credential.user;
}

/**
 * Вход через Google. Если браузер блокирует всплывающее окно, переходим на
 * вход через переадресацию (тогда вернёт null, а итог обработает completeRedirectLogin).
 */
export async function loginWithGoogle() {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await setPersistence(auth, browserLocalPersistence);
    try {
        const credential = await signInWithPopup(auth, provider);
        return credential.user;
    } catch (error) {
        if (error.code === "auth/popup-blocked" || error.code === "auth/operation-not-supported-in-this-environment") {
            await signInWithRedirect(auth, provider);
            return null;
        }
        throw error;
    }
}

/** Вызывается при старте: завершает вход через переадресацию. Возвращает ошибку или null. */
export async function completeRedirectLogin() {
    try {
        await getRedirectResult(auth);
        return null;
    } catch (error) {
        return error;
    }
}

/* ==============================
   #Пароль и подтверждение email
   ============================== */
export function sendResetEmail(email) {
    return sendPasswordResetEmail(auth, email.trim());
}

export function resendVerificationEmail() {
    if (!auth.currentUser) throw new Error("Нет вошедшего пользователя");
    return sendEmailVerification(auth.currentUser);
}

/** Перечитывает пользователя с сервера (нужно, чтобы увидеть подтверждённый email). */
export async function reloadCurrentUser() {
    if (!auth.currentUser) return null;
    await auth.currentUser.reload();
    return auth.currentUser;
}

/** true, если вошли по паролю и email ещё не подтверждён. Вход через Google подтверждения не требует. */
export function needsEmailVerification(user) {
    if (!user) return false;
    const usesPassword = user.providerData.some((provider) => provider.providerId === "password");
    return usesPassword && !user.emailVerified;
}

/* ==============================
   #Сессия
   ============================== */
export function logout() {
    return signOut(auth);
}

/** Подписка на вход/выход. callback получает пользователя или null. */
export function onUserChanged(callback) {
    return onAuthStateChanged(auth, callback);
}

/** Обещание «регистрация завершена» (уже выполнено, если регистрации нет). */
export function whenRegistrationSettled() {
    return pendingRegistration;
}
