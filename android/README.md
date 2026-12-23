# Эпос для Android

`release/Epos-1.8.2.apk` — подписанная сборка для Android 8.0 и новее. Внутри есть `arm64-v8a`, `armeabi-v7a` и `x86_64`. Для чтения документов нужен актуальный Android System WebView. Помимо INTERNET и ACCESS_NETWORK_STATE в манифесте указано REQUEST_INSTALL_PACKAGES. Оно нужно для вызова системного установщика при обновлении Эпоса.

Для обновления установите 1.8.2 (versionCode 13) поверх предыдущей официальной версии. Подпись и имя пакета `ru.epos.reader` сохранены. Сервер использует прежнюю базу и порт в каталоге данных приложения. Удалять установленное приложение не нужно.

## Обновления из GitHub

Начиная с 1.8.0, Эпос проверяет [последний стабильный релиз](https://github.com/skry2576/epos-reader/releases/latest) при запуске и возврате в приложение. Успешная проверка сохраняется на шесть часов. При ошибке следующая автоматическая попытка возможна через пять минут. Значок круговой стрелки на главной открывает меню «Обновления». Ручная проверка доступна без ожидания.

Начиная с 1.8.1, пункт «Что нового» на главной открывает описание версии в самом Эпосе. Для просмотра не нужно разрешение на установку. Описание приходит вместе с метаданными релиза и сохраняется для чтения без сети. Через круговую стрелку можно открыть его и для текущей версии, если она последняя на GitHub.

В 1.8.2 после обновления приложение один раз открывает окно «Что нового». Текст входит в APK. Эпос сверяет установленную версию с предыдущей и сохраняет отметку о показе при открытии окна. Чистая установка, повторный запуск и переустановка того же APK поверх текущей версии не вызывают автопоказ. Если при запуске открывается импорт из другого приложения, сначала завершите его.

Чтобы начать загрузку, нажмите «Обновить» на главной. При первом обновлении Android может запросить разрешение на установку из Эпоса. Включите разрешение только для Эпоса и вернитесь назад. После загрузки подтвердите замену приложения в системном окне. Если установку отменить, сохранится текущая версия.

Запрос идёт к GitHub без авторизации. Сведения о книгах и закладках в него не входят. `GitHubRelease.java` проверяет тег, адрес и имя файла, размер и SHA-256 из ответа API. `AppUpdates.java` сопоставляет пакет, версию, возрастающий versionCode и сертификат текущей установки. APK передаётся через PackageInstaller, временный файл удаляется. Веб-версия не запускает проверку и не показывает элементы установки.

Обновите `releaseVersion` и `releaseNotes` в `web/data/release.js` перед сборкой APK. В описании GitHub Release поместите тот же список под заголовком `## Что нового`. Инструкции и контрольную сумму разместите под следующим заголовком второго уровня. Из поля `body` сохраняются до 12 000 символов. Эпос показывает текст без активных ссылок и внешних изображений. Если описания нет, обновление по-прежнему доступно.

Для выпуска следующей версии задайте номер в формате `1.8.3`, увеличьте versionCode и подпишите сборку тем же ключом. В стабильном релизе с тегом `v1.8.3` разместите `Epos-1.8.3.apk` и отметьте релиз как последний. Проверьте, что GitHub API возвращает для этого файла `digest` с префиксом `sha256:`. Для сборок с собственным ключом и репозиторием измените `REPO` в `android/src/GitHubRelease.java`.

В APK входит `server/forum-snapshot.json.gz` с заголовками раздач и названиями из открытых оглавлений. Для проверки ссылок нужен интернет. Вход в аккаунты форумов не используется. Выбор файла выполняется на устройстве. При скачивании через BitTorrent IP-адрес устройства и идентификатор раздачи могут видеть участники сети.

## Что хранится на телефоне

Встроенный Node.js запускается в процессе приложения. Интерфейс использует тот же сервер поиска, что и веб-версия. Сервер слушает только 127.0.0.1 на закреплённом за установкой порту. Для каждого процесса создаётся новый случайный ключ в HttpOnly cookie. Ключ не попадает в URL. Настройки, библиотека и прогресс живут в SQLite в закрытых данных приложения. Главы и оригиналы для чтения сохранены в IndexedDB. В APK входят только исходные модули, ресурсы и зависимости. В нём нет локальной базы разработчика, ключей сервисов и заранее добавленных книг.

При скачивании на Android 10 и новее MediaStore создаёт копию в `Download/Эпос`. На Android 8 и 9 приложение открывает системный выбор места сохранения. Для импорта используется системный диалог документов. Если импортировать существующий файл, приложение сохранит его в своей библиотеке без дублирования в «Загрузках».

## Перенос из другой читалки

Откройте «Библиотека» → «+» → «Перенести библиотеку». [Инструкция и таблица поддерживаемых выгрузок](../GUIDE.md#перенос-библиотеки). Используется системный [выбор папки или файлов](https://developer.android.com/training/data-storage/shared/documents-files). Долгосрочные разрешения и доступ ко всему хранилищу не запрашиваются. Для больших коллекций выберите подпапку с не более чем 5 000 подходящих документов. Экран подтверждения позволяет выбрать до 1 000 записей.

Приложение принимает через [меню «Поделиться»](https://developer.android.com/training/sharing/receive) текст и потоки документов `content://` в `ACTION_SEND` и `ACTION_SEND_MULTIPLE`. До подтверждения пользователя на полку ничего не добавляется. Встроенный сервер обновляет таблицы старой версии при запуске. Выгрузки SQLite читает отдельный Web Worker.

## Сборка из корня проекта в Windows

Нужны Node.js 24 и инструменты Android для Windows x64. Инструменты сборки находятся в `var/android-build`. На новом компьютере их можно подготовить командой `.\android\prepare.ps1` из каталога проекта. Для сборки APK эмулятор не требуется.

```powershell
npm.cmd ci --ignore-scripts --omit=optional
npm.cmd test
npm.cmd run android
```

Повторная сборка использует локальную пару `var/android-signing/epos.p12` и `var/android-signing/password`. Сохраните их вместе в защищённой резервной копии. Без прежнего ключа обновить установленный APK с сохранением данных не получится. Перед выпуском следующей версии увеличьте `versionCode` и `versionName` в `android/AndroidManifest.xml`.

Скрипт запускает aapt2, javac, D8, clang, zipalign и apksigner. Финальная подпись проверяется автоматически. Для собственной установки инструментов можно задать `EPOS_JAVA_HOME`, `EPOS_ANDROID_SDK`, `EPOS_BUILD_TOOLS` (имя каталога), `EPOS_NDK` (папка `toolchains/llvm/prebuilt/windows-x86_64`) и `EPOS_NODE_MOBILE` (папка с `bin` и `LICENSE`).

## Проверки в эмуляторе

Для проверки на одноразовом эмуляторе запустите `firstquiet` на чистой установке. После перехода со старой версии запустите `firstshow` без сети, затем `firstquiet` в новом процессе. Режим `firstleave` завершает процесс при открытом окне. Для проверки импорта на первом запуске используйте `firstshare` сразу после обновления.

Режим `updaterules` автономно проверяет разбор релиза, числовое сравнение версий, перенаправления, размер и контрольную сумму. На актуальной версии запустите `updatecurrent` с сетью и `updateoffline` без сети. Для проверки предложения обновить приложение используйте только одноразовый эмулятор со сборкой, у которой номер и versionCode ниже опубликованных. Режим `updateavailable` проверяет появление кнопки. Режим `updatenotes` открывает список изменений для доступной или установленной версии, сохраняет снимок и закрывает окно без загрузки. Для теста нужен релиз со списком изменений. Режим `updatenotesrefresh` сначала обновляет кэш. Для проверки `updatenotesoffline` отключите сеть на тестовом устройстве после успешной проверки. В `updatedeny` вернитесь из настроек без выдачи разрешения, в `updatecancel` разрешите установку для тестовой копии и дождитесь отмены загрузки. В режиме `updateprompt` выберите отмену в диалоге Android. При подтверждении установки Android завершает старый процесс вместе с тестом. Проверьте новый versionCode и запустите `resume` для контроля библиотеки.

Режим `flibusta` использует сеть. На чистой полке или после проверки `resume` он находит «Капитанскую дочку» в общем поиске, выбирает издание Флибусты, скачивает его, открывает и перелистывает страницу. Режим `flibustaoffline` запускается после него при отключённой сети. Он проверяет, что открывается именно эта копия и восстанавливается место чтения. Перед повторной проверкой уже скачанной книги можно перелистнуть страницу в режиме `flibustaturn`. Наличие издания и доступность каталога могут меняться.

Режим `pagination` проверяет сквозную нумерацию трёх глав, переходы по ползунку, сохранение места чтения и закладки при смене кегля, шрифта, интервала и высоты экрана. Режим `longbook` проверяет переход за тысячную страницу и закрытие книги во время пересчёта. Оба теста создают свои тексты на устройстве.

Чтобы получить снимки, запустите `pagepreview` вместо `pagination` на тестовом устройстве с исходными настройками. Тест сохраняет только содержимое WebView в папку `files/qa` приложения и выводит пути к трём PNG.

Тесты устанавливаются отдельным пакетом на одноразовое виртуальное устройство. Они не входят в релиз. Для теста импорта создаётся небольшой русский текст. Режим `sources` проверяет выдачу «Братьев Карамазовых» и «Лавы». Режим `timing` измеряет ответы всех шести источников на три запроса подряд. Каждая строка содержит идентификатор, время от начала запроса в миллисекундах и число результатов. Значение `failed` отмечает ошибку. Тест времени проверяет доставку всех статусов, а доступность ссылок проверяется в `sources` и `collection`.

```powershell
node android/build.mjs --test
adb -s emulator-5572 install -r release/Epos-1.8.1.apk
adb -s emulator-5572 install -r var/android-build/instrument/Tests.apk
adb -s emulator-5572 shell am instrument -w -r -e mode import ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 install -r release/Epos-1.8.2.apk
adb -s emulator-5572 shell am instrument -w -r -e mode firstshow ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode firstquiet ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode resume ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode updaterules ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode updatecurrent ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode flibusta ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell cmd connectivity airplane-mode enable
try {
    Start-Sleep -Seconds 3
    adb -s emulator-5572 shell am instrument -w -r -e mode flibustaoffline ru.epos.reader.tests/.ReaderTest
} finally {
    adb -s emulator-5572 shell cmd connectivity airplane-mode disable
}
adb -s emulator-5572 shell am instrument -w -r -e mode pagination ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode longbook ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode transfer ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode restored ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode mixed ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode share ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode discovery ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode collection ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode sources ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode timing ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode series ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode context ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode known ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode results ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode rapid ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode cached ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode download ru.epos.reader.tests/.ReaderTest
adb -s emulator-5572 shell am instrument -w -r -e mode reopen ru.epos.reader.tests/.ReaderTest
```

Укажите серийный номер собственного эмулятора. Для проверки обновления установите предыдущую версию на чистое виртуальное устройство, запустите `import`, затем обновите APK без удаления данных. Если проверяется только текущая версия, сразу установите её. Тестовый поставщик документов создаёт примеры ReadEra, Moon+ Reader, LiveLib, PocketBook, CSV и TSV. Он подменяет ответ системного выбора и отдаёт файлы через ContentResolver. Режим `restored` проверяет переход к перенесённой цитате после `transfer`. Режим `mixed` объединяет несколько источников и проверяет обработку ошибки одного файла. Режим `share` проверяет получение данных и отмену без записи. Режимы `resume`, `cached` и `reopen` можно запускать с выключенной сетью. Режим `discovery` проверяет пустой поиск, подсказки, раскладку, опечатки и фильтр по авторам серии. Режим `collection` требует подключения к сети. Он проверяет выдачу файлов из сборника S.T.A.L.K.E.R., переход к следующей странице и поиск по части названия без загрузки книг. Режим `rapid` отправляет серию быстрых запросов и проверяет поиск цикла за пределами автономного справочника. Режим `context` проверяет поиск новых серий по номеру и части названия, выбор автора внутри межавторского цикла и различение одноимённых серии и тома. После него запустите `known` без сети, чтобы проверить подсказки и выбор тома по сохранённому каталогу. Режим `results` использует реальные ответы каталогов. Он проверяет выбор файла для конкретной части, порядок книг одного цикла и переход по подсказке о персонаже. Для него требуется сеть. Файлы книг в этом тесте не скачиваются. В конце успешной проверки появится `PASS` и название теста.
