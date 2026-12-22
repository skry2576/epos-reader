# Сторонние компоненты

Точные версии JavaScript-пакетов, адреса исходных архивов и контрольные суммы содержатся в [package-lock.json](package-lock.json). Команда `npm ci --omit=optional --ignore-scripts` устанавливает их с зафиксированными версиями.

| Компонент | Применение | Условия компонента |
| --- | --- | --- |
| [Node.js](https://github.com/nodejs/node) и [nodejs-mobile](https://github.com/fogtape/nodejs-mobile/releases/tag/v24.22.1-0) | Локальный сервер на Android | [Лицензии Node.js](https://github.com/nodejs/node/blob/v24.22.1/LICENSE) |
| [PDF.js](https://github.com/mozilla/pdf.js) | Страницы PDF | Apache-2.0 |
| [DjVu.js](https://registry.npmjs.org/djvujs-dist/-/djvujs-dist-0.5.4.tgz) | Декодирование DjVu из `library/src` | [GNU GPL v2](licenses/GNU_GPL_v2) для библиотеки, [пояснение авторов](licenses/DjVu.md) |
| [@lingo-reader/mobi-parser](https://www.npmjs.com/package/@lingo-reader/mobi-parser) | Чтение MOBI | MIT |
| [sql.js](https://github.com/sql-js/sql.js) | Библиотеки SQLite и состояние на Android | MIT |
| @xmldom/xmldom, ipaddr.js, bencode, bittorrent-protocol, ut_metadata | Разбор каталогов и обмен данными | MIT |
| esbuild-wasm, pngjs | Сборка модулей и подготовка ресурсов | MIT |
| [Lora](web/assets/lora-OFL.txt), [Onest](web/assets/onest-OFL.txt) | Текст книг и интерфейс | SIL Open Font License 1.1 |

Для просмотра исходного кода DjVu.js используйте каталог `node_modules/djvujs-dist/library/src` после установки. В Эпосе точка входа библиотеки и параметры сборки указаны в [server/vendor.mjs](server/vendor.mjs). Состав Android-пакета формируется в [android/package.mjs](android/package.mjs), а адреса и контрольные суммы поставщиков инструментов приведены в [android/prepare.ps1](android/prepare.ps1).

Внешние каталоги работают независимо от Эпоса. Названия книг и авторов в поисковом индексе используются для сопоставления запросов. Текстов книг из этих каталогов в дистрибутиве нет. Для обновления справочников предусмотрены [скрипты](tools/).
