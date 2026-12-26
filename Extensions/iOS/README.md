# MSE на iPhone и iPad

## Stay for Safari

[Stay for Safari в App Store](https://apps.apple.com/us/app/stay-for-safari/id1591620171) поддерживает локальные JavaScript userscript. Для установки через него необходим готовый файл `.user.js` с корректным блоком метаданных `UserScript` (`@name`, `@version`, `@match`, `@grant`).

Файл для импорта в этой версии: [`Extensions/iOS/mse.user.js`](mse.user.js). В нём присутствует заголовок с версией и метаданными. Полная пересборка из отдельного авторизованного vendor-дерева описана в [Extensions/README.md](../README.md#разработка).

Порядок установки:

1. Установите Stay из App Store, откройте его один раз.
2. В системных настройках iOS откройте Apps > Safari > Extensions (в старых версиях Settings > Safari > Extensions), включите Stay для нужного профиля Safari и разрешите доступ к своему учебному сайту.
3. Сохраните `mse.user.js` из репозитория в приложении «Файлы». В Stay откройте Library, добавьте userscript из локального файла (или через его прямую ссылку) и включите его.
4. Проверьте, что скрипт активен в Library и в разрешениях сайта Safari.
5. На разрешённой странице учебного окружения откройте настройки MSE и укажите Gateway URL. Проверьте профиль и статус доступа.

Это документированный способ установки userscript в Stay. Работу этой версии на физическом iPhone отдельно не проверяли. Источники: [официальная документация Stay](https://github.com/shenruisi/Stay/blob/main/README-EN.md#usage), [Apple: установка и включение расширений Safari](https://support.apple.com/guide/iphone/get-extensions-iphab0432bf6/ios).

## Manifest payload

Для получения WebExtension-ресурсов запустите из корня:

```bash
bash Extensions/iOS/package.sh
```

Результат `Extensions/iOS/mse-ios-manifest.zip` содержит `manifest.json`, платформенный `mse.user.js` и иконки. Этот ZIP не является IPA, XPI или подписанным приложением Safari и не устанавливается прямо из приложения «Файлы». Нативному распространению в Safari требуется отдельная app-оболочка, сборка и подпись.
