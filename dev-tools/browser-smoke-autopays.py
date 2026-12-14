"""
Браузерная проверка раздела «Автоплатежи» на подставке Firebase (dev-tools/fake-firebase).
Нужны Python-пакет playwright и Chromium. Запуск из корня проекта:
    python3 dev-tools/browser-smoke-autopays.py
Правила безопасности здесь НЕ проверяются (нужен эмулятор Firebase). Скриншоты — в /tmp/fpa-shots.
"""
import functools, http.server, os, pathlib, sys, threading
from playwright.sync_api import sync_playwright, expect

ROOT = pathlib.Path(__file__).resolve().parent.parent
FAKE = ROOT / "dev-tools" / "fake-firebase"
SHOTS = pathlib.Path("/tmp/fpa-shots"); SHOTS.mkdir(exist_ok=True)
SDK = "https://www.gstatic.com/firebasejs/12.11.0/"
MODULES = {"firebase-app.js": "app.mjs", "firebase-firestore.js": "firestore.mjs", "firebase-auth.js": "auth-browser.mjs"}

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args, **kwargs):
        pass

handler = functools.partial(QuietHandler, directory=str(ROOT))
server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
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

SEED = """
async () => {
  const fake = await import("https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js");
  const { createDefaultBaseCategories } = await import("/js/services/categories.model.js");
  const cats = createDefaultBaseCategories();
  const exp = cats.find(c => c.type === "expense" && !c.parentId);
  const inc = cats.find(c => c.type === "income" && !c.parentId);
  fake.__seed("users/u1", { name: "Тест", email: "test@example.com", privilege: 0, settings: { currency: "RUB", theme: "light" } });
  fake.__seed("users/u1/accounts/a1", { name: "Основной", icon: "💳", color: "#3550d8", currency: "RUB", initialBalanceMinor: 10000000, balanceMinor: 10000000, archived: false, createdAt: new fake.Timestamp(1), updatedAt: new fake.Timestamp(1) });
  return { expense: exp.id, income: inc.id, expenseName: exp.name };
}
"""

with sync_playwright() as p:
    browser = p.chromium.launch()
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
    page.route("**/*", route_sdk)
    page.add_init_script("window.__fpaReady = new Promise(r => { window.__fpaGo = r; });")

    page.goto(f"{BASE}/#/autopays")
    ids = page.evaluate(SEED)
    page.evaluate("window.__fpaGo()")

    # --- пусто
    page.wait_for_timeout(500)
    if errors: print("ОШИБКИ КОНСОЛИ:", errors)
    expect(page.get_by_text("Пока нет ни одного автоплатежа")).to_be_visible(); ok("пустой раздел предлагает создать автоплатёж")

    # --- создание с началом в прошлом
    page.get_by_role("button", name="Новый автоплатёж").first.click()
    dialog = page.locator("dialog")
    dialog.get_by_label("Название").fill("Аренда <b>квартиры</b>")
    dialog.get_by_label("Сумма").fill("35 000")
    dialog.get_by_label("Категория").select_option(ids["expense"])
    past = page.evaluate("""async () => { const d = await import('/js/utils/dates.js'); return d.addDays(d.todayString(), -70); }""")
    dialog.get_by_label("Первый платёж").fill(past)
    expect(dialog.locator('[data-slot="hints"]')).to_contain_text("Начало в прошлом"); ok("форма предупреждает, сколько операций создастся сразу")
    expect(dialog.locator('[data-slot="hints"]')).to_contain_text("Дальше:"); ok("форма показывает ближайшие платежи")
    page.screenshot(path=str(SHOTS / "form.png"))

    # проверка ошибок: пустая сумма
    dialog.get_by_label("Сумма").fill("")
    dialog.get_by_role("button", name="Создать").click()
    expect(dialog.locator('[data-error="amount"]')).to_be_visible(); ok("пустая сумма не проходит проверку")
    dialog.get_by_label("Сумма").fill("35 000")
    dialog.get_by_role("button", name="Создать").click()
    expect(page.locator("dialog")).to_have_count(0)

    # --- карточка, ленты и созданные операции
    card = page.locator(".ap-card").first
    expect(card).to_contain_text("Аренда <b>квартиры</b>"); ok("название выводится как текст, разметка не исполняется")
    assert page.locator(".ap-card b").count() == 0
    expect(card).to_contain_text("Каждый месяц")
    expect(page.locator(".ap-feed")).to_be_visible(); ok("лента ближайших списаний показана")
    expect(page.locator(".toast", has_text="По автоплатежам создано операций")).to_be_visible(); ok("сообщение о созданных операциях")
    page.wait_for_timeout(100)
    created = page.evaluate("""async () => { const f = await import('https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js'); return { ops: f.__list('users/u1/transactions').length, balance: f.__read('users/u1/accounts/a1').balanceMinor }; }""")
    assert created["ops"] >= 2 and created["balance"] == 10000000 - 3500000 * created["ops"], created
    ok(f"операций создано {created['ops']}, остаток аккаунта уменьшился на нужную сумму")
    page.screenshot(path=str(SHOTS / "list-light.png"), full_page=True)

    # --- «Операции»: значок автоплатежа
    page.goto(f"{BASE}/#/transactions")
    page.get_by_role("button", name="Предыдущий месяц").click()   # платежи начались 70 дней назад: они в прошлых месяцах
    expect(page.locator(".tx-row__auto").first).to_be_visible(); ok("в «Операциях» операция автоплатежа помечена значком")

    # --- пауза / возобновление / архив
    page.goto(f"{BASE}/#/autopays")
    page.wait_for_timeout(300)
    page.get_by_role("button", name="Пауза").click()
    expect(page.get_by_role("tab", name="На паузе")).to_contain_text("1"); ok("пауза переносит автоплатёж на вкладку «На паузе»")
    page.get_by_role("tab", name="На паузе").click()
    expect(page.locator(".ap-card")).to_contain_text("На паузе")
    page.get_by_role("button", name="Возобновить").click()
    expect(page.get_by_role("tab", name="Действуют")).to_contain_text("1"); ok("возобновление возвращает в «Действуют»")
    page.get_by_role("tab", name="Действуют").click()
    page.get_by_role("button", name="В архив").click()
    page.locator("dialog").get_by_role("button", name="В архив").click()
    expect(page.get_by_role("tab", name="Архив")).to_contain_text("1"); ok("архив через подтверждение")
    page.get_by_role("tab", name="Архив").click()
    page.get_by_role("button", name="Вернуть").click()
    expect(page.get_by_role("tab", name="Действуют")).to_contain_text("1"); ok("возврат из архива")

    # --- правка
    page.get_by_role("tab", name="Действуют").click()
    page.locator(".ap-card__open").first.click()
    page.locator("dialog").get_by_label("Сумма").fill("40 000")
    page.locator("dialog").get_by_role("button", name="Сохранить").click()
    expect(page.locator(".ap-card__amount").first).to_contain_text("40")
    ok("правка суммы сохраняется")

    # --- свой интервал
    page.get_by_role("button", name="Новый автоплатёж").first.click()
    d = page.locator("dialog")
    d.get_by_label("Повторять").select_option("custom")
    expect(d.get_by_label("Каждые")).to_be_visible(); ok("«Свой интервал» открывает поля «Каждые N»")
    d.get_by_label("Название").fill("Зарплата")
    d.get_by_label("Вид").first.check() if False else d.get_by_text("Доход", exact=True).click()
    d.get_by_label("Сумма").fill("100000")
    d.get_by_label("Категория").select_option(ids["income"])
    d.get_by_label("Каждые").fill("2")
    d.locator('select[name="unit"]').select_option("week")
    expect(d.locator('[data-slot="hints"]')).to_contain_text("Каждые 2 недели")
    d.get_by_role("button", name="Создать").click()
    expect(page.locator(".ap-card", has_text="Зарплата")).to_be_visible(); ok("доход с интервалом «раз в две недели» создан")
    page.screenshot(path=str(SHOTS / "list-after.png"), full_page=True)

    # --- поиск
    page.get_by_label("Поиск по автоплатежам").fill("зарп")
    expect(page.locator(".ap-card")).to_have_count(1); ok("поиск фильтрует список")
    page.get_by_label("Поиск по автоплатежам").fill("")

    # --- тёмная тема
    page.evaluate("document.documentElement.dataset.theme = 'dark'")
    page.screenshot(path=str(SHOTS / "list-dark.png"), full_page=True); ok("тёмная тема отрисована")
    page.evaluate("document.documentElement.dataset.theme = 'light'")

    # --- телефон 360 px
    page.set_viewport_size({"width": 360, "height": 780})
    page.wait_for_timeout(200)
    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert overflow <= 0, f"горизонтальная прокрутка на 360 px: {overflow}"
    ok("на ширине 360 px нет горизонтальной прокрутки")
    page.screenshot(path=str(SHOTS / "mobile.png"), full_page=True)
    page.get_by_role("button", name="Новый автоплатёж").first.click()
    overflow = page.evaluate("document.querySelector('dialog').scrollWidth - document.querySelector('dialog').clientWidth")
    assert overflow <= 0, f"форма шире экрана: {overflow}"
    page.screenshot(path=str(SHOTS / "mobile-form.png")); ok("форма помещается на экране телефона")

    assert not errors, errors
    ok("в консоли браузера нет ошибок")
    browser.close()

print(f"\nГотово: {passed} проверок прошли.")
