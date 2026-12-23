import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {updateView,updateControls,updateBanner,updateAction,showInstalledNotes} from '../web/views/updates.js'
import {releaseVersion,releaseNotes} from '../web/data/release.js'

const latest={current:'1.7.0',version:'1.8.0',bytes:82957627,phase:'available',checked:1000}
const phone=(t,state=latest)=>{
 const calls=[]
 globalThis.EposUpdates={state:()=>JSON.stringify(state),check:()=>calls.push('check'),
   install:()=>calls.push('install'),cancel:()=>calls.push('cancel')}
 t.after(()=>{delete globalThis.EposUpdates})
 return calls
}
test('В браузере нет команды установки и обращений к Android',()=>{
 assert.equal(updateControls(),'')
 assert.equal(updateBanner(),'')
 assert.doesNotThrow(()=>updateAction('update-install'))
 showInstalledNotes(()=>assert.fail('В браузере не должно открываться окно обновления'))
})
test('После обновления видны только изменения установленной версии, один раз и без запросов',t=>{
 const calls=phone(t,{...latest,version:'5.1.1',notes:'Будущий релиз'})
 let pending=releaseVersion
 globalThis.EposUpdates.pendingNotesVersion=()=>pending
 globalThis.EposUpdates.notesShown=()=>{calls.push('seen');pending=''}
 const show=(title,html)=>{
   calls.push('shown')
   assert.equal(title,'Что нового')
   assert.ok(html.includes('Эпос '+releaseVersion))
   assert.match(html,/data-act="close">Понятно/)
   assert.ok(html.includes(releaseNotes.split('\n')[0].slice(2)))
   assert.doesNotMatch(html,/update-install|update-check|update-details|Будущий релиз|href=/)
 }
 showInstalledNotes(show)
 showInstalledNotes(show)
 assert.deepEqual(calls,['shown','seen'])
})
test('На чистой установке, при несовпадении версии и без поддержки в Android нет автопоказа',t=>{
 const calls=phone(t)
 const unexpected=()=>assert.fail('Неожиданный показ окна')
 showInstalledNotes(unexpected)
 for(const version of ['','0.0.1']){
   globalThis.EposUpdates.pendingNotesVersion=()=>version
   showInstalledNotes(unexpected)
 }
 assert.deepEqual(calls,[])
})
test('Неудачная отрисовка не отмечает окно просмотренным',t=>{
 const calls=phone(t)
 globalThis.EposUpdates.pendingNotesVersion=()=>releaseVersion
 globalThis.EposUpdates.notesShown=()=>calls.push('seen')
 assert.throws(()=>showInstalledNotes(()=>{throw Error('render')}),/render/)
 assert.deepEqual(calls,[])
})
test('Встроенное описание доступно вручную без сети и не подменяет описание другой версии',()=>{
 const offline={current:releaseVersion,version:'',phase:'offline',notes:''}
 const first=releaseNotes.split('\n')[0].slice(2)
 assert.ok(updateView(offline,true).includes(first))
 assert.ok(!updateView({...offline,version:'9.0.0'},true).includes(first))
 assert.ok(!updateView({...offline,current:'1.6.0'},true).includes(first))
})
test('На главной предлагается одна кнопка для новой версии, без загрузки до нажатия',t=>{
 const calls=phone(t)
 const html=updateBanner()
 assert.equal((html.match(/data-act="update-install"/g)||[]).length,1)
 assert.match(html,/1\.8\.0 · 83 МБ/)
 assert.match(updateControls(),/Обновления/)
 assert.deepEqual(calls,[])
 updateAction('update-install')
 assert.deepEqual(calls,['install'])
})
test('Что нового открывает текст нужного релиза в читалке и не начинает загрузку',t=>{
 const notes='# Эпос 1.8.0\r\n[Скачать APK](https://example.org/app.apk)\r\n## Что нового\r\n- **Новая полка**\r\n- Описание [релиза](https://example.org/)\r\n## Установка\r\nПодробности установки\r\n**SHA-256**'
 const calls=phone(t,{...latest,notes})
 const banner=updateBanner()
 assert.match(banner,/Что нового/)
 assert.doesNotMatch(banner,/Новая полка|href/)
 let dialog=''
 updateAction('updates',(_,html)=>{dialog=html})
 assert.match(dialog,/Что нового/)
 assert.match(dialog,/<ul><li>Новая полка<\/li><li>Описание релиза<\/li><\/ul>/)
 assert.doesNotMatch(dialog,/Подробности установки|https:|SHA-256|Скачать APK|<a\b/)
 assert.ok(dialog.indexOf('Новая полка')<dialog.indexOf('data-act="update-install"'))
 assert.deepEqual(calls,[])
})
test('Описание из GitHub не создаёт ссылок, изображений или команд в WebView',()=>{
 const notes='## Что нового\n- <button data-act="update-install">X</button>\n- <img src=x onerror="alert(1)">\n- [Текст](javascript:bad)\n- ![image](https://example.org/a)'
 const html=updateView({...latest,notes},true)
 assert.doesNotMatch(html,/<img|<a\b|javascript:|https:|<script/)
 assert.match(html,/&lt;button/)
 assert.equal((html.match(/data-act="update-install"/g)||[]).length,1)
})
test('Поддерживаются предыдущие описания Эпоса, обычный текст и пустые заметки',()=>{
 const legacy='# Эпос 1.8.0 для Android\n[Скачать](https://example.org)\nУстановите поверх прежней.\n## Обновления прямо в Эпосе\n- Проверка при запуске\n**SHA-256**\nконтрольная сумма'
 const html=updateView({...latest,notes:legacy},true)
 assert.match(html,/<li>Проверка при запуске<\/li>/)
 assert.doesNotMatch(html,/Скачать|Установите поверх|контрольная сумма|SHA-256/)
 assert.match(updateView({...latest,notes:'Исправили поиск.'},true),/<p>Исправили поиск\.<\/p>/)
 for(const notes of [undefined,null,'  ','## Что нового\n\n## Установка\n[Скачать APK](https://example.org)']){
   const detail=updateView({...latest,notes},true)
   assert.match(detail,/пока нет описания/)
   assert.match(detail,/data-act="update-install"/)
 }
})
test('Кэш описания читается без сети и для текущей версии, без повторного обновления',()=>{
 const notes='- Можно открыть книгу офлайн'
 const cached=updateView({...latest,phase:'offline',notes},true)
 assert.match(cached,/Можно открыть книгу офлайн/)
 assert.match(cached,/Не удалось связаться/)
 const current={...latest,current:latest.version,version:'',phase:'current',notes}
 assert.equal(updateView(current),'')
 const html=updateView(current,true)
 assert.match(html,/Можно открыть книгу офлайн/)
 assert.doesNotMatch(html,/update-install|Загрузка начнётся/)
})
test('Актуальная версия и сбой сети не занимают место на главной, проверка доступна вручную',t=>{
 const s={...latest,version:'',phase:'current'}
 const calls=phone(t,s)
 for(const phase of ['current','offline','invalidRelease','idle']){
   s.phase=phase
   assert.equal(updateView(s),'')
   updateAction('updates',(title,content)=>{
     assert.equal(title,'Обновления')
     assert.match(content,/Проверить обновления/)
     assert.doesNotMatch(content,/update-install/)
     assert.match(content,/1\.7\.0/)
   })
 }
 updateAction('update-check')
 assert.deepEqual(calls,['check'])
})
test('Прогресс и отмена видны на главной и в меню. Вторую установку начать нельзя',t=>{
 const calls=phone(t)
 for(const detail of [false,true]){
   for(const phase of ['checking','permission','downloading','verifying','installing']){
     const html=updateView({...latest,phase,percent:43},detail)
     assert.doesNotMatch(html,/data-act="update-(?:install|check)"/)
     if(phase==='downloading'){
       assert.match(html,/43%/)
       assert.match(html,/data-act="update-cancel"/)
     }
   }
 }
 updateAction('update-cancel')
 assert.deepEqual(calls,['cancel'])
})
test('После отказа и повреждения файла доступны повтор и объяснение причины',()=>{
 for(const [phase,message] of [['denied',/разрешите/],['invalidFile',/не прошёл/],['storage',/памяти/],['downloadFailed',/скачать/]]){
   const html=updateView({...latest,phase},true)
   assert.match(html,message)
   assert.match(html,/data-act="update-install"/)
   assert.match(html,/data-act="update-check"/)
 }
})
test('Версия сборки совпадает с версией пакета, модуль доступен офлайн',()=>{
 const file=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
 const version=JSON.parse(file('package.json')).version
 assert.equal(releaseVersion,version)
 assert.ok(releaseNotes.trim().startsWith('- '))
 assert.match(file('web/sw.js'),/\/data\/release\.js/)
 assert.ok(file('android/AndroidManifest.xml').includes('android:versionName="'+version+'"'))
 assert.equal(JSON.parse(file('package-lock.json')).packages[''].version,version)
 assert.match(file('web/sw.js'),/\/views\/updates\.js/)
})
