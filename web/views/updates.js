import {$,button,h,icon} from '../lib/ui.js'
import {releaseVersion,releaseNotes} from '../data/release.js'

const messages={
 checking:'Проверяю GitHub…',
 current:'У вас последняя версия',
 permission:'Разрешите установку из Эпоса в настройках Android.',
 verifying:'Проверяю файл и подпись…',
 installing:'Подтвердите обновление в окне Android.',
 denied:'Чтобы обновиться, разрешите установку из Эпоса в настройках Android.',
 invalidRelease:'На GitHub пока нет подходящего APK. Попробуйте проверить позже.',
 offline:'Не удалось связаться с GitHub. Проверьте подключение к интернету.',
 downloadFailed:'Не удалось скачать обновление. Проверьте подключение и повторите.',
 invalidFile:'Файл не прошёл проверку. Установка остановлена.',
 installFailed:'Android не установил обновление. Попробуйте ещё раз.',
 storage:'Недостаточно памяти. Освободите место и повторите.'
}

// Only the text of the release belongs in the reader. Never render remote HTML or links.
function whatsNew(body,available,title='Что нового'){
 const lines=typeof body==='string'?body.split(/\r\n?|\n/).map(line=>line.trim()):[]
 let start=lines.findIndex(line=>/^#{1,2}\s+(?:что нового|изменения|what['’]s new)\s*$/i.test(line))
 if(start<0&&/^# Эпос /.test(lines[0]))start=lines.findIndex(line=>/^##\s/.test(line))
 const bullet=/^(?:[-*+•]|\d+[.)])\s+/
 const content=[]
 let list=false
 for(const line of lines.slice(start+1)){
   if(!line)continue
   if(start>=0&&/^#{1,2}\s/.test(line))break
   if(/^(?:#{1,3}\s+|\*\*)?(?:sha-?256|контрольн|установка|скачать apk|full changelog)/i.test(line))break
   if(/^#\s+Эпос |^[-*_]{3,}$|^\[(?:Скачать|Установить)|^`?[0-9a-f]{64}`?$/i.test(line))continue
   const item=bullet.test(line)
   const text=line.replace(bullet,'').replace(/^#{1,6}\s+/,'')
     .replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1')
     .replace(/https?:\/\/\S+/gi,'').replace(/\*\*|__|`/g,'').trim()
   if(!text)continue
   if(list!==item)content.push(item?'<ul>':'</ul>')
   list=item
   content.push(item?'<li>'+h(text)+'</li>':'<p>'+h(text)+'</p>')
 }
 if(list)content.push('</ul>')
 if(!content.length&&!available)return ''
 return `<section class="release-notes" aria-labelledby="changes-title">
   <h4 id="changes-title">${h(title)}</h4>
   ${content.join('')||'<p>Для этой версии пока нет описания.</p>'}
 </section>`
}

export function updateView(s,details=false){
 const {phase,version,current,bytes,percent,checked}=s
 if(!version&&!details)return ''
 const downloading=phase==='downloading'
 const busy=downloading||['checking','permission','verifying','installing'].includes(phase)
 const message=downloading?'Загрузка · '+percent+'%':messages[phase]
 const size=version?' · '+Math.ceil(bytes/1000000)+' МБ':''
 const title=version?'Эпос '+h(version)+size:'Установлен Эпос '+h(current)
 const status=phase==='available'?'Что нового'+icon('right',15):h(message||'')
 const progress=downloading?'<progress aria-label="Загрузка обновления" max="100" value="'+h(percent)+'"></progress>':''
 const primary=downloading?'<button data-act="update-cancel" class="'+(details?'secondary':'textlink')+'">Отменить</button>':
   version&&!busy?'<button data-act="update-install" class="'+(details?'primary':'update-now')+'">Обновить</button>':''
 if(!details)return `<div class="update-row">
   <button data-act="updates" class="update-info" aria-haspopup="dialog"><strong>${title}</strong><span class="${phase==='available'?'update-preview':''}">${status}</span>${progress}</button>${primary}
 </div>`
 const last=checked?new Date(checked).toLocaleString('ru-RU',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}):''
 return `<div class="update-description">
    <h3>${title}</h3>
    <p role="status">${phase==='available'?'Сейчас у вас Эпос '+h(current):h(message||'Проверка доступна при подключении к интернету.')}</p>
    ${progress}
    ${downloading?primary:''}
    ${whatsNew(s.notes||(!version&&current===releaseVersion?releaseNotes:''),version)}
    ${downloading?'':primary}
    ${busy?'':'<button class="'+(version?'secondary':'primary')+'" data-act="update-check">Проверить обновления</button>'}
    <div class="update-note">Эпос проверяет GitHub при открытии раз в 6 часов.${version&&!busy?' Загрузка начнётся только после нажатия «Обновить».':''}${last?'<br>Последняя проверка — '+h(last):''}</div>
 </div>`
}

const bridge=()=>globalThis.EposUpdates
export function showInstalledNotes(sheet){
 const api=bridge()
 if(api?.pendingNotesVersion?.()!==releaseVersion)return
 // A newer GitHub release can arrive while this sheet is open. Keep its content independent.
 sheet('Что нового',`<div id="installed-notes">
   ${whatsNew(releaseNotes,false,'Эпос '+releaseVersion)}
   <button class="primary" data-act="close">Понятно</button>
 </div>`)
 api.notesShown()
}

export function updateControls(){
 return bridge()?button('updates','Обновления','updates'):''
}
export function updateBanner(){
 return bridge()?'<div id="app-update">'+updateView(JSON.parse(bridge().state()))+'</div>':''
}
export function updateAction(action,sheet){
 const api=bridge()
 if(!api)return
 if(action==='updates')sheet('Обновления','<div id="update-details">'+updateView(JSON.parse(api.state()),true)+'</div>')
 if(action==='update-check')api.check()
 if(action==='update-install')api.install()
 if(action==='update-cancel')api.cancel()
}
export function refreshUpdate(){
 const banner=$('#app-update'),details=$('#update-details')
 if(!banner&&!details)return
 const state=JSON.parse(bridge().state())
 for(const box of [banner,details]){
   if(!box)continue
   const progress=box.querySelector('progress')
   if(state.phase==='downloading'&&progress){
     progress.value=state.percent
     box.querySelector('.update-info span,[role="status"]').textContent='Загрузка · '+state.percent+'%'
   }else box.innerHTML=updateView(state,box===details)
 }
}
