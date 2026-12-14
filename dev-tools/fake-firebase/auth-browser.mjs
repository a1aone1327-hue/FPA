/* ==============================
   #Описание
   ============================== */
/*
 * Подставка firebase-auth для БРАУЗЕРНЫХ проверок: пользователь уже вошёл (почта подтверждена).
 * Вход открывается, когда проверка вызывает window.__fpaGo(): так данные успевают подготовить заранее.
 */
const noop = async () => ({});
export const getAuth = () => ({ fake: true });
export class GoogleAuthProvider {}
export const browserLocalPersistence = {};
export const browserSessionPersistence = {};
export const createUserWithEmailAndPassword = noop;
export const getRedirectResult = async () => null;
export const sendEmailVerification = noop;
export const sendPasswordResetEmail = noop;
export const setPersistence = noop;
export const signInWithEmailAndPassword = noop;
export const signInWithPopup = noop;
export const signInWithRedirect = noop;
export const signOut = noop;
export const updateProfile = noop;

export function onAuthStateChanged(_auth, callback) {
    Promise.resolve(window.__fpaReady).then(() => callback({
        uid: "u1", email: "test@example.com", displayName: "Тест", emailVerified: true,
        providerData: [{ providerId: "password" }]
    }));
    return () => {};
}
