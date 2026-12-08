# MSE 2.14.1: CRITICAL HOTFIX (SAFARI / STAY GM TRANSPORT)

Версия **2.14.1** является критическим хотфиксом, устраняющим сетевые сбои доступа к шлюзу из Safari / Stay на iOS и macOS, ликвидирующим ложные обвинения сети/VPN и предотвращающим лавины повторных запросов.

---

## 1. Корневая причина сбоя на Safari / Stay
Пользователь вручную мог открыть URL шлюза в Safari, однако расширение в Stay сообщало `gateway unreachable from this network` или висело в бесконечных абортах очереди.
- **Причина**: метод `tracedFetch` вызывал `window.fetch`, выполнявшийся в контексте страницы Moodle. Браузер применял Content Security Policy (CSP `connect-src`) страницы и кросс-доменные ограничения WebKit ITP к запросам на сторонние домены (`*.ts.net`, Cloudflare, внешние хосты), мгновенно блокируя запросы с ошибкой `TypeError: Load failed`.
- **Решение**: переход на привилегированный транспорт `GM_xmlhttpRequest` (поддерживаемый Stay, Tampermonkey и Violentmonkey из коробки), который выполняется вне контекста и CSP веб-страницы.

---

## 2. Ключевые изменения 2.14.1

### 2.1 Привилегированный транспорт GM_xmlhttpRequest для всех вызовов шлюза
- Реализована универсальная обёртка `gmFetch(url, opts)` и детектор раннеров `getGmXhr()`:
  - Автоматически находит `GM_xmlhttpRequest`, `window.GM_xmlhttpRequest`, `globalThis.GM_xmlhttpRequest`, `GM.xmlHttpRequest` и `__mseGm.xhr`.
  - Предоставляет стандартный интерфейс `Response` (`.ok`, `.status`, `.statusText`, `.headers.get()`, `.text()`, `.json()`, `.clone()`).
  - Все операции шлюза (`probe`, `check`, `register`, `agent`, `quota`, `dump`, `chat`) теперь автоматически идут через GM-транспорт.
- `window.fetch` сохранён строго в роли резервного шлюза (FALLBACK): если GM-транспорт недоступен в окружении, запрос направляется через `window.fetch` (порядок: `GM -> window.fetch`).

### 2.2 Новая политика таймаутов и отмены (AbortController)
- Стандартный таймаут увеличен с 8с до **30с** для надежного прохождения TLS-хендшейка в мобильных сетях и через туннели.
- Для агента (`/mse/v1/agent`) и чата (`/v1/chat/completions`) установлен таймаут **120с**.
- Поддержка `AbortController`: при вызове `signal.abort()` вызывается метод `.abort()` у активного запроса `GM_xmlhttpRequest`.

### 2.3 Ликвидация лавин повторных запросов (Anti-Avalanche)
- Очередь запросов `gatewayFetch` ограничена **максимум одним ретраем** (ровно 2 попытки: начальная + 1 повторная через 500 мс).
- Исключены каскадные ретраи и спам-клики по кнопкам проверки (кнопка `check` игнорирует нажатия во время активной проверки `gw.busy === 'check'`).

### 2.4 Маркировка транспорта в диагностике
- В строках диагностики (`diag`) и журнале сети (`viewNet`) добавлен явный тег транспорта:
  - `transport: gm` — запрос выполнен через привилегированный контекст Stay/GM;
  - `transport: fetch` — запрос выполнен через page-level `window.fetch`.
- При копировании журнала (`Copy`) строка содержит поле `| transport: gm | attempt #1 | ...`.

### 2.5 Вырезание ложных обвинений VPN и локализация UI
- Полностью удалены вводящие в заблуждение сообщения об ошибках («problem with network or VPN: disable VPN or use Cloudflare tunnel» и аналогичные).
- Все системные сообщения переведены на лаконичный английский язык (`gateway unreachable`, `the address did not answer`, `key accepted`, `key not accepted`).
- Устранена путаница между ошибками браузерного CSP и реальными проблемами сети.

### 2.6 Исправление Watchdog туннеля (IPv6 host issue)
- Вызовы `curl` в `mse-tunnel.sh` дополнены флагом `-4` (`curl -4 -k -fsS ...`), исключая ложные сбои на хостах с некорректной маршрутизацией IPv6.

---

## 3. Сводка верификации и тестов
- **Unit & Integration Suite (`tests/mse_2141.py`)**:
  - Test 1: CSP блокирует `fetch`, но `GM_xmlhttpRequest` успешно проходит и доставляет все методы шлюза — PASSED.
  - Test 2: Fallback на `window.fetch` при отсутствии GM-раннера — PASSED.
  - Test 3: Отсутствие лавинных циклов (строго <= 2 попыток) — PASSED.
  - Test 4: Корректная интеграция `AbortController` и вызов `.abort()` у GM — PASSED.
  - Test 5: Полное отсутствие упоминаний VPN и русских слов в коде расширения — PASSED.
- **MSE 2.14.0 Baseline Suite (`tests/mse_214.py`)**: 5/5 PASSED.
- **Onefile Integrity Suite (`tests/onefile.test.js`)**: 6/6 PASSED.
- **Gateway & Router Suite (`npm test`)**: 23/23 PASSED.
- **Strict Audit (`scripts/audit.py --strict`)**: 0 hits x3 подряд across 158 files.
