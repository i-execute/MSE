<p align="center">
  <a href="Storage/branding/README.md"><img src="Storage/branding/core-icon-128.png" width="96" height="96" alt="MSE CORE"></a>
</p>

# MSE · Layer 1

**Version 1.0.0**

Система из браузерного интерфейса для Moodle, собственного API-шлюза и панели управления в Telegram. Предназначена для разрешённых учебных и локальных тестовых окружений.

## Установка

### Сервер

Нужен Linux с systemd, доступом `sudo`, Node.js 18+ и Python 3 (для Telegram-бота). Для локальной проверки также понадобятся Bash и Git. Установщик умеет устанавливать отсутствующие системные зависимости.

Из корня распакованного репозитория запустите сначала проверку без изменений системы, затем установку именно этой версии:

```bash
MSE_SRC_DIR="$PWD" bash Server/stack/install.sh --dry-run --no-tunnel --yes
sudo env MSE_SRC_DIR="$PWD" bash Server/stack/install.sh
```

При установке будут запрошены Telegram API ID и API hash ([my.telegram.org](https://my.telegram.org/)), токен бота ([BotFather](https://t.me/BotFather)), числовой Telegram ID владельца и ключ Tailscale ([Auth keys](https://tailscale.com/kb/1085/auth-keys)). Для доступа из Интернета через Funnel настройте аккаунт и необходимые права в Tailscale. Если собственный HTTPS-прокси уже настроен, используйте `--no-tunnel`; если Telegram-бот не нужен, `--no-bot`.

Установщик разворачивает API в `/opt/mse`, хранит настройки в `/etc/mse/mse.env`, а данные в `/var/lib/mse`. Итоговый адрес и порты смотрите в отчёте установки и разделе диагностики. Откройте Control Center:

```bash
sudo mse
```

В терминале стрелки перемещают курсор, Enter открывает пункт, Esc возвращает назад. В полях Space запускает редактирование, Enter принимает значение, повторный Enter сохраняет форму. В режиме `NO_COLOR=1` или `TERM=dumb` доступны обычные текстовые меню.

| Раздел | Назначение |
| --- | --- |
| Full setup | Первичная настройка и проверка конфигурации |
| Bot token | Замена токена бота |
| Owner ID | Замена Telegram ID владельца |
| Connections & limits | Модель, квоты, порт, домен, ключ Tailscale, Telegram API |
| Services & maintenance | Службы, логи, обновление и удаление |
| Diagnostics | Статус API, провайдера и туннеля, задержка |

### Telegram Mini App

1. Отправьте `/start` своему боту с аккаунта владельца, заданного при настройке.
2. Откройте **Dashboard**. Если адрес Mini App не настроен, сначала завершите настройку публичного HTTPS-адреса в Control Center.
3. В **Gateway** задайте Base URL, API Key и модель вашего OpenAI-совместимого провайдера. Проверьте соединение и список моделей, затем примените выбранную модель.
4. В **Access** управляйте разрешёнными устройствами и запросами доступа. В **Activity** и **System** доступны журнал, диагностика и обслуживание.

Ключ провайдера нужен серверу; в расширение его вводить не нужно. Не передавайте содержимое `mse.env`, токены и состояние сервера в Git.

Существующий режим поиска в базе ответов отличается от запроса к собственному Gateway: он использует сторонний сервис SyncShare и передаёт идентификаторы учебной страницы и аккаунта. Локальные тесты перехватывают этот трафик. Перед распространением проверьте разрешение на использование этого сервиса, обработку данных и лицензии встроенных сторонних компонентов.

### Клиенты

| Платформа | Установка |
| --- | --- |
| iPhone / iPad | [Stay и Safari: userscript и ограничения сборки](Extensions/iOS/README.md) |
| Android | [Firefox: пакет и подпись](Extensions/README.md#android-firefox) |
| Windows / macOS / Linux | [Firefox: загрузка расширения](Extensions/README.md#desktop-firefox) |

Manifest V2 не поддерживается современным Chrome; проверка интерфейса на Chromium не равна установке расширения в Chrome. Для Stay в Safari предусмотрен userscript с метаданными; нативная сборка для Safari требует отдельной подписи. Список поддерживаемых форматов и границы работы приведены в [каталоге инструкций](Server/instruction-catalog-ru.md).

После установки клиента откройте разрешённую страницу Moodle, перейдите в настройки MSE и введите **Gateway URL** из настроек сервера (HTTPS-адрес именно MSE, не адрес провайдера модели). Сохраните его, проверьте соединение и, если устройство ещё не зарегистрировано, запросите доступ в профиле. Дождитесь одобрения владельца. Проверка адреса из панели браузера не заменяет авторизацию устройства в Moodle.

### Обновление

Распакуйте новый релиз отдельно и запустите из его корня:

```bash
sudo env MSE_SRC_DIR="$PWD" bash Server/stack/install.sh --update
```

Режим обновления сохраняет конфигурацию и состояние; перед изменениями сделайте резервную копию `/etc/mse` и `/var/lib/mse` на сервере. Синхронизация платформенных исходников и упаковка описаны в [Extensions/README.md](Extensions/README.md).

## Архитектура

- `Extensions/` - платформенные оболочки, общий интерфейс, инструменты сборки.
- `Server/` - API, маршрутизация, доступ, хранилище, Telegram-бот и Mini App.
- `Server/instructions/` - 18 самостоятельных пронумерованных инструкций: 17 стандартных типов Moodle и явный fallback для неподдерживаемых типов.
- `Routers/` - отдельные адаптеры провайдеров. `keys.json` содержит только шаблонные значения; реальные ключи храните вне Git.
- `Storage/` - установщик и ресурсы брендинга.
- `tests/` - локальные тесты регрессий, интерфейса и протокола.

При каждом запросе модель получает отдельное системное сообщение с выбранной инструкцией и пользовательское сообщение с данными вопроса. Полный каталог: [русский](Server/instruction-catalog-ru.md), [English](Server/instruction-catalog.md). Дополнительно: [состояния запросов](Server/agent-stages.md), [Layer 1 UI](Server/layer1-ui-contract.md), [защита данных журнала](Server/request-activity.md), [диагностические отчёты](Server/diagnostic-reports.md).

## Проверка

Тесты API и каталога запускаются с локальными mock-сервисами; реальные оценки, ответы и доступность внешнего провайдера не проверяются таким прогоном.

```bash
npm ci
npm run audit
npm test
npm run test:instructions
```

Полный локальный прогон (Node.js 20+, Python 3.12+, Linux):

```bash
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r Server/bot/requirements.txt pytest pytest-asyncio Pillow playwright
npx playwright install --with-deps chromium webkit
python3 -m playwright install --with-deps chromium webkit
npm run test:all
```

Отдельно доступны `SS_BROWSER=chromium npm run test:ui`, `npm run test:ext` (WebKit), `npm run test:python` и `npm run test:bot`. Конкретный набор дополнительных тестов и матрица браузеров описаны в [CI](.github/workflows/ci.yml). Полноценная проверка физического iPhone/Android, подписанных расширений, настоящего Telegram и сервера выполняется отдельно; локальная эмуляция не заменяет её.
