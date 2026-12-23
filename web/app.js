import {$,h,icon,button,link,empty,toast,updateClock} from './lib/ui.js'
import {startStore,state,savePrefs,getBook,importFile,loadChapters,addBook,removeBook,removeMark,readable,saveAcquired,setBookLanguage,originalFile} from './lib/store.js'
import {nav,home,marks,collection,detail} from './views/shelf.js'
import {createTransfer} from './views/transfer.js'
import {createReader} from './views/reader.js'
import {refreshUpdate,updateAction,showInstalledNotes} from './views/updates.js'
import {showSearch,searchView,searchState,setQuery,sourcesList,preferredFormat,variants,languageChoices,downloadOptions} from './views/search.js'
import {exportFile} from './lib/export.js'
import {fileAccept,extension,readableBytes} from './lib/formats.js'
import {isTorrent} from './lib/rank.js'
import {volumeQuery} from './lib/series-query.js'
import {acquire} from './lib/acquire.js'
import {getSeries,seriesSheet,seriesCard,seriesForBook,requestSeries,rememberSeries,filterSeries} from './views/series.js'

const main=$('#main'),overlay=$('#overlay'),tabs=$('#tabs')
let tab='home',filter='Все',sorted=false,reader,job,returnTo,scroll=0,ready=false
const theme=()=>{
 document.documentElement.dataset.theme=state.settings.theme
 globalThis.EposAndroid?.bars(state.settings.theme==='dark')
 $('meta[name="theme-color"]').content=state.settings.theme==='dark'?'#191a19':'#fdfcf9'
}
function draw(reset=false){
 if(reader)return
 const position=reset?0:main.scrollTop
 tabs.hidden=false
 tabs.innerHTML=nav(tab)
 main.innerHTML=({home,search:searchView,library:()=>collection(filter,sorted),marks})[tab]()
 if(tab==='search'){
   $('#query').oninput=e=>{
     if(history.state?.partQuery)history.replaceState({tab:'search'},'')
     setQuery(e.target.value)
   }
   $('#find').onsubmit=e=>{e.preventDefault();$('#query').blur();setQuery($('#query').value,true)}
   showSearch()
 }
 main.scrollTop=position
}
const transfer=createTransfer({sheet,redraw:()=>draw(),goLibrary:()=>{
 filter='Все';sorted=false;visit({tab:'library'});main.scrollTop=0
}})
function incoming(){
 if(!globalThis.EposAndroid?.incomingCount?.())return false
 if(overlay.childElementCount||job){
   toast('Файлы доступны в разделе «Перенести библиотеку».')
   return true
 }
 transfer.act('transfer-incoming')
 return true
}
window.addEventListener('epos-share',()=>{if(ready)incoming()})
window.addEventListener('epos-update',refreshUpdate)
let checkInstalledNotes=true
function announceIfReady(){
 if(!checkInstalledNotes||!ready||document.hidden||reader||job||overlay.childElementCount)return
 checkInstalledNotes=false
 showInstalledNotes(sheet)
}
document.addEventListener('visibilitychange',announceIfReady)
let detailsRequest
function hide(){
 transfer.reset()
 detailsRequest?.abort()
 overlay.replaceChildren()
 main.inert=tabs.inert=false
 if(returnTo?.isConnected)returnTo.focus({preventScroll:true})
 returnTo=null
}
function dismiss(){
 if(overlay.childElementCount)history.back()
}
function sheet(title,html,restoring=false){
 detailsRequest?.abort()
 if(!overlay.childElementCount){
   returnTo=document.activeElement
   if(!restoring)history.pushState({...history.state,sheet:true},'')
 }
 overlay.innerHTML=`<section class="sheet" role="dialog" aria-modal="true" aria-label="${h(title||'О книге')}">
 ${button('close','Закрыть','close','','close')}
 ${title?`<h2>${h(title)}</h2>`:''}
 <div class="sheet-body">${html}</div></section>`
 main.inert=tabs.inert=true
 $('.close').focus({preventScroll:true})
}
function bookDetail(book){
 const series=seriesForBook(book)
 return detail(book,series?seriesCard(series,true):`<div class="series-slot" data-id="${h(book.id)}"></div>`)
}
function fillSeriesSlot(){
 const slot=$('.series-slot')
 if(!slot)return
 const match=seriesForBook(getBook(slot.dataset.id))
 if(match)slot.outerHTML=seriesCard(match,true)
}
async function showDetails(book){
 sheet('',bookDetail(book)+variants(book))
 // A result can differ from the main search hit. Resolve it on demand and
 // only send public catalogue data, never the names of privately imported files.
 if(!$('.series-slot')||tab!=='search'||book.source==='file'||book.title.length>100||
    !searchState.results.some(b=>b.id===book.id)||!book.author||book.author==='Автор не указан')return
 const ctl=detailsRequest=new AbortController()
 try{
   const signal=AbortSignal.any([ctl.signal,AbortSignal.timeout(11000)])
   const result=await requestSeries(book.title,state.settings.language,signal,book.author)
   if(result&&!signal.aborted){
     rememberSeries(result)
     fillSeriesSlot()
   }
 }catch{/* Keep the standard details and actions if metadata is unavailable. */}
}
document.addEventListener('epos-catalogue',()=>{
 fillSeriesSlot()
 const view=$('.series-view')
 if(!view)return
 const {id,index,order}=view.dataset
 const series=getSeries(id)
 if(!series)return
 const next=document.createElement('template')
 next.innerHTML=seriesSheet(series,Number(index),searchState.groups,order)
 const list=view.querySelector('.volumes'),updated=next.content.querySelector('.volumes')
 if(list.innerHTML===updated.innerHTML)return
 // Only replace rows whose download availability changed, preserving focus
 // and scroll position while the other catalogues finish.
 if(list.children.length!==updated.children.length)return
 for(const [i,entry] of [...updated.children].entries()){
   const row=list.children[i]
   if(row.innerHTML!==entry.innerHTML&&!row.contains(document.activeElement)){
     entry.hidden=row.hidden
     row.replaceWith(entry)
   }
 }
})
function openSeries(id,index,order='main',restoring=false){
 const series=getSeries(id)
 if(!series)return
 sheet(series.title,seriesSheet(series,index,searchState.groups,order),restoring)
 const filter=$('#series-filter')
 if(filter){
   filter.oninput=()=>filterSeries($('.series-view'),filter.value)
   const plan=searchState.plan
   if(tab==='search'&&plan?.series?.id===series.id&&plan.focus&&!plan.volume){
     filter.value=plan.focus
     filter.oninput()
   }
 }
 const current=$('.volumes [aria-current]')
 if(current)current.scrollIntoView({block:'nearest'})
 if(tab==='search'&&!reader)history.replaceState({...history.state,seriesRoute:{id,index,order,query:searchState.term}},'')
}
function findVolume(id,index){
 const series=getSeries(id)
 const volume=series?.volumes[index]
 if(!volume)return
 const query=volumeQuery(series,volume).slice(0,100)
 const dest={tab:'search',partQuery:query}
 if(history.state?.seriesRoute){
   hide()
   history.pushState(dest,'')
   route(dest)
 }else visit(dest)
}
function visit(dest){
 if(overlay.childElementCount){hide();history.replaceState(dest,'')}
 else history.pushState(dest,'')
 route(dest)
}
function route(dest){
 if(job){job.abort();job=null}
 if(dest?.sheet&&dest.seriesRoute&&getSeries(dest.seriesRoute.id)){
   const {id,index,order,query}=dest.seriesRoute
   if(overlay.childElementCount)hide()
   route({tab:'search',partQuery:query})
   openSeries(id,index,order,true)
   return
 }
 if(dest?.sheet){history.back();return}
 if(overlay.childElementCount)hide()
 const selected=dest?.tab||'home'
 if(dest?.reader){
  if(!reader || reader.book.id!==dest.reader) open(getBook(dest.reader),null,false,true)
  return
 }
 const restore=!!reader
 if(reader){reader.close();reader=null}
 const changed=tab!==selected
 tab=selected
 const selectedPart=tab==='search'&&typeof dest?.partQuery==='string'
 if(selectedPart&&dest.partQuery!==searchState.term)setQuery(dest.partQuery,true)
 draw(changed||restore||selectedPart)
 if(restore&&!selectedPart)main.scrollTop=scroll
 if(changed&&tab==='search'&&!selectedPart)$('#query').focus({preventScroll:true})
 announceIfReady()
}
function waiting(message){
 sheet('Загрузка',`<p role="status" id="loading">${h(message)}</p><button class="secondary" data-act="close">Отменить</button>`)
}
function failure(error,b,download=false){
 sheet('Не удалось открыть книгу',`<p>${h(error.message||'Проверьте подключение к интернету.')}</p><button class="secondary" data-act="${download?'download':'open'}" data-id="${b.id}">Повторить</button>`)
}
function watchProgress(message){if($('#loading'))$('#loading').textContent=message}
function done(){
 const partial=reader.book.complete===false||reader.chapters[0].title.startsWith('Отрывок')
 sheet(partial?'Конец фрагмента':'Книга прочитана',`<p>${h(reader.book.title)}</p><button class="primary" data-act="exit">Вернуться к книгам</button>${partial?link(reader.book.url,'Открыть источник','option'):''}`)
}
async function open(b,position,download=false,restoring=false){
 if(!b || job)return
 if(!readable(b))return sheet('',bookDetail(b))
 if(reader?.book.id===b.id&&!download)return dismiss()
 const loader=job=new AbortController()
 const wait=setTimeout(()=>waiting(download&&isTorrent(b)?'Получаю книгу из раздачи…':'Получаю текст книги…'),240)
 try{
   let chapters,copySaved=true
   if(download){
     const query=tab==='search'?searchState.corrected||searchState.term:undefined
     const load=(book,signal,progress)=>loadChapters(book,signal,progress,query)
     const result=await acquire(b,{signal:loader.signal,report:watchProgress,load,...downloadOptions(b.id)})
     chapters=result.chapters
     b=result.book
   }else chapters=await loadChapters(b,loader.signal,watchProgress)
   if(loader.signal.aborted)return
   if(download){
     b=await saveAcquired(b,chapters)
     if(!loader.signal.aborted)copySaved=await saveCopy(b,chapters,originalFile(chapters))
   }else await addBook(b)
   if(loader.signal.aborted)return
   const partial=chapters[0].title.startsWith('Отрывок')||b.complete===false
   if(reader?.book.id===b.id){
     dismiss()
   }else{
     const dest={tab,reader:b.id}
     if(restoring||overlay.childElementCount)history.replaceState(dest,'')
     else history.pushState(dest,'')
     hide()
     scroll=main.scrollTop
     tabs.hidden=true
     main.scrollTop=0
     reader=createReader(b,chapters,position||state.progress[b.id]||(chapters[0].frontMatter?{chapter:1}:null),done)
   }
   if(!copySaved)toast('Книга на полке. Не удалось сохранить копию в файл.')
   else if(partial)toast(download?'Фрагмент сохранён на устройстве':'Доступен фрагмент')
   else if(download)toast('Книга сохранена на устройстве')
 }catch(e){
   if(!loader.signal.aborted){
     if(restoring)history.replaceState({tab},'')
     failure(e,b,download)
   }
 }finally{clearTimeout(wait);if(job===loader)job=null}
}
async function saveCopy(book,chapters,original,format=preferredFormat()){
 const type=extension(original?.name)
 const useOriginal=['epub','fb2','azw3','azw','prc','mobi','pdf','djvu','djv','cbz','docx','odt','rtf','txt','text'].includes(type)
 const filename=book.title+(book.complete===false?' — фрагмент':'')
 const file=useOriginal?original:exportFile(book,chapters,format)
 const name=(filename.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,95)||'Книга')+'.'+(useOriginal?type:format)
 const android=globalThis.EposAndroid
 if(android){
   if(!android.begin(name,file.size))return false
   try{
     for(let pos=0;pos<file.size;pos+=98304){
       const bytes=new Uint8Array(await file.slice(pos,pos+98304).arrayBuffer())
       let binary=''
       for(let j=0;j<bytes.length;j+=8192)binary+=String.fromCharCode(...bytes.subarray(j,j+8192))
       if(!android.append(btoa(binary)))throw Error('write')
     }
     if(!android.finish())throw Error('finish')
     return true
   }catch{android.cancel();return false}
 }
 const url=URL.createObjectURL(file)
 const a=document.createElement('a')
 a.href=url;a.download=name
 document.body.append(a);a.click();a.remove()
 setTimeout(()=>URL.revokeObjectURL(url),45000)
 return true
}
function exportOptions(b){
 const formats=['epub','fb2','txt'].sort((a,b2)=>Number(b2===preferredFormat())-Number(a===preferredFormat()))
 sheet('Сохранить в файл',`<p>${h(b.title)}${b.complete===false?' · фрагмент':''}</p>${formats.map(f=>`<button class="option" data-act="export-${f}" data-id="${b.id}">${icon('download',19)} ${f.toUpperCase()}</button>`).join('')}`)
}
async function sendFile(b,fmt){
 if(job)return
 const ctl=job=new AbortController()
 waiting('Готовлю '+fmt.toUpperCase()+'…')
 try{
  const chapters=await loadChapters(b,ctl.signal,watchProgress)
  if(ctl.signal.aborted)return
  const short=chapters[0].title.startsWith('Отрывок')||b.complete===false
  const saved=await saveCopy(b,chapters,chapters[0].file,fmt)
  dismiss()
  if(!saved)return toast('Не удалось сохранить файл. Проверьте свободное место.')
  toast(short?'Подготовлен файл с фрагментом':'Файл подготовлен')
 }catch(e){if(!ctl.signal.aborted)failure(e,b)}
 finally{if(job===ctl)job=null}
}
async function act(btn){
 const {act:a,id}=btn.dataset
 const book=getBook(id)
 if(a.startsWith('transfer'))return transfer.act(a,id)
 if(a==='updates'||a.startsWith('update-'))return updateAction(a,sheet)
 if(a==='lookup'&&book)return visit({tab:'search',partQuery:book.title.slice(0,100)})
 if(a.startsWith('export-'))return sendFile(book,a.slice(7))
 switch(a){
   case 'series':case 'series-order':openSeries(id,Number(btn.dataset.index),btn.dataset.order);break
   case 'series-find':findVolume(id,Number(btn.dataset.index));break
   case 'tab':
     filter='Все';sorted=false
     if(id==='search')setQuery('')
     if(tab===id&&!overlay.childElementCount){draw(true);$('#query')?.focus();return}
     visit({tab:id});break
   case 'back':case 'close':history.back();break
   case 'exit':history.go(-2);break
   case 'theme':{
     const dark=state.settings.theme==='light'
     savePrefs({theme:dark?'dark':'light',paper:dark?'dark':'white'});theme();draw();break
   }
   case 'add':sheet('Добавить книгу',`<button class="option" data-act="tab" data-id="search">${icon('search')} Найти по названию</button>
    <button class="option" data-act="file">${icon('file')} Открыть файл</button>
    <button class="option" data-act="transfer">${icon('transfer')} Перенести библиотеку</button>
    <button class="option" data-act="torrent">${icon('download')} Открыть .torrent</button>
    <details><summary>Форматы книг</summary><p>EPUB, FB2, MOBI, AZW и AZW3, PRC, PDF, DjVu, CBZ, DOCX, ODT, RTF, TXT, HTML и Markdown. Поддерживаются ZIP и FB2.ZIP.</p><p>До 64 МБ на книгу и 256 МБ на архив. Нужен файл без пароля и DRM.</p></details>`);break
   case 'file':case 'torrent':$('#upload').accept=a==='torrent'?'.torrent,application/x-bittorrent':fileAccept;$('#upload').click();break
   case 'info':if(book)await showDetails(book);break
   case 'remove':sheet('Убрать книгу?',`<p>«${h(book.title)}» исчезнет с полки вместе с закладками и прогрессом. Скачанная копия в приложении тоже удалится.</p><button class="primary" data-act="confirm" data-id="${id}">Убрать с полки</button><button class="secondary" data-act="close">Отмена</button>`);break
   case 'confirm':await removeBook(id);history.go(reader?-2:-1);toast('Книга убрана с полки');break
   case 'open':case 'download':await open(book,null,a==='download');break
   case 'export':exportOptions(book);break
   case 'mark':{
     const mark=state.bookmarks.find(x=>x.id===id)
     const target=mark&&getBook(mark.bookId)
     if(!target)break
     if(mark.locator?.unplaced||mark.locator?.pending){
       sheet(target.title,`<div class="imported-note"><p>${h(mark.quote)}</p>
         <p>${mark.locator.pending?'Добавьте файл книги, чтобы перейти к закладке.':'Точное место не найдено. Текст закладки сохранён.'}</p>
         <button class="primary" data-act="open" data-id="${h(target.id)}">${mark.locator.pending?'К карточке книги':'Открыть книгу'}</button></div>`)
     }else await open(target,mark)
     break
   }
   case 'unmark':await removeMark(id);draw();toast('Закладка удалена');break
   case 'sort':sorted=!sorted;draw();toast(sorted?'По названию':'По дате добавления');break
   case 'filter':filter=id;draw();$('.filters [aria-pressed=true]').scrollIntoView({block:'nearest',inline:'nearest'});break
   case 'language':sheet(id?'Язык книги':'Язык поиска',languageChoices(id?book.language:state.settings.language,id));break
   case 'choose-lang':{
     const language=btn.dataset.lang
     if(book){await setBookLanguage(book,language);sheet('',bookDetail(book));break}
     savePrefs({language})
     dismiss();setQuery(searchState.term,true);break
   }
   case 'order':sheet('Сортировка',`<button class="option" data-act="order-by" data-id="match">По совпадению ${searchState.sort==='match'?icon('check'):''}</button><button class="option" data-act="order-by" data-id="popular">По популярности ${searchState.sort==='popular'?icon('check'):''}</button><p>Сначала точные совпадения. Популярность оцениваем по числу читательских оценок в каталогах.</p>`);break
   case 'order-by':searchState.sort=id;dismiss();break
   case 'sources':sheet('Источники',`<p>Сначала ищем раздачи, затем копии в библиотеках. Доступность файла зависит от раздающих. После нажатия «Скачать» участники BitTorrent могут видеть ваш IP-адрес.</p><div id="source-stats">${sourcesList()}</div>`);break
   case 'suggest':{
     const query=btn.dataset.query
     if(!query||!$('#query'))break
     $('#query').value=query
     $('#query').blur()
     setQuery(query,true)
     main.scrollTop=0
     break
   }
   case 'literal':setQuery(searchState.term,true,true);break
   case 'search-more':searchState.limit+=30;showSearch();break
   case 'clear':$('#query').value='';setQuery('');$('#query').focus();break
   case 'retry':setQuery(searchState.term,true,searchState.literal);break
   case 'prev':reader.move(-1);break
   case 'next':reader.move(1);break
   case 'pin':await reader.toggleMark();break
   case 'type':sheet('Настройки чтения',reader.preferences());break
   case 'pref':reader.pref(id);if(reader.preferences)$('.sheet-body').innerHTML=reader.preferences();break
   case 'chapters':sheet(reader.chapters[0].kind?'Страницы':'Оглавление',reader.contents());$('.toc .accent')?.scrollIntoView({block:'center'});break
   case 'jump':reader.go(+id);dismiss();break
   case 'reload':location.reload();break
 }
}
function chooseEntry(items,{root,torrent,peers},signal){
 return new Promise((resolve,reject)=>{
   const stop=()=>reject(signal.reason)
   signal.addEventListener('abort',stop,{once:true})
   const single=items.length===1
   const help=peers?'Если веб-источник не ответит, трекер и участники раздачи увидят IP-адрес сервера. Фоновая раздача выключена.':''
   sheet(single?'Скачать книгу':torrent?'Книги в раздаче':'Книги в архиве',`
     <p class="bundle-name">${h(single?items[0].name:root)}${single?' · '+readableBytes(items[0].size):''}</p>
     ${help?' <p class="bundle-help">'+help+'</p>':''}
     ${items.length>8?'<label class="find">'+icon('search',18)+'<input id="in-archive" type="search" placeholder="Поиск по файлам" aria-label="Поиск по файлам"></label>':''}
     <div id="files"></div>`)
   const list=$('#files')
   function render(query='',limit=60){
     const visible=items.filter(f=>f.name.toLowerCase().includes(query.toLowerCase()))
     list.innerHTML=visible.slice(0,limit).map(item=>single?
       `<button class="primary" data-entry="${item.index}">${icon('download')} Скачать</button>`:
       `<button class="option entry" data-entry="${item.index}"><span>${h(item.name)}</span><small>${readableBytes(item.size)}</small>${icon(torrent?'download':'right',17)}</button>`
     ).join('')||'<p>Файл не найден.</p>'
     if(visible.length>limit)list.insertAdjacentHTML('beforeend','<button class="secondary" id="more-files">Показать ещё</button>')
     list.onclick=e=>{
       if(e.target.id==='more-files')return render(query,limit+60)
       const entry=e.target.closest('[data-entry]')
       if(!entry)return
       signal.removeEventListener('abort',stop)
       const file=items.find(item=>item.index===Number(entry.dataset.entry))
       list.onclick=null
       waiting(torrent?'Подключаюсь к источникам…':'Извлекаю книгу…')
       resolve(file)
     }
   }
   render()
   if($('#in-archive'))$('#in-archive').oninput=e=>render(e.target.value)
 })
}
async function receiveFile(file){
 if(!file||job)return
 const loader=job=new AbortController()
 const {signal}=loader
 waiting('Проверяю файл…')
 try{
   const {book,chapters,download}=await importFile(file,{signal,report:watchProgress,term:tab==='search'?searchState.term:'',
      choose:(items,source)=>chooseEntry(items,source,signal)})
   if(signal.aborted)return
   const copied=!download||await saveCopy(book,chapters,download)
   if(signal.aborted)return
   job=null
   await open(book)
   if(!copied)toast('Книга на полке. Не удалось сохранить копию в файл.')
   else if(download)toast('Книга сохранена на устройстве')
 }catch(err){
   if(!signal.aborted)sheet('Не удалось открыть файл',`<p>${h(err.message||'Попробуйте другой файл.')}</p><button class="secondary" data-act="file">Выбрать файл</button>`)
 }finally{if(job===loader)job=null}
}
$('#upload').onchange=e=>{
 const file=e.target.files?.[0];e.target.value=''
 receiveFile(file)
}
document.addEventListener('click',e=>{
 if(e.target===overlay)return dismiss()
 const b=e.target.closest('button[data-act]')
 if(b)act(b).catch(err=>toast(err.message))
})
window.addEventListener('popstate',e=>{if(ready)route(e.state)})
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&(reader||overlay.childElementCount)){e.preventDefault();history.back();return}
 if(overlay.childElementCount||!reader||e.target.matches('input'))return
 if(['ArrowLeft','ArrowRight','PageUp','PageDown'].includes(e.key)){
   e.preventDefault()
   reader.move(['ArrowLeft','PageUp'].includes(e.key)?-1:1)
 }
})
async function boot(){
 updateClock();setInterval(updateClock,15000)
 try{
   await startStore();theme();ready=true
   const params=new URLSearchParams(location.search)
   const query=params.get('q')?.trim().slice(0,100)
   const transferView=params.get('transfer')==='1'
   const dest=transferView?{tab:'library'}:query?{tab:'search'}:history.state?.tab?{tab:history.state.tab,reader:history.state.reader}:{tab:'home'}
   history.replaceState(dest,'',location.pathname)
   tab=dest.tab;draw(true)
   if(transferView)await transfer.act('transfer')
   else if(incoming()){ /* Show the Android share request before restoring a reader. */ }
   else if(query){$('#query').value=query;setQuery(query,true)}
   else if(dest.reader&&getBook(dest.reader))await open(getBook(dest.reader),null,false,true)
   announceIfReady()
   if(!globalThis.EposAndroid&&'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{})
 }catch(err){
   console.error(err)
   main.innerHTML=empty('Библиотека недоступна','Проверьте подключение к серверу.')+'<button class="primary" data-act="reload">Повторить</button>'
 }
}
boot()
