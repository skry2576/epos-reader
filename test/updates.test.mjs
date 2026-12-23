import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {updateView,updateControls,updateBanner,updateAction} from '../web/views/updates.js'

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
 assert.ok(file('android/AndroidManifest.xml').includes('android:versionName="'+version+'"'))
 assert.equal(JSON.parse(file('package-lock.json')).packages[''].version,version)
 assert.match(file('web/sw.js'),/\/views\/updates\.js/)
})
