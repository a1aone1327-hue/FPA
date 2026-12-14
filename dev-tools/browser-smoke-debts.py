"""
Браузерная проверка вкладки «Долги между людьми» (раздел «Кредиты и долги») на подставке Firebase (dev-tools/fake-firebase).
Нужны Python-пакет playwright и Chromium. Запуск из корня проекта:
    python3 dev-tools/browser-smoke-debts.py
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

SEED = """
async () => {
  const fake = await import("https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js");
  fake.__seed("users/u1", { name: "Тест", email: "test@example.com", privilege: 0, settings: { currency: "RUB", theme: "light" } });
  fake.__seed("users/u1/accounts/a1", { name: "Основной", icon: "💳", color: "#3550d8", currency: "RUB", initialBalanceMinor: 100000000, balanceMinor: 100000000, archived: false, createdAt: new fake.Timestamp(1), updatedAt: new fake.Timestamp(1) });
}
"""
READ = """
async () => {
  const f = await import("https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js");
  return { balance: f.__read("users/u1/accounts/a1").balanceMinor, ops: f.__list("users/u1/transactions"), debts: f.__list("users/u1/debts") };
}
"""
DATE = """async (days) => { const t = await import('/js/utils/dates.js'); return t.addDays(t.todayString(), days); }"""

with sync_playwright() as p:
    browser = p.chromium.launch()
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
    page.route("**/*", route_sdk)
    page.add_init_script("window.__fpaReady = new Promise(r => { window.__fpaGo = r; });")

    page.goto(f"{BASE}/#/debts")
    page.evaluate(SEED)
    page.evaluate("window.__fpaGo()")
    top = lambda: page.locator("dialog[open]").last

    page.get_by_role("tab", name="Долги между людьми").click()
    expect(page.get_by_text("Пока нет ни одного долга")).to_be_visible(); ok("пустая вкладка «Долги» предлагает добавить долг")
    expect(page.get_by_role("button", name="Новый долг").first).to_be_visible(); ok("кнопка в шапке стала «Новый долг»")

    # --- дал в долг, деньги учитываются
    page.get_by_role("button", name="Новый долг").first.click()
    d = top()
    d.get_by_label("Кому одолжил").fill("Иван <b>П</b>")
    d.get_by_label("Сумма", exact=True).fill("10 000")
    expect(d.locator("[data-tracked-hint]")).to_contain_text("С аккаунта спишется"); ok("форма объясняет, что спишется с аккаунта и это не расход")
    page.screenshot(path=str(SHOTS / "debt-form.png"))
    d.get_by_role("button", name="Добавить долг").click()
    expect(page.locator("dialog[open]")).to_have_count(0)

    card = page.locator(".cr-card").first
    expect(card).to_contain_text("Иван <b>П</b>"); ok("имя выводится как текст, разметка не исполняется")
    assert page.locator(".cr-card b").count() == 0
    expect(card).to_contain_text("Мне должны")
    expect(page.locator(".cr-summary")).to_contain_text("Мне должны"); ok("итоги «Мне должны» показаны")
    state = page.evaluate(READ)
    assert state["balance"] == 100000000 - 1000000 and len(state["ops"]) == 1 and state["ops"][0]["type"] == "debt_out", state
    ok("создана операция debt_out, деньги ушли с аккаунта")
    page.screenshot(path=str(SHOTS / "debts-list.png"), full_page=True)

    # --- «Операции»: не расход, фильтр, только просмотр
    page.goto(f"{BASE}/#/transactions")
    row = page.locator(".tx-row", has_text="Дал в долг").first
    expect(row).to_be_visible(); ok("в «Операциях» видна операция «Дал в долг»")
    metrics = page.locator(".tx-metric", has_text="Расходы").first
    assert "10 000" not in metrics.inner_text(), metrics.inner_text()
    ok("выданный долг не попал в расходы месяца")
    page.get_by_role("button", name="Долги", exact=True).click()
    expect(page.locator(".tx-row")).to_have_count(1); ok("фильтр «Долги» оставляет только операции по долгам")
    page.locator(".tx-row").first.click()
    expect(top()).to_contain_text("Операция по долгу"); ok("операция по долгу открывается только для просмотра")
    top().locator("button.btn", has_text="Закрыть").click()

    # --- частичное погашение
    page.goto(f"{BASE}/#/debts")
    page.get_by_role("tab", name="Долги между людьми").click()
    page.get_by_role("button", name="Мне вернули").first.click()
    r = top()
    r.get_by_label("Сумма", exact=True).fill("99 999")
    r.get_by_role("button", name="Мне вернули").click()
    expect(r.locator('[data-error="amount"]')).to_contain_text("больше остатка"); ok("сумма больше остатка не проходит проверку")
    r.get_by_label("Сумма", exact=True).fill("3 000")
    expect(r.locator('[data-slot="hints"]')).to_contain_text("Останется вернуть"); ok("форма показывает, сколько останется вернуть")
    r.get_by_role("button", name="Мне вернули").click()
    expect(page.locator(".cr-card").first).to_contain_text("Возвращено"); ok("частичное погашение записано")
    expect(page.locator(".cr-card").first.locator(".cr-card__balance")).to_contain_text(re.compile(r"7\s000")); ok("остаток долга уменьшился до 7 000 ₽")
    state = page.evaluate(READ)
    assert state["balance"] == 100000000 - 1000000 + 300000 and len(state["ops"]) == 2, state
    ok("операция debt_in, деньги вернулись на аккаунт")

    # --- подробнее, отмена погашения
    page.get_by_role("button", name="Подробнее").first.click()
    expect(top().locator(".cr-history__item")).to_have_count(1); ok("в истории одно погашение")
    page.screenshot(path=str(SHOTS / "debt-detail.png"))
    top().get_by_role("button", name="Отменить последнее погашение").click()
    top().get_by_role("button", name="Отменить погашение").click()
    expect(page.locator(".cr-history__item")).to_have_count(0); ok("отмена погашения убирает его из истории")
    state = page.evaluate(READ)
    assert state["balance"] == 100000000 - 1000000 and len(state["ops"]) == 1, state
    ok("после отмены остаток аккаунта и долга вернулись")

    # --- правка: сумма заблокирована
    top().get_by_role("button", name="Изменить").click()
    expect(top().locator(".alert--info")).to_contain_text("не меняются"); ok("при правке сумма и учёт денег заблокированы")
    expect(top().get_by_label("Сумма", exact=True)).to_be_disabled()
    top().get_by_label("Кому одолжил").fill("Пётр")
    top().get_by_role("button", name="Сохранить").click()
    expect(page.locator("dialog[open] .modal__title").first).to_contain_text("Пётр"); ok("имя можно изменить, заголовок окна обновился")

    # --- отмена долга целиком
    top().get_by_role("button", name="Отменить долг").click()
    top().get_by_role("button", name="Отменить долг").click()
    expect(page.locator("dialog[open]")).to_have_count(0)
    expect(page.get_by_text("Пока нет ни одного долга")).to_be_visible(); ok("долг без погашений можно отменить целиком")
    state = page.evaluate(READ)
    assert state["balance"] == 100000000 and len(state["ops"]) == 0 and len(state["debts"]) == 0, state
    ok("операция выдачи удалена, деньги вернулись на аккаунт")

    # --- взял в долг, без учёта денег, просрочен
    page.get_by_role("button", name="Новый долг").first.click()
    d = top()
    d.get_by_text("Я взял в долг", exact=True).click()
    d.get_by_label("У кого занял").fill("Мама")
    d.get_by_label("Сумма", exact=True).fill("5 000")
    d.get_by_label("Дата", exact=True).fill(page.evaluate(DATE, -10))
    d.get_by_label("Вернуть до").fill(page.evaluate(DATE, -3))
    d.get_by_label("Учитывать деньги на аккаунте").uncheck()
    expect(d.locator('[data-group="account"]')).to_be_hidden(); ok("без учёта денег поле аккаунта скрыто")
    d.get_by_role("button", name="Добавить долг").click()
    expect(page.locator(".cr-card", has_text="Мама")).to_contain_text("Просрочка"); ok("просроченный долг помечен")
    expect(page.locator(".cr-summary")).to_contain_text("Я должен")
    expect(page.locator(".cr-summary")).to_contain_text("Просрочено"); ok("в итогах видна просрочка")
    state = page.evaluate(READ)
    assert state["balance"] == 100000000 and len(state["ops"]) == 0, state
    ok("долг без учёта денег не создаёт операций и не трогает аккаунт")

    # --- полное погашение, закрытие, архив
    page.get_by_role("button", name="Я вернул").first.click()
    top().get_by_role("button", name="Всё").click()
    expect(top().locator('[data-slot="hints"]')).to_contain_text("полностью закрыт")
    top().get_by_role("button", name="Я вернул").click()
    expect(page.get_by_role("tab", name=re.compile("Закрытые и архив"))).to_contain_text("1"); ok("полное погашение закрывает долг")
    page.get_by_role("tab", name=re.compile("Закрытые и архив")).click()
    expect(page.locator(".cr-card")).to_contain_text("Закрыт")
    page.screenshot(path=str(SHOTS / "debts-closed.png"), full_page=True)

    # --- вид «Кредиты» на месте
    page.get_by_role("tab", name="Кредиты", exact=True).click()
    expect(page.get_by_text("Пока нет ни одного кредита")).to_be_visible(); ok("переключатель возвращает к кредитам")

    # --- тёмная тема и телефон
    page.get_by_role("tab", name="Долги между людьми").click()
    page.evaluate("document.documentElement.dataset.theme = 'dark'")
    page.screenshot(path=str(SHOTS / "debts-dark.png"), full_page=True)
    page.evaluate("document.documentElement.dataset.theme = 'light'"); ok("тёмная тема отрисована")
    page.set_viewport_size({"width": 360, "height": 780})
    page.wait_for_timeout(200)
    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert overflow <= 0, f"горизонтальная прокрутка на 360 px: {overflow}"; ok("на ширине 360 px нет горизонтальной прокрутки")
    page.screenshot(path=str(SHOTS / "debts-mobile.png"), full_page=True)
    page.get_by_role("button", name="Новый долг").first.click()
    over = page.evaluate("(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); return d.scrollWidth - d.clientWidth; })()")
    assert over <= 0, f"форма шире экрана: {over}"; ok("форма долга помещается на экране телефона")

    assert not errors, errors
    ok("в консоли браузера нет ошибок")
    browser.close()

print(f"\nГотово: {passed} проверок прошли.")
