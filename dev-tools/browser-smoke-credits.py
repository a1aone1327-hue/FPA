"""
Браузерная проверка раздела «Кредиты и долги» (кредиты) на подставке Firebase (dev-tools/fake-firebase).
Нужны Python-пакет playwright и Chromium. Запуск из корня проекта:
    python3 dev-tools/browser-smoke-credits.py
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
  const { createDefaultBaseCategories } = await import("/js/services/categories.model.js");
  const debt = createDefaultBaseCategories().find(c => c.type === "debt" && !c.parentId);
  fake.__seed("users/u1", { name: "Тест", email: "test@example.com", privilege: 0, settings: { currency: "RUB", theme: "light" } });
  fake.__seed("users/u1/accounts/a1", { name: "Основной", icon: "💳", color: "#3550d8", currency: "RUB", initialBalanceMinor: 100000000, balanceMinor: 100000000, archived: false, createdAt: new fake.Timestamp(1), updatedAt: new fake.Timestamp(1) });
  return { debt: debt.id };
}
"""
READ = """
async () => {
  const f = await import("https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js");
  const credit = f.__list("users/u1/credits")[0];
  return { balance: f.__read("users/u1/accounts/a1").balanceMinor, ops: f.__list("users/u1/transactions").length,
           payments: credit ? f.__list(`users/u1/credits/${credit.id}/payments`).length : 0, credit };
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

    page.goto(f"{BASE}/#/debts")
    ids = page.evaluate(SEED)
    page.evaluate("window.__fpaGo()")
    top = lambda: page.locator("dialog[open]").last

    expect(page.get_by_text("Пока нет ни одного кредита")).to_be_visible(); ok("пустой раздел предлагает добавить кредит")

    # --- создание
    page.get_by_role("button", name="Новый кредит").first.click()
    d = top()
    d.get_by_label("Название").fill("Автокредит <i>1</i>")
    d.get_by_label("Сумма кредита").fill("1 000 000")
    d.get_by_label("Ставка, % годовых").fill("12")
    d.get_by_label("Срок, месяцев").fill("12")
    expect(d.locator('[data-slot="hints"]')).to_contain_text(re.compile(r"88\s848,79")); ok("форма считает платёж: 88 848,79 ₽")
    expect(d.locator('[data-slot="hints"]')).to_contain_text("Проценты за оставшийся срок"); ok("форма показывает переплату")
    d.get_by_label("Дата первого платежа").fill(page.evaluate("""async () => { const t = await import('/js/utils/dates.js'); return t.addDays(t.todayString(), 3); }"""))
    page.screenshot(path=str(SHOTS / "credit-form.png"))
    d.get_by_role("button", name="Добавить кредит").click()
    expect(page.locator("dialog[open]")).to_have_count(0)

    card = page.locator(".cr-card").first
    expect(card).to_contain_text("Автокредит <i>1</i>"); ok("название выводится как текст, разметка не исполняется")
    assert page.locator(".cr-card i").count() == 0
    expect(card).to_contain_text("Осталось платежей: 12")
    expect(page.locator(".cr-summary")).to_contain_text("Остаток долга"); ok("итоги по кредитам показаны")
    expect(page.get_by_role("button", name=re.compile(r"Внести платёж\s+88\s848,79"))).to_be_visible(); ok("кнопка платежа показывает сумму")
    page.screenshot(path=str(SHOTS / "credits-list.png"), full_page=True)

    # --- платёж
    page.get_by_role("button", name=re.compile("Внести платёж")).click()
    d = top()
    expect(d).to_contain_text("Платёж № 1")
    d.get_by_role("button", name="Внести платёж").click()
    expect(page.locator(".cr-card").first).to_contain_text("Осталось платежей: 11"); ok("платёж внесён: осталось 11 платежей")
    state = page.evaluate(READ)
    assert state["ops"] == 1 and state["payments"] == 1 and state["balance"] == 100000000 - 8884879, state
    ok("создана операция, остаток аккаунта уменьшился на платёж")

    # --- «Подробнее»
    page.get_by_role("button", name="Подробнее").first.click()
    d = top()
    expect(d.locator(".cr-table tbody tr")).to_have_count(11); ok("график показывает оставшиеся 11 платежей")
    expect(d.locator(".cr-history__item")).to_have_count(1); ok("в истории один платёж")
    d.get_by_label("Дополнительно к каждому платежу").fill("10 000")
    expect(d.locator('[data-slot="scenario"]')).to_contain_text("сэкономите"); ok("сценарий «платить больше» показывает экономию")
    page.screenshot(path=str(SHOTS / "credit-detail.png"))

    # --- досрочное погашение
    d.get_by_role("button", name="Досрочное погашение").click()
    e = top()
    e.get_by_label("Сумма досрочного платежа").fill("200 000")
    expect(e.locator('[data-slot="hints"]')).to_contain_text("Новый платёж"); ok("досрочное погашение показывает новый платёж и экономию")
    e.get_by_label("Сумма досрочного платежа").fill("99 999 999")
    e.get_by_role("button", name="Погасить досрочно").click()
    expect(e.locator('[data-error="amount"]')).to_contain_text("больше остатка"); ok("сумма сверх остатка не проходит проверку")
    e.get_by_label("Сумма досрочного платежа").fill("200 000")
    e.get_by_role("button", name="Погасить досрочно").click()
    expect(page.locator(".cr-history__item")).to_have_count(2); ok("досрочное погашение попало в историю")
    state = page.evaluate(READ)
    assert state["ops"] == 2 and state["credit"]["earlyPaidMinor"] == 20000000, state
    ok("созданы операция и запись, остаток долга пересчитан")

    # --- в «Операциях» платёж по кредиту не правится
    page.goto(f"{BASE}/#/transactions")
    row = page.locator(".tx-row", has=page.locator('.tx-row__auto[aria-label="Платёж по кредиту"]')).first
    expect(row).to_be_visible(); ok("в «Операциях» платёж помечен значком кредита")
    row.click()
    expect(top()).to_contain_text("Это платёж по кредиту «Автокредит <i>1</i>»"); ok("платёж по кредиту в «Операциях» открывается только для просмотра")
    top().locator("button.btn", has_text="Закрыть").click()

    # --- «Бюджет»: платёж по кредиту виден среди расходов без лимита, но лимит на него не предлагается
    page.goto(f"{BASE}/#/budget")
    page.get_by_role("button", name="Задать лимит").first.click()
    b = top()
    b.get_by_label("Категория").select_option(index=1)      # любая расходная категория: бюджет должен появиться
    b.locator("#bud-amount").fill("10000")
    b.get_by_role("button", name="Добавить").click()
    free = page.locator(".bud-free").filter(has_text="Кредит")
    expect(free.first).to_be_visible(); ok("в «Бюджете» платёж по кредиту виден среди расходов без лимита")
    assert free.first.get_by_role("button", name="Задать лимит").count() == 0
    ok("на категорию кредитов лимит не предлагается")

    # --- отмена последнего платежа
    page.goto(f"{BASE}/#/debts")
    page.get_by_role("button", name="Подробнее").first.click()
    top().get_by_role("button", name="Отменить последний платёж").click()
    top().get_by_role("button", name="Отменить платёж").click()
    expect(page.locator(".cr-history__item")).to_have_count(1); ok("отмена последнего платежа убирает его из истории")
    state = page.evaluate(READ)
    assert state["ops"] == 1 and state["credit"]["earlyPaidMinor"] == 0 and state["balance"] == 100000000 - 8884879, state
    ok("после отмены остаток аккаунта и кредит вернулись")

    # --- правка: условия закрыты после платежа
    top().get_by_role("button", name="Изменить").click()
    expect(top().locator(".alert--info")).to_contain_text("условия кредита не меняются"); ok("после платежа условия кредита заблокированы")
    expect(top().get_by_label("Срок, месяцев")).to_be_disabled()
    top().get_by_label("Название").fill("Автокредит новый")
    top().get_by_role("button", name="Сохранить").click()
    expect(page.locator("dialog[open] h2, dialog[open] .modal__title").first).to_contain_text("Автокредит новый"); ok("название можно изменить")

    # --- архив
    page.locator("dialog[open]").last.get_by_role("button", name="В архив").click()
    top().get_by_role("button", name="В архив").click()
    page.keyboard.press("Escape")
    expect(page.get_by_role("tab", name=re.compile("Закрытые и архив"))).to_contain_text("1"); ok("кредит ушёл в архив")
    page.get_by_role("tab", name=re.compile("Закрытые и архив")).click()
    expect(page.locator(".cr-card")).to_contain_text("В архиве")
    page.screenshot(path=str(SHOTS / "credits-dark.png"), full_page=True)

    # --- второй кредит: просрочка, дифференцированный, «уже внесено»
    page.get_by_role("tab", name=re.compile("Действуют")).click()
    page.get_by_role("button", name="Новый кредит").first.click()
    d = top()
    d.get_by_label("Название").fill("Ипотека")
    d.get_by_label("Сумма кредита").fill("3000000")
    d.get_by_label("Ставка, % годовых").fill("9,5")
    d.get_by_label("Срок, месяцев").fill("120")
    d.get_by_label("Тип платежа").select_option("differentiated")
    d.get_by_label("Дата первого платежа").fill(page.evaluate("""async () => { const t = await import('/js/utils/dates.js'); return t.addDays(t.todayString(), -100); }"""))
    d.get_by_label("Уже внесено платежей").fill("2")
    expect(d.locator('[data-slot="hints"]')).to_contain_text("Остаток долга сейчас"); ok("«уже внесено платежей» пересчитывает остаток в подсказке")
    d.get_by_role("button", name="Добавить кредит").click()
    expect(page.locator(".cr-card", has_text="Ипотека")).to_contain_text("Просрочка"); ok("просроченный платёж помечен значком")
    expect(page.locator(".cr-card", has_text="Ипотека")).to_contain_text("Осталось платежей: 118")

    # --- ошибки формы
    page.get_by_role("button", name="Новый кредит").first.click()
    top().get_by_role("button", name="Добавить кредит").click()
    expect(top().locator('[data-error="principal"]')).to_be_visible(); ok("пустая форма показывает ошибки")
    top().get_by_role("button", name="Отмена").click()

    # --- тема и телефон
    page.evaluate("document.documentElement.dataset.theme = 'dark'")
    page.screenshot(path=str(SHOTS / "credits-dark.png"), full_page=True)
    page.evaluate("document.documentElement.dataset.theme = 'light'"); ok("тёмная тема отрисована")
    page.set_viewport_size({"width": 360, "height": 780})
    page.wait_for_timeout(200)
    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    if overflow > 0:
        print("ШИРОКИЕ:", page.evaluate("""[...document.querySelectorAll('.view *')].filter(e => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).slice(0, 8).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))"""))
    assert overflow <= 0, f"горизонтальная прокрутка на 360 px: {overflow}"; ok("на ширине 360 px список без горизонтальной прокрутки")
    page.screenshot(path=str(SHOTS / "credits-mobile.png"), full_page=True)
    page.get_by_role("button", name="Подробнее").first.click()
    over = page.evaluate("(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); return d.scrollWidth - d.clientWidth; })()")
    assert over <= 0, f"окно шире экрана: {over}"
    page.screenshot(path=str(SHOTS / "credit-detail-mobile.png")); ok("окно «Подробнее» помещается на экране телефона")

    assert not errors, errors
    ok("в консоли браузера нет ошибок")
    browser.close()

print(f"\nГотово: {passed} проверок прошли.")
