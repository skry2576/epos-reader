import {$,button,h,link} from '../lib/ui.js'

const messages={
 checking:'Проверяю GitHub…',
 current:'У вас последняя версия',
 available:'Доступна новая версия',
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

export function updateView(s,details=false){
 const {phase,version,current,bytes,percent,checked}=s
 if(!version&&!details)return ''
 const downloading=phase==='downloading'
 const busy=downloading||['checking','permission','verifying','installing'].includes(phase)
 const message=downloading?'Загрузка · '+percent+'%':messages[phase]
 const size=version?' · '+Math.ceil(bytes/1000000)+' МБ':''
 const title=version?'Эпос '+h(version)+size:'Установлен Эпос '+h(current)
 const status=phase==='available'&&!details?'Доступно обновление':message
 const progress=downloading?'<progress aria-label="Загрузка обновления" max="100" value="'+h(percent)+'"></progress>':''
 const primary=downloading?'<button data-act="update-cancel" class="'+(details?'secondary':'textlink')+'">Отменить</button>':
   version&&!busy?'<button data-act="update-install" class="'+(details?'primary':'update-now')+'">Обновить</button>':''
 if(!details)return `<div class="update-row">
   <button data-act="updates" class="update-info"><strong>${title}</strong><span>${h(status||'')}</span>${progress}</button>${primary}
 </div>`
 const last=checked?new Date(checked).toLocaleString('ru-RU',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}):''
 return `<div class="update-description">
    <h3>${title}</h3>
    <p role="status">${h(status||'Проверка доступна при подключении к интернету.')}</p>
    ${progress}
    ${version?'<p>Сейчас у вас Эпос '+h(current)+'. '+link('https://github.com/skry2576/epos-reader/releases/tag/v'+version,'Что нового','accent')+'</p>':''}
    ${primary}
    ${busy?'':'<button class="'+(version?'secondary':'primary')+'" data-act="update-check">Проверить обновления</button>'}
    <div class="update-note">Эпос проверяет GitHub при открытии раз в 6 часов. Загрузка начнётся только после нажатия «Обновить».${last?'<br>Последняя проверка — '+h(last):''}</div>
 </div>`
}

const bridge=()=>globalThis.EposUpdates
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
