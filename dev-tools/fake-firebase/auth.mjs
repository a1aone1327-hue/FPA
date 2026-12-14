/* Подставка firebase-auth: вход не проверяется, нужны только имена, которые импортирует приложение. */
const noop = async () => ({});
export const getAuth = () => ({ fake: true });
export class GoogleAuthProvider {}
export const browserLocalPersistence = {};
export const browserSessionPersistence = {};
export const createUserWithEmailAndPassword = noop;
export const getRedirectResult = async () => null;
export const onAuthStateChanged = () => () => {};
export const sendEmailVerification = noop;
export const sendPasswordResetEmail = noop;
export const setPersistence = noop;
export const signInWithEmailAndPassword = noop;
export const signInWithPopup = noop;
export const signInWithRedirect = noop;
export const signOut = noop;
export const updateProfile = noop;
