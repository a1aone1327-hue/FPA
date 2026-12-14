"""
Браузерная проверка раздела «Аналитика» на подставке Firebase (dev-tools/fake-firebase).
Нужны Python-пакет playwright и Chromium. Запуск из корня проекта:
    python3 dev-tools/browser-smoke-analysis.py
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

# Операции: этот месяц, прошлый месяц и тот же месяц год назад. Даты привязаны к первому дню месяцев, чтобы тест не зависел от числа.
SEED_FULL = """
async () => {
  const fake = await import("https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js");
  const dates = await import("/js/utils/dates.js");
  const ts = new fake.Timestamp(1);
  const today = dates.todayString();
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const pad = (n) => String(n).padStart(2, "0");
  const prev = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  const first = `${y}-${pad(m)}-01`, previousFirst = `${prev.y}-${pad(prev.m)}-01`, yearAgoFirst = `${y - 1}-${pad(m)}-01`;
  fake.__seed("users/u1", { name: "Тест", email: "test@example.com", privilege: 0, settings: { currency: "RUB", theme: "light" } });
  fake.__seed("users/u1/accounts/a1", { name: "Основной", icon: "💳", color: "#3550d8", currency: "RUB", initialBalanceMinor: 0, balanceMinor: 8000000, archived: false, createdAt: ts, updatedAt: ts });
  let n = 0;
  const put = (extra) => fake.__seed("users/u1/transactions/t" + (++n), { type: "expense", currency: "RUB", note: "", tags: [], accountId: "a1", createdAt: ts, updatedAt: ts, ...extra });
  const transport = "base-expense-transport", taxi = "base-expense-transport-taxi";
  // этот месяц: расход 50 000 + 30 000 (из них 10 000 в подкатегории) + доход 100 000
  put({ type: "income", amountMinor: 10000000, categoryId: "base-income-salary", date: first });
  put({ amountMinor: 5000000, categoryId: "base-expense-food", date: first, note: "большая покупка" });
  put({ amountMinor: 2000000, categoryId: transport, date: first });
  put({ amountMinor: 1000000, categoryId: taxi, date: first });
  put({ type: "transfer", amountMinor: 999900, fromAccountId: "a1", toAccountId: "a1", date: first });
  // прошлый месяц: расход 40 000, доход 80 000
  put({ type: "income", amountMinor: 8000000, categoryId: "base-income-salary", date: previousFirst });
  put({ amountMinor: 4000000, categoryId: "base-expense-food", date: previousFirst });
  // год назад: расход 10 000
  put({ amountMinor: 1000000, categoryId: "base-expense-food", date: yearAgoFirst });
  // для прогноза: крупный автоплатёж через 10 дней и кредит с первым платежом через 20 дней
  const credit = await import("/js/services/credits.model.js");
  const tax = dates.addDays(today, 10);
  fake.__seed("users/u1/autopays/r1", { name: "Налог", note: "", type: "expense", amountMinor: 10000000, currency: "RUB", accountId: "a1", categoryId: "base-expense-food",
    unit: "month", every: 1, startDate: tax, endDate: null, nextDate: tax, lastRunDate: null, generatedCount: 0, status: "active", archived: false, createdAt: ts, updatedAt: ts });
  const terms = { principalMinor: 12000000, rateBp: 1200, termMonths: 12, paymentType: "annuity", firstPaymentDate: dates.addDays(today, 20) };
  fake.__seed("users/u1/credits/k1", { name: "Кредит на технику", note: "", currency: "RUB", accountId: "a1", categoryId: "base-debt-credit-payment", archived: false, ...terms, ...credit.initialState(terms), createdAt: ts, updatedAt: ts });
  // бюджет текущего месяца: продукты 40 000 (потрачено 50 000), транспорт 50 000 (потрачено 30 000)
  fake.__seed("users/u1/budgets/" + y + "-" + pad(m), { totalLimitMinor: null, reserveMinor: null, plannedIncomeMinor: null, rollover: false, warnPercent: 80,
    limits: [{ categoryId: "base-expense-food", kind: "amount", amountMinor: 4000000 }, { categoryId: transport, kind: "amount", amountMinor: 5000000 }] });
}
"""
SEED_EMPTY = """
async () => {
  const fake = await import("https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js");
  fake.__seed("users/u1", { name: "Тест", email: "test@example.com", privilege: 0, settings: { currency: "RUB", theme: "light" } });
}
"""

def open_app(browser, seed, viewport=None):
    context = browser.new_context(viewport=viewport or {"width": 1280, "height": 1100})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
    page.route("**/*", route_sdk)
    page.add_init_script("window.__fpaReady = new Promise(r => { window.__fpaGo = r; });")
    page.goto(f"{BASE}/#/analytics")
    page.evaluate(seed)
    page.evaluate("window.__fpaGo()")
    return page, errors

kpi = lambda page, label: page.locator(".an-kpi").filter(has=page.locator(".an-kpi__label", has_text=re.compile(rf"^{label}"))).first if label != "Итог" else page.locator(".an-kpi").filter(has=page.locator(".an-kpi__label", has_text=re.compile(r"^Итог")))

with sync_playwright() as p:
    browser = p.chromium.launch()
    page, errors = open_app(browser, SEED_FULL)

    # ---------- обзор: итоги и сравнение ----------
    expect(page.locator(".an-kpis")).to_be_visible()
    expect(kpi(page, "Доходы").locator(".an-kpi__value")).to_contain_text(re.compile(r"100\s000")); ok("доходы месяца: 100 000 ₽")
    expect(kpi(page, "Расходы").locator(".an-kpi__value")).to_contain_text(re.compile(r"80\s000")); ok("расходы месяца: 80 000 ₽ (перевод не считается)")
    expect(kpi(page, "Итог").locator(".an-kpi__value")).to_contain_text(re.compile(r"20\s000")); ok("итог месяца: 20 000 ₽")
    expect(kpi(page, "Итог")).to_contain_text("Норма сбережений: 20 %"); ok("норма сбережений 20 %")
    expect(kpi(page, "Расходы")).to_contain_text("Прошлый период"); ok("расходы сравниваются с прошлым периодом")
    expect(kpi(page, "Расходы").locator(".an-delta--bad").first).to_contain_text("+100 %"); ok("расходы выросли с 40 000 до 80 000: +100 %, красным")
    expect(kpi(page, "Доходы").locator(".an-delta--good").first).to_contain_text("+25 %"); ok("доходы выросли со 80 000 до 100 000: +25 %, зелёным")
    expect(kpi(page, "Расходы")).to_contain_text("Год назад"); ok("есть сравнение с тем же месяцем год назад")
    expect(kpi(page, "Расходы").locator(".an-delta--bad").nth(1)).to_contain_text("+700 %"); ok("год назад расходы были 10 000: +700 %")
    page.screenshot(path=str(SHOTS / "analysis-overview.png"), full_page=True)

    # ---------- совпадение с «Операциями» ----------
    analysis_expense = kpi(page, "Расходы").locator(".an-kpi__value").inner_text()
    page.goto(f"{BASE}/#/transactions")
    tx_expense = page.locator(".tx-metric", has_text="Расходы").first.inner_text()
    assert re.sub(r"\D", "", analysis_expense) == re.sub(r"\D", "", tx_expense.split("\n")[-1]), (analysis_expense, tx_expense)
    ok("расходы в «Аналитике» совпадают с «Операциями»")
    page.goto(f"{BASE}/#/analytics")

    # ---------- структура ----------
    expect(page.locator(".an-donut")).to_be_visible(); ok("кольцевая диаграмма показана")
    assert page.locator(".an-donut__segment").count() == 2, page.locator(".an-donut__segment").count()
    ok("в диаграмме два сектора: продукты и транспорт (такси внутри транспорта)")
    rows = page.locator(".an-structure .an-list--table > li")
    assert rows.count() == 2, rows.count()
    expect(rows.first).to_contain_text("Продукты"); expect(rows.first).to_contain_text("63 %"); ok("структура: продукты 63 % (50 000 из 80 000 = 62,5 %)")
    expect(rows.nth(1)).to_contain_text("Транспорт"); expect(rows.nth(1)).to_contain_text(re.compile(r"30\s000")); ok("транспорт включает подкатегорию: 30 000 ₽")
    page.locator(".an-group summary").click()
    expect(page.locator(".an-row--child").first).to_contain_text("Без подкатегории"); expect(page.locator(".an-row--child").nth(1)).to_contain_text("Такси"); ok("раскрытие транспорта: прямые траты (67 %) и такси, по убыванию суммы")
    expect(rows.first.locator(".an-delta")).to_contain_text("+25 %"); ok("продукты к прошлому периоду: +25 % (с 40 000 до 50 000)")
    page.get_by_role("tab", name="Доходы", exact=True).click()
    expect(page.locator(".an-structure .an-list--table > li")).to_have_count(1)
    expect(page.locator(".an-structure")).to_contain_text("Зарплата"); ok("переключатель показывает структуру доходов")
    page.get_by_role("tab", name="Расходы", exact=True).click()

    # ---------- отклонения от плана ----------
    table = page.locator(".an-table")
    expect(table).to_be_visible()
    over = table.locator("tbody tr", has_text="Продукты")
    expect(over).to_contain_text(re.compile(r"40\s000")); expect(over).to_contain_text(re.compile(r"50\s000")); expect(over).to_contain_text("+25 %"); expect(over).to_contain_text("Превышен"); ok("отклонение: продукты потрачено 50 000 при плане 40 000, +25 %, «Превышен»")
    ok_row = table.locator("tbody tr", has_text="Транспорт")
    expect(ok_row).to_contain_text("В норме"); expect(ok_row.locator(".an-diff--ok")).to_be_visible(); ok("транспорт в рамках плана: «В норме»")
    assert table.locator("tbody tr").first.inner_text().startswith("🛒") or "Продукты" in table.locator("tbody tr").first.inner_text(); ok("сначала самое большое превышение")
    page.screenshot(path=str(SHOTS / "analysis-deviations.png"), full_page=True)

    # ---------- листание периода ----------
    month_label = page.locator(".period-nav__title").inner_text()
    expect(page.get_by_role("button", name="Следующий период")).to_be_disabled(); ok("в будущее листать нельзя")
    page.get_by_role("button", name="Предыдущий период").click()
    assert page.locator(".period-nav__title").inner_text() != month_label
    expect(kpi(page, "Расходы").locator(".an-kpi__value")).to_contain_text(re.compile(r"40\s000")); ok("прошлый месяц: расходы 40 000 ₽")
    expect(page.locator(".an-table")).to_have_count(0)
    expect(page.get_by_text("Бюджет на этот месяц не задан")).to_be_visible(); ok("в месяце без бюджета отклонения объясняют, почему пусто")
    page.get_by_role("button", name="Следующий период").click()
    expect(page.locator(".period-nav__title")).to_have_text(month_label); ok("листание вперёд возвращает текущий месяц")

    # ---------- другие периоды ----------
    page.get_by_role("tab", name="Год", exact=True).click()
    expect(page.locator(".period-nav__title")).to_contain_text("год"); ok("период «Год»")
    expect(page.get_by_text("Выберите период «Месяц»")).to_be_visible(); ok("для года отклонения предлагают выбрать месяц")
    page.get_by_role("tab", name="Всё время", exact=True).click()
    expect(page.locator(".period-nav")).to_have_count(0)
    expect(page.locator(".an-label")).to_have_text("Всё время"); ok("«Всё время» без листания")
    expect(kpi(page, "Расходы").locator(".an-kpi__value")).to_contain_text(re.compile(r"130\s000")); ok("за всё время расходы 130 000 ₽ (80 + 40 + 10)")
    expect(kpi(page, "Расходы")).not_to_contain_text("Прошлый период"); ok("«Всё время» не сравнивается")
    page.get_by_role("tab", name="Свой период", exact=True).click()
    expect(page.locator(".an-custom")).to_be_visible(); ok("«Свой период» показывает поля дат")
    prev_first = page.evaluate("""() => { const t = new Date(); const d = new Date(t.getFullYear(), t.getMonth() - 1, 1); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`; }""")
    page.locator('.an-custom input[name="from"]').fill(prev_first)
    page.locator('.an-custom input[name="to"]').fill(prev_first)
    expect(kpi(page, "Расходы").locator(".an-kpi__value")).to_contain_text(re.compile(r"40\s000")); ok("свой период — один день прошлого месяца: расходы 40 000 ₽")
    page.locator('.an-custom input[name="from"]').fill(page.evaluate("new Date().toISOString().slice(0, 10)"))
    page.wait_for_timeout(200)
    expect(kpi(page, "Расходы").locator(".an-kpi__value")).to_contain_text(re.compile(r"40\s000")); ok("неверный диапазон («с» позже «по») не применяется, показ не ломается")
    expect(page.locator(".an-custom__error")).to_contain_text("не может быть позже"); ok("неверный диапазон объясняется текстом")
    expect(page.locator('.an-custom input[name="from"]')).to_have_value(prev_first); ok("поле возвращает последнее верное значение")
    page.get_by_role("tab", name="День", exact=True).click()
    page.get_by_role("tab", name="Неделя", exact=True).click()
    expect(page.locator(".period-nav__title")).to_contain_text("–"); ok("неделя показана диапазоном дат")
    page.get_by_role("tab", name="Месяц", exact=True).click()

    # ---------- графики ----------
    page.get_by_role("tab", name="Графики").click()
    expect(page.locator(".dash-chart__svg")).to_be_visible()
    bars = page.locator(".dash-chart rect.dash-bar").count()
    assert bars >= 56 and bars % 2 == 0, bars; ok("динамика по дням месяца: столбцы доходов и расходов")
    expect(page.locator(".dash-chart")).to_contain_text("Динамика по дням"); ok("заголовок динамики следует за крупностью")
    assert page.locator(".an-wd").count() == 7; ok("расходы по дням недели: семь строк")
    top = page.locator(".an-top").first
    expect(top).to_contain_text("Продукты"); expect(top).to_contain_text(re.compile(r"50\s000")); expect(top).to_contain_text("большая покупка"); ok("самый крупный расход — покупка 50 000 ₽ с заметкой")
    page.screenshot(path=str(SHOTS / "analysis-charts.png"), full_page=True)
    page.get_by_role("tab", name="Год", exact=True).click()
    expect(page.locator(".dash-chart")).to_contain_text("Динамика по месяцам"); ok("для года динамика переключается на месяцы")

    # ---------- прогноз ----------
    page.get_by_role("tab", name="Прогноз").click()
    expect(page.locator(".fc-chart")).to_be_visible(); ok("вкладка «Прогноз»: график остатка показан")
    expect(page.locator(".an-kinds[aria-label='Вид периода']")).to_have_count(0); ok("на вкладке прогноза выбор периода скрыт")
    expect(page.locator(".alert--error")).to_contain_text("Деньги могут закончиться"); ok("прогноз предупреждает о кассовом разрыве")
    expect(page.locator(".alert--error")).to_contain_text("не хватит"); ok("в предупреждении указано, сколько не хватает")
    expect(page.locator(".an-kpi", has_text="Остаток сегодня")).to_contain_text(re.compile(r"80\s000")); ok("остаток сегодня — сумма по аккаунтам (80 000 ₽)")
    expect(page.locator(".an-kpi", has_text="Кассовый разрыв").locator(".is-expense")).to_be_visible()
    assert page.locator(".fc-gap").count() == 1; ok("на графике отмечен кассовый разрыв")
    assert page.locator(".fc-line--base").count() == 1 and page.locator(".fc-line--scenario").count() == 0
    assert page.locator(".an-table tbody tr").count() == 13, page.locator(".an-table tbody tr").count(); ok("12 месяцев: строка остатка текущего месяца и 12 следующих")
    expect(page.locator(".an-table tbody tr").first).to_contain_text("до конца месяца")
    notes = page.locator(".an-notes").inner_text()
    count = int(re.search(r"Точные платежи: (\d+)", notes).group(1))
    assert count >= 12, notes; ok(f"в допущениях {count} точных платежей: налог и кредит")
    expect(page.locator(".an-notes")).to_contain_text("1 полный месяц"); ok("допущения честно говорят, что истории всего один месяц")
    page.screenshot(path=str(SHOTS / "analysis-forecast.png"), full_page=True)

    page.get_by_role("tab", name="3 мес.").click()
    assert page.locator(".an-table tbody tr").count() == 4; ok("горизонт 3 месяца: четыре строки")
    page.get_by_role("tab", name="12 мес.").click()

    page.locator('.an-forecast-form input[name="threshold"]').fill("10 000")
    page.keyboard.press("Tab")   # поле применяется при уходе из него (change)
    expect(page.locator(".alert--error")).to_contain_text(re.compile(r"ниже 10\s000")); ok("порог 10 000 ₽ попадает в предупреждение")
    page.locator('.an-forecast-form input[name="threshold"]').fill("abc")
    page.keyboard.press("Tab")   # поле применяется при уходе из него (change)
    expect(page.locator(".an-forecast-form__error")).to_be_visible(); ok("неверный порог объясняется текстом, прогноз остаётся")
    expect(page.locator(".fc-chart")).to_be_visible()
    page.locator('.an-forecast-form input[name="threshold"]').fill("")
    page.keyboard.press("Tab")   # поле применяется при уходе из него (change)

    # сценарий
    page.locator('.an-forecast-form select[name="scenarioCategory"]').select_option(index=1)
    page.locator('.an-forecast-form input[name="scenarioPercent"]').fill("50")
    page.keyboard.press("Tab")   # поле применяется при уходе из него (change)
    expect(page.locator(".an-scenario")).to_contain_text("денег будет больше на"); ok("сценарий показывает, сколько денег будет больше")
    expect(page.locator(".an-scenario")).to_contain_text("50 %")
    assert page.locator(".fc-line--scenario").count() == 1; ok("на графике появилась линия сценария")
    expect(page.locator(".an-table thead")).to_contain_text("Со сценарием"); ok("в таблице появился столбец «Со сценарием»")
    page.locator('.an-forecast-form input[name="scenarioPercent"]').fill("0")
    page.keyboard.press("Tab")   # поле применяется при уходе из него (change)
    expect(page.locator(".an-forecast-form__error")).to_contain_text("от 1 до 100"); ok("неверный процент объясняется, сценарий отключается")
    assert page.locator(".fc-line--scenario").count() == 0
    page.locator('.an-forecast-form select[name="scenarioCategory"]').select_option(index=0)

    page.get_by_role("tab", name="Обзор").click()
    expect(page.locator(".period-nav")).to_be_visible(); ok("возврат на «Обзор» снова показывает выбор периода")
    expect(kpi(page, "Расходы").locator(".an-kpi__value")).to_contain_text(re.compile(r"120\s000")); ok("выбранный период (год) сохранился: расходы 80 000 + 40 000")
    page.get_by_role("tab", name="Прогноз").click()
    page.get_by_role("tab", name="Обзор").click()

    # ---------- тема и телефон ----------
    page.get_by_role("tab", name="Обзор").click()
    page.get_by_role("tab", name="Месяц", exact=True).click()
    page.evaluate("document.documentElement.dataset.theme = 'dark'")
    page.screenshot(path=str(SHOTS / "analysis-dark.png"), full_page=True)
    page.evaluate("document.documentElement.dataset.theme = 'light'"); ok("тёмная тема отрисована")
    page.set_viewport_size({"width": 360, "height": 780})
    page.wait_for_timeout(250)
    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    if overflow > 0:
        print("ШИРОКИЕ:", page.evaluate("""[...document.querySelectorAll('.view *')].filter(e => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).slice(0, 8).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))"""))
    assert overflow <= 0, f"горизонтальная прокрутка на 360 px: {overflow}"; ok("обзор на ширине 360 px без горизонтальной прокрутки")
    page.screenshot(path=str(SHOTS / "analysis-mobile.png"), full_page=True)
    page.get_by_role("tab", name="Графики").click()
    page.wait_for_timeout(150)
    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert overflow <= 0, f"горизонтальная прокрутка на вкладке «Графики»: {overflow}"; ok("графики на ширине 360 px без горизонтальной прокрутки")
    page.get_by_role("tab", name="Прогноз").click()
    page.wait_for_timeout(200)
    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert overflow <= 0, f"горизонтальная прокрутка на вкладке «Прогноз»: {overflow}"; ok("прогноз на ширине 360 px без горизонтальной прокрутки")
    page.screenshot(path=str(SHOTS / "analysis-forecast-mobile.png"), full_page=True)
    assert not errors, errors
    ok("в консоли браузера нет ошибок (полные данные)")
    page.context.close()

    # ---------- пустой пользователь ----------
    page, errors = open_app(browser, SEED_EMPTY)
    expect(kpi(page, "Расходы").locator(".an-kpi__value")).to_contain_text(re.compile(r"^0\s₽")); ok("пустой пользователь: нули")
    expect(page.locator(".an-structure, .an-empty").first).to_be_visible()
    expect(page.get_by_text("Расходов за этот период нет.")).to_be_visible(); ok("пустая структура объясняет, почему пусто")
    page.get_by_role("tab", name="Графики").click()
    expect(page.get_by_text("За этот период операций нет.")).to_be_visible(); ok("пустая динамика объясняет, почему пусто")
    page.get_by_role("tab", name="Прогноз").click()
    expect(page.locator(".alert--success")).to_contain_text("не опускается ниже"); ok("пустой пользователь: прогноз без разрыва")
    expect(page.locator(".an-notes")).to_contain_text("истории нет"); ok("прогноз честно пишет, что истории нет")
    expect(page.locator(".fc-chart")).to_be_visible()
    assert not errors, errors
    ok("в консоли браузера нет ошибок (пустой пользователь)")
    browser.close()

print(f"\nГотово: {passed} проверок прошли.")
