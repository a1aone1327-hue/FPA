/* ==============================
   #Описание
   ============================== */
/*
 * Точка входа. Следит за входом в аккаунт и решает, что показать:
 *   не вошёл → страница входа; вошёл, но email не подтверждён → экран подтверждения;
 *   вошёл и всё в порядке → каркас приложения (js/shell), внутри которого роутер открывает разделы.
 * Единственное место, где создаётся профиль users/{uid} при первом входе.
 * Здесь же запускаются общие службы данных (категории, аккаунты, цели, автоплатежи, кредиты и долги).
 *
 * Зависит от: core/*, services/users.service.js, pages/*.
 */

/* ==============================
   #Импорты
   ============================== */
import { completeRedirectLogin, logout, needsEmailVerification, onUserChanged, whenRegistrationSettled } from "./core/auth.js";
import { getLoadErrorMessage, showLoadError, showSplash } from "./core/boot-screens.js";
import { isFirebaseConfigured } from "./core/firebase.js";
import { getState, setState } from "./core/store.js";
import { applyTheme } from "./core/theme.js";
import { showToast } from "./core/ui.js";
import { startAccounts, stopAccounts } from "./services/accounts.service.js";
import { startAutopays, stopAutopays } from "./services/autopays.service.js";
import { startCredits, stopCredits } from "./services/credits.service.js";
import { startDebts, stopDebts } from "./services/debts.service.js";
import { startCategories, stopCategories } from "./services/categories.service.js";
import { startGoals, stopGoals } from "./services/goals.service.js";
import { ensureUserProfile } from "./services/users.service.js";
import * as authPage from "./pages/auth/auth.js";
import { getAuthErrorMessage, isSilentAuthError } from "./pages/auth/auth.logic.js";
import * as shell from "./shell/shell.js";

/* ==============================
   #Состояние
   ============================== */
const root = document.getElementById("app-root");
let currentPage = null;
let sessionToken = 0;   // номер текущей сессии: ответы от старых сессий игнорируем

/* ==============================
   #Экраны
   ============================== */
function mount(page, pageContext) {
    if (currentPage) currentPage.destroy();
    currentPage = page;
    page.init(root, pageContext);
}

function showSplashScreen() {
    if (currentPage) currentPage.destroy();
    currentPage = null;
    showSplash(root);
}

/** Выбирает экран по состоянию: подтверждение email или приложение. */
function route() {
    const { user } = getState();
    if (needsEmailVerification(user)) {
        mount(authPage, { mode: "verify", user, onVerified: route });
    } else {
        mount(shell);
    }
}

/* ==============================
   #Сессия
   ============================== */
async function startSession(user, token) {
    stopCategories();
    stopAccounts();
    stopGoals();
    stopAutopays();
    stopCredits();
    stopDebts();
    showSplashScreen();
    try {
        await whenRegistrationSettled();
        const profile = await ensureUserProfile(user);
        if (token !== sessionToken) return;
        setState({ status: "ready", user, profile });
        applyTheme(profile?.settings?.theme);
        // Общие данные, которые нужны сразу нескольким разделам, запускаем один раз на сессию.
        startCategories(user.uid);
        startAccounts(user.uid);
        startGoals(user.uid);
        // Автоплатежи сами создают операции за наступившие дни: сообщаем, сколько появилось.
        startAutopays(user.uid, {
            onCreated: (count) => showToast(`По автоплатежам создано операций: ${count}.`, { type: "info" })
        });
        startCredits(user.uid);
        startDebts(user.uid);
        route();
    } catch (error) {
        if (token !== sessionToken) return;
        console.error("[main] Не удалось загрузить профиль:", error);
        if (currentPage) currentPage.destroy();
        currentPage = null;
        showLoadError(root, {
            message: getLoadErrorMessage(error),
            onRetry: () => startSession(user, token),
            onLogout: () => logout()
        });
    }
}

function handleUserChanged(user) {
    const token = ++sessionToken;
    if (!user) {
        stopCategories();
        stopAccounts();
        stopGoals();
        stopAutopays();
        stopCredits();
        stopDebts();
        setState({ status: "signed-out", user: null, profile: null });
        applyTheme("system");
        mount(authPage, { mode: "login" });
        return;
    }
    startSession(user, token);
}

/* ==============================
   #Запуск
   ============================== */
async function start() {
    if (!isFirebaseConfigured()) {
        root.innerHTML = `<div class="splash" role="alert"><h1 class="splash__title">Firebase не настроен</h1>
            <p class="splash__text">Заполните ключи в js/core/firebase-config.js.</p></div>`;
        return;
    }

    const redirectError = await completeRedirectLogin();
    if (redirectError && !isSilentAuthError(redirectError)) {
        console.warn("[auth]", redirectError.code || redirectError);
        showToast(getAuthErrorMessage(redirectError), { type: "error" });
    }

    onUserChanged(handleUserChanged);
}

start();
