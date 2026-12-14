"""
Браузерная проверка раздела «Главная» на подставке Firebase (dev-tools/fake-firebase).
Нужны Python-пакет playwright и Chromium. Запуск из корня проекта:
    python3 dev-tools/browser-smoke-dashboard.py
Правила безопасности здесь НЕ проверяются (нужен эмулятор Firebase). Скриншоты — в /tmp/fpa-shots.
"""
import functools, http.server, pathlib, re, threading
from playwright.sync_api import sync_playwright, expect

ROOT = pathlib.Path(__file__).resolve().parent.parent
FAKE = ROOT / "dev-tools" / "fake-firebase"
SHOTS = pathlib.Path("/tmp/fpa-shots"); SHOTS.mkdir(exist_ok=True)
SDK = "https://www.gstatic.com/firebasejs/12.11.0/"
MODULES = {"firebase-app.js": "app.mjs", "firebase-firestore.js": "firestore.mjs", "firebase-auth.js": "auth-browser.mjs"}

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args, **kwargs):
        pass

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(ROOT)))
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{server.server_port}"

passed = 0
def ok(name):
    global passed; passed += 1; print("  ✓", name)

def route_sdk(route):
    url = route.request.url
    name = url.split("/")[-1]
    if url.startswith(SDK) and name in MODULES:
        route.fulfill(body=(FAKE / MODULES[name]).read_text(encoding="utf-8"), content_type="text/javascript")
    elif "googleapis" in url or "gstatic.com/s/" in url:
        route.abort()
    else:
        route.continue_()

# Данные: аккаунт, расходы и доходы за несколько месяцев, бюджет с превышением, цель, автоплатёж и кредит.
SEED_FULL = """
async () => {
  const fake = await import("https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js");
  const dates = await import("/js/utils/dates.js");
  const { createDefaultBaseCategories } = await import("/js/services/categories.model.js");
  const credit = await import("/js/services/credits.model.js");
  const cats = createDefaultBaseCategories();
  const food = cats.find(c => c.type === "expense" && !c.parentId);
  const fun = cats.filter(c => c.type === "expense" && !c.parentId)[1];
  const income = cats.find(c => c.type === "income" && !c.parentId);
  const today = dates.todayString();
  const month = today.slice(0, 7);
  const ts = new fake.Timestamp(1);
  const day = (n) => month + "-" + String(n).padStart(2, "0");
  const ago = (days) => dates.addDays(today, -days);
  fake.__seed("users/u1", { name: "Тест", email: "test@example.com", privilege: 0, settings: { currency: "RUB", theme: "light" } });
  fake.__seed("users/u1/accounts/a1", { name: "Основной", icon: "💳", color: "#3550d8", currency: "RUB", initialBalanceMinor: 0, balanceMinor: 12500000, archived: false, createdAt: ts, updatedAt: ts });
  fake.__seed("users/u1/accounts/a2", { name: "Наличные", icon: "💵", color: "#3550d8", currency: "RUB", initialBalanceMinor: 0, balanceMinor: 500000, archived: false, createdAt: ts, updatedAt: ts });
  const put = (id, extra) => fake.__seed("users/u1/transactions/" + id, { type: "expense", currency: "RUB", note: "", tags: [], accountId: "a1", createdAt: ts, updatedAt: ts, ...extra });
  // текущий месяц (в первый день месяца тоже есть данные)
  put("t1", { type: "income", amountMinor: 10000000, categoryId: income.id, date: ago(0) });
  put("t2", { amountMinor: 700000, categoryId: food.id, date: ago(0) });
  put("t3", { amountMinor: 900000, categoryId: fun.id, date: ago(0) });
  // прошлые месяцы
  for (let m = 1; m <= 5; m++) {
    const d = dates.addDays(today.slice(0, 8) + "01", -m * 30);
    put("h" + m, { type: "income", amountMinor: 9000000, categoryId: income.id, date: d });
    put("e" + m, { amountMinor: 1200000 * m, categoryId: food.id, date: d });
  }
  // бюджет текущего месяца: общий лимит и лимиты по двум категориям; еда и досуг превышены
  fake.__seed("users/u1/budgets/" + month, { totalLimitMinor: 1200000, reserveMinor: null, plannedIncomeMinor: null, rollover: false, warnPercent: 80,
    limits: [{ categoryId: food.id, kind: "amount", amountMinor: 500000 }, { categoryId: fun.id, kind: "amount", amountMinor: 500000 }] });
  fake.__seed("users/u1/goals/g1", { name: "Отпуск", note: "", icon: "🏖️", color: "#3550d8", currency: "RUB", targetMinor: 10000000, savedMinor: 2500000,
    deadline: dates.addDays(today, 120), status: "active", archived: false, achievedAt: null, createdAt: ts, updatedAt: ts });
  fake.__seed("users/u1/autopays/r1", { name: "Аренда", note: "", type: "expense", amountMinor: 3500000, currency: "RUB", accountId: "a1", categoryId: food.id,
    unit: "month", every: 1, startDate: dates.addDays(today, 3), endDate: null, nextDate: dates.addDays(today, 3), lastRunDate: null, generatedCount: 0,
    status: "active", archived: false, createdAt: ts, updatedAt: ts });
  const terms = { principalMinor: 100000000, rateBp: 1200, termMonths: 12, paymentType: "annuity", firstPaymentDate: dates.addDays(today, 6) };
  fake.__seed("users/u1/credits/k1", { name: "Автокредит", note: "", currency: "RUB", accountId: "a1", categoryId: food.id, archived: false, ...terms, ...credit.initialState(terms), createdAt: ts, updatedAt: ts });
  return { food: food.name, fun: fun.name };
}
"""
SEED_EMPTY = """
async () => {
  const fake = await import("https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js");
  fake.__seed("users/u1", { name: "Тест", email: "test@example.com", privilege: 0, settings: { currency: "RUB", theme: "light" } });
}
"""

def open_app(browser, seed, viewport=None):
    context = browser.new_context(viewport=viewport or {"width": 1280, "height": 1000})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
    page.route("**/*", route_sdk)
    page.add_init_script("window.__fpaReady = new Promise(r => { window.__fpaGo = r; });")
    page.goto(f"{BASE}/#/dashboard")
    info = page.evaluate(seed)
    page.evaluate("window.__fpaGo()")
    return page, errors, info

with sync_playwright() as p:
    browser = p.chromium.launch()

    # ---------- полный набор данных ----------
    page, errors, info = open_app(browser, SEED_FULL)
    top = lambda: page.locator("dialog[open]").last

    expect(page.locator(".dash-card", has_text="Общий баланс")).to_contain_text(re.compile(r"130\s000")); ok("общий баланс — сумма остатков аккаунтов (130 000 ₽)")
    expect(page.locator(".dash-card", has_text="Общий баланс")).to_contain_text("в целях 25 000"); ok("в карточке баланса видно, сколько отложено в целях")
    expect(page.locator(".dash-card", has_text="Доходы за месяц")).to_contain_text(re.compile(r"100\s000")); ok("доходы за месяц")
    expect(page.locator(".dash-card", has_text="Расходы за месяц")).to_contain_text(re.compile(r"16\s000")); ok("расходы за месяц")
    expect(page.locator(".dash-card", has_text="Расходы за месяц")).to_contain_text("Итог месяца"); ok("итог месяца под расходами")
    expect(page.locator(".dash-card", has_text="Остаток бюджета")).to_contain_text("Превышен"); ok("остаток бюджета: статус «Превышен»")
    expect(page.locator(".dash-card", has_text="Ближайший платёж")).to_contain_text("Аренда"); ok("ближайший платёж — аренда (раньше кредита)")
    expect(page.locator(".dash-card", has_text="Главная цель")).to_contain_text("Отпуск"); ok("главная цель — «Отпуск»")
    expect(page.locator(".dash-card", has_text="Главная цель")).to_contain_text("25 %"); ok("прогресс главной цели 25 %")
    page.screenshot(path=str(SHOTS / "dashboard.png"), full_page=True)

    # --- график и период
    expect(page.locator(".dash-chart__svg")).to_be_visible()
    assert page.locator(".dash-chart rect.dash-bar").count() == 62, page.locator(".dash-chart rect.dash-bar").count()
    ok("график «Месяц»: 31 день × доход и расход")
    page.get_by_role("tab", name="6 месяцев").click()
    assert page.locator(".dash-chart rect.dash-bar").count() == 12
    labels = page.eval_on_selector_all(".dash-chart__svg text.dash-axis", "els => els.map((e) => e.textContent)")[5:]   # первые пять подписей — ось сумм
    current = page.evaluate("['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'][new Date().getMonth()]")
    assert len(labels) == 6 and labels[-1] == current, labels
    ok("график «6 месяцев»: 6 месяцев × 2 столбца, последний — текущий")
    page.get_by_role("tab", name="Год").click()
    assert page.locator(".dash-chart rect.dash-bar").count() == 24; ok("график «Год»: 12 месяцев × 2 столбца")
    expect(page.locator(".dash-chart")).to_contain_text("Доходы и расходы, год"); ok("заголовок графика следует за периодом")
    assert page.locator(".dash-chart svg title").count() >= 12; ok("у столбцов есть подсказки для чтения с экрана и мыши")
    page.screenshot(path=str(SHOTS / "dashboard-chart-year.png"), full_page=True)

    # --- план и факт
    expect(page.locator(".dash-plan")).to_contain_text("План превышен"); ok("план/факт: потрачено больше плана")
    expect(page.locator(".dash-plan")).to_contain_text(re.compile(r"16\s000"))
    expect(page.locator(".dash-plan .dash-track__fill--over")).to_be_visible()

    # --- виджеты
    expect(page.get_by_role("region", name="Ближайшие списания")).to_contain_text("Аренда")
    expect(page.get_by_role("region", name="Ближайшие списания")).to_contain_text("Автокредит"); ok("ближайшие списания: автоплатёж и кредит вместе")
    over = page.get_by_role("region", name="Превышения бюджета")
    expect(over).to_contain_text(info["food"]); expect(over).to_contain_text(info["fun"]); ok("превышения бюджета: обе категории")
    expect(over).to_contain_text("Общий лимит месяца"); ok("превышение общего лимита показано отдельно")
    expect(page.locator(".dash-streak")).to_be_visible()
    expect(page.get_by_role("region", name="Серия без нарушений")).to_contain_text("подряд без превышения"); ok("серия дней без превышения показана")

    # --- ссылки карточек
    page.locator(".dash-card", has_text="Остаток бюджета").click()
    expect(page).to_have_url(re.compile(r"#/budget")); ok("карточка бюджета ведёт в «Бюджет»")
    page.goto(f"{BASE}/#/dashboard")

    # --- быстрые действия
    page.get_by_role("button", name="Добавить операцию").first.click()
    expect(page).to_have_url(re.compile(r"#/transactions"))
    expect(top()).to_contain_text("Новая операция"); ok("«Добавить операцию» открывает форму новой операции")
    top().get_by_role("button", name="Отмена").click()
    page.goto(f"{BASE}/#/dashboard")
    page.get_by_role("button", name="Пополнить цель").click()
    expect(page).to_have_url(re.compile(r"#/goals"))
    expect(top()).to_contain_text("Пополнить: Отпуск"); ok("«Пополнить цель» открывает взнос в главную цель")
    top().get_by_role("button", name="Отмена").click()

    # --- форма не всплывает при обычном заходе
    page.goto(f"{BASE}/#/transactions")
    page.wait_for_timeout(300)
    assert page.locator("dialog[open]").count() == 0; ok("при обычном заходе в «Операции» форма сама не открывается")

    # --- тёмная тема, телефон
    page.goto(f"{BASE}/#/dashboard")
    page.evaluate("document.documentElement.dataset.theme = 'dark'")
    page.screenshot(path=str(SHOTS / "dashboard-dark.png"), full_page=True)
    page.evaluate("document.documentElement.dataset.theme = 'light'"); ok("тёмная тема отрисована")
    page.set_viewport_size({"width": 360, "height": 780})
    page.wait_for_timeout(250)
    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    if overflow > 0:
        print("ШИРОКИЕ:", page.evaluate("""[...document.querySelectorAll('.view *')].filter(e => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).slice(0, 8).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))"""))
    assert overflow <= 0, f"горизонтальная прокрутка на 360 px: {overflow}"; ok("на ширине 360 px нет горизонтальной прокрутки")
    page.screenshot(path=str(SHOTS / "dashboard-mobile.png"), full_page=True)
    assert not errors, errors
    ok("в консоли браузера нет ошибок (полные данные)")
    page.context.close()

    # ---------- пустой пользователь ----------
    page, errors, _ = open_app(browser, SEED_EMPTY)
    expect(page.locator(".dash-insight")).to_contain_text("Начните с аккаунта"); ok("новичку предлагают создать аккаунт")
    expect(page.locator(".dash-card", has_text="Общий баланс")).to_contain_text(re.compile(r"0\s₽")); ok("пустой баланс показывается нулём")
    expect(page.locator(".dash-card", has_text="Остаток бюджета")).to_contain_text("Не задан")
    expect(page.locator(".dash-card", has_text="Главная цель")).to_contain_text("Нет целей")
    expect(page.locator(".dash-card", has_text="Ближайший платёж")).to_contain_text("Нет"); ok("пустые карточки не ломаются")
    expect(page.locator(".dash-chart")).to_contain_text("операций нет"); ok("пустой график объясняет, почему пусто")
    expect(page.get_by_role("region", name="Серия без нарушений")).to_contain_text("Задайте лимиты"); ok("серия без бюджета подсказывает задать лимиты")
    expect(page.get_by_role("button", name="Пополнить цель")).to_be_disabled(); ok("«Пополнить цель» недоступна, пока нет цели")
    page.screenshot(path=str(SHOTS / "dashboard-empty.png"), full_page=True)
    page.locator(".dash-insight").get_by_role("button", name="Создать аккаунт").click()
    expect(page.locator("dialog[open]").last).to_contain_text("Новый аккаунт"); ok("кнопка новичка открывает создание аккаунта")
    assert not errors, errors
    ok("в консоли браузера нет ошибок (пустой пользователь)")
    browser.close()

print(f"\nГотово: {passed} проверок прошли.")
