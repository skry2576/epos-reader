import {$,h,icon,toast,norm} from '../lib/ui.js'
import {bookTypes,readableBytes,bookName,formatOf} from '../lib/formats.js'
import {library,getBook,importFile,attachFile} from '../lib/store.js'
import {newBatch,appendBatch,prepareTransfer,runTransfer,pastedList} from '../lib/migrate.js'
import {displayStatus,isList,workIndex} from '../lib/transfer.js'

const option=(key,glyph,name,hint)=>`<button class="option transfer-choice" data-act="transfer-${key}">
 ${icon(glyph)}<span>${h(name)}<small>${h(hint)}</small></span>${icon('right',17)}</button>`
const formats=bookTypes.map(e=>'.'+e).join(',')
const listAccept='.bak,.csv,.tsv,.xlsx,.json,.zip,.lua,.mrpro,.mrstd,.mrexpt,.po,.txt,.html,.htm,.db,.sqlite,.sqlite3'
const incomingCount=()=>globalThis.EposAndroid?.incomingCount?.()||0
function sources(more){
 return `<div class="transfer-panel">
   <p>${more?'Можно объединить книги и список из другой читалки.':'Выберите, что перенести. Сначала покажем список книг.'}</p>
   ${incomingCount()?option('incoming','transfer','Из другого приложения','Открыть полученные данные'):''}
   ${option('folder','folder','Папка с книгами','Включая вложенные папки')}
   ${option('files','file','Выбрать файлы','EPUB, FB2, PDF, ZIP и другие')}
   ${option('list','list','Список из приложения','Копия читалки, закладки или таблица')}
   ${option('paste','paste','Вставить названия','Если у приложения нет выгрузки')}
   ${more?'<button class="secondary" data-act="transfer-preview">К выбранным книгам</button>':''}
   <details><summary>Как перенести книги и закладки</summary>
    <p>Выберите выгрузку, затем нажмите «Добавить ещё» и укажите папку с книгами. Можно сделать это и позже. Книги без файла останутся на полке как карточки.</p>
    <p>Подойдут обычные файлы без защиты. Подписка и вход в другой сервис не переносятся. Оригиналы останутся на месте.</p>
    <p>Закладки ищем по тексту или номеру страницы. Место по проценту и главе будет примерным.</p>
   </details>
   <details><summary>Приложения и форматы</summary>
    <p><b>ReadEra</b> · резервная копия .bak либо library.json и docs_N.json.</p>
    <p><b>Moon+ Reader</b> · копия .mrpro или .mrstd с базой, заметки .mrexpt и файлы прогресса .po.</p>
    <p><b>KOReader</b> · metadata.epub.lua из папки .sdr или заметки JSON. <b>Librera</b> · файлы app-Progress, app-Bookmarks, app-Recent в формате JSON.</p>
    <p><b>FBReader, Cool Reader, Kobo и Calibre</b> · доступная копия базы SQLite. Для Cool Reader также подходит экспорт .bmk.txt, для Calibre — CSV и EPUB с закладками.</p>
    <p><b>Kindle</b> · My Clippings.txt. <b>PocketBook</b> · заметки HTML. <b>Readest</b> · список книг library.json.</p>
    <p><b>LiveLib</b> · сохранённая страница для печати со списком книг в таблице, CSV или TSV с книгами и цитатами.</p>
    <p><b>Google Play Книги</b> · JSON заметок из google-books-highlights-export.</p>
    <p><b>Goodreads, StoryGraph, Readwise</b> · выгрузка CSV. Подойдут также таблицы XLSX. Для других таблиц нужны заголовки «Название» или Title. Поля «Автор», «Статус» и «Прогресс» необязательны.</p>
    <p>На полке помещается до 1 000 книг и 2 000 закладок. За один раз можно выбрать до 1 000 файлов и записей в сумме.</p>
   </details>
 </div>`
}
function problems(batch){
 const skipped=batch.skipped?`<small class="transfer-hint">Пропущено · ${batch.skipped}</small>`:''
 const ignored=batch.ignoredMarks?`<small class="transfer-hint">Без позиции или текста · ${batch.ignoredMarks} закл.</small>`:''
 if(!batch.issues.length)return skipped+ignored
 return skipped+ignored+`<details class="transfer-errors"><summary>Не удалось перенести · ${batch.issues.length}</summary>
 ${batch.issues.slice(0,80).map(e=>`<p><b>${h(e.name)}</b> · ${h(e.message)}</p>`).join('')}
 ${batch.issues.length>80?'<p>Показаны первые 80 ошибок.</p>':''}</details>`
}
const titleOf=i=>i.record?.title||bookName(i.name)
function itemDetail(item){
 const r=item.record
 if(!r)return [formatOf(item.name).toUpperCase(),readableBytes(item.size)].join(' · ')
 const status=item.existing?'На полке':displayStatus(r.percent??(r.chapter!=null||r.paragraph!=null||r.page!=null?0:undefined))
 return [r.via,r.author==='Автор не указан'?'':r.author,status,r.marks.length?'Закладки · '+r.marks.length:''].filter(Boolean).join(' · ')
}
function summary(result){
 const details=[
   ['Книг с файлом',result.files],['Карточек без файла',result.records],['Совпадений с полкой',result.matched],
   ['Новых закладок',result.marks],['Повторов пропущено',result.duplicates]
 ]
 return `<div class="transfer-panel">
  <dl class="transfer-report">${details.filter(([,n])=>n).map(([label,n])=>`<div class="flex"><dt>${label}</dt><dd>${n}</dd></div>`).join('')}</dl>
  ${result.records?'<p>К карточке можно добавить файл или найти книгу по названию.</p>':''}
  ${result.stopped?'<p>Уже перенесённые книги остались на полке.</p>':''}
  ${problems(result)}
  <button class="primary" data-act="transfer-done">Открыть библиотеку</button>
  <button class="textlink transfer-again" data-act="transfer">Перенести ещё</button>
 </div>`
}
export function createTransfer({sheet,redraw,goLibrary}){
 let draft,pickTarget,candidate,work
 const shared=$('#transfer-shared'),selection=$('#transfer-files'),folder=$('#transfer-folder'),list=$('#transfer-list'),single=$('#transfer-attach')
 selection.accept=formats+','+listAccept
 single.accept=formats
 list.accept=listAccept
 if(globalThis.EposAndroid)folder.accept='application/x-epos-folder'
 else folder.setAttribute('webkitdirectory','')
 function reset(){
   work?.abort()
   work=null
   draft=pickTarget=candidate=null
 }
 function error(e){
   sheet('Не удалось перенести',`<p>${h(e.message)}</p>
     <button class="secondary" data-act="transfer-more">Выбрать другой файл</button>`)
 }
 async function operation(label,fn){
   const job=new AbortController()
   work?.abort()
   work=job
   sheet(label,`<div class="transfer-panel"><p role="status" id="transfer-status">Проверяю файлы…</p>
    <div class="meter" hidden><i></i></div><button class="secondary" data-act="transfer-stop">Остановить</button></div>`)
   try{await fn(job)}catch(e){if(work===job&&!job.signal.aborted)error(e)}
   finally{
     if(work===job){
       work=null
       if(job.signal.aborted&&$('#transfer-status')){
         if(draft?.items.length)preview()
         else sheet('Перенос библиотеки',sources(false))
       }
     }
   }
 }
 function preview(){
   if(!draft)return
   if(!draft.items.length){
     sheet('Нет книг для переноса',`<div class="transfer-panel"><p>Проверьте формат файла или выберите другую папку.</p>${problems(draft)}
       <button class="secondary" data-act="transfer">Выбрать ещё раз</button></div>`)
     return
   }
   const known=workIndex(library())
   const items=draft.items
   for(const [i,item] of items.entries()){
     item.index=i
     if(item.record&&item.existing==null)item.existing=!!known.find(item.record)
     item.key=norm(titleOf(item)+' '+(item.record?.author||''))
   }
   sheet('Перед переносом',`<div class="transfer-panel transfer-preview">
     <p class="transfer-summary" aria-live="polite"></p>
     ${items.length>8?`<label class="find">${icon('search',17)}<input type="search" id="transfer-filter" aria-label="Поиск в списке" placeholder="Название или автор"></label>`:''}
     <div class="flex transfer-tools"><button class="textlink" id="transfer-all"></button>
      <button class="textlink" data-act="transfer-more">${icon('plus',16)}Добавить ещё</button></div>
     <div class="transfer-items" id="transfer-items"></div>
     ${problems(draft)}
     <small class="transfer-hint" id="transfer-hint"></small>
     <button class="primary" id="transfer-start" data-act="transfer-start"></button>
    </div>`)
   const view=$('#transfer-items'),all=$('#transfer-all'),start=$('#transfer-start')
   const count=()=>{
     const picked=items.filter(i=>i.checked),total=picked.length
     const files=picked.filter(i=>!i.record).length,records=total-files
     const marks=picked.reduce((a,b)=>a+(b.record?.marks.length||0),0)
     const positions=picked.filter(({record:r})=>r&&(r.percent>0&&r.percent<100||r.chapter!=null||r.paragraph!=null||r.page!=null)).length
     $('.transfer-summary').textContent=[files&&'Файлы · '+files,records&&'Записи · '+records,positions&&'Прогресс · '+positions,marks&&'Закладки · '+marks].filter(Boolean).join('   /   ')||'Выберите книги для переноса'
     const hint=total>1000?'За один раз можно выбрать до 1 000 записей.':items.length>1000?
       'Показано для выбора · '+items.length+'. Перенесём только отмеченные записи. На полке до 1 000 книг.':records?
       'Без файла останется карточка. Прогресс в «Эпосе» сохраним.':'Оригиналы останутся на месте. Повторы пропустим.'
     $('#transfer-hint').textContent=hint
     start.disabled=!total||total>1000
     start.textContent=total?'Перенести · '+total:'Перенести'
     all.textContent=filtered.length&&filtered.every(i=>i.checked)?'Снять выбор':'Выбрать все'
     all.disabled=!filtered.length
   }
   let filtered=items,limit=70
   const render=()=>{
     view.innerHTML=filtered.slice(0,limit).map(i=>`<label class="transfer-item">
       <input type="checkbox" data-pick="${i.index}" ${i.checked?'checked':''}>
       <span class="row-info"><b>${h(titleOf(i))}</b><span>${h(itemDetail(i))}</span></span></label>`).join('')||'<p>Ничего не найдено</p>'
     if(filtered.length>limit)view.insertAdjacentHTML('beforeend','<button class="textlink" id="transfer-show">Показать ещё</button>')
     count()
   }
   view.onchange=e=>{
     if(e.target.matches('[data-pick]'))items[+e.target.dataset.pick].checked=e.target.checked
     count()
   }
   view.onclick=e=>{if(e.target.id==='transfer-show'){limit+=70;render()}}
   all.onclick=()=>{
     const check=!filtered.every(i=>i.checked)
     for(const i of filtered)i.checked=check
     render()
   }
   const find=$('#transfer-filter')
   if(find)find.oninput=()=>{
     const term=norm(find.value)
     filtered=items.filter(i=>i.key.includes(term))
     limit=70;view.scrollTop=0;render()
   }
   render()
 }
 for(const [input,kind] of [[shared,'shared'],[selection,'files'],[folder,'folder'],[list,'list'],[single,'attach']]){
   input.onchange=()=>{
     let files=[...input.files];input.value=''
     if(!files.length)return
     operation('Подготовка',async job=>{
       if(kind==='folder'&&globalThis.EposAndroid?.takeFolderNames){
         const names=JSON.parse(globalThis.EposAndroid.takeFolderNames()||'[]')
         if(names.length!==files.length)throw Error('Не все файлы доступны. Выберите их через «Выбрать файлы».')
         files=files.map((f,i)=>new File([f],names[i].split(/[\\/]/).at(-1),{type:f.type}))
       }
       if(kind==='attach'){
         if(!isList(pickTarget))throw Error('Сначала выберите карточку.')
         const result=await importFile(files[0],{signal:job.signal,allowTorrent:false,attach:pickTarget})
         if(work!==job)return
         candidate=result
         sheet('Добавить файл?',`<p>${h(result.candidate.title)} · ${h(result.candidate.format.toUpperCase())}</p>
          <p>Свяжем с карточкой «${h(pickTarget.title)}» и перенесём место чтения и закладки.</p>
          <button class="primary" data-act="transfer-bind">Добавить к карточке</button>
          <button class="secondary" data-act="transfer-attach" data-id="${h(pickTarget.id)}">Другой файл</button>`)
         return
       }
       const batch=await prepareTransfer(files,kind,job.signal)
       if(work!==job)return
       appendBatch(draft??=newBatch(),batch)
       preview()
     })
   }
 }
 return {reset,async act(action,id){
   switch(action){
     case 'transfer':reset();draft=newBatch();sheet('Перенос библиотеки',sources(false));break
     case 'transfer-more':sheet('Перенос библиотеки',sources(!!draft?.items.length));break
     case 'transfer-incoming':{
       const count=incomingCount()
       if(count<0)return this.act('transfer-paste','incoming')
       if(!count){toast('Выберите файлы ещё раз.');return}
       sheet('Из другого приложения',`<p>Получено файлов · ${count}. Проверьте список и выберите, что добавить в библиотеку.</p>
         <button class="primary" data-act="transfer-shared">Проверить файлы</button>
         <button class="secondary" data-act="close">Отмена</button>`)
       break
     }
     case 'transfer-shared':shared.click();break
     case 'transfer-files':selection.click();break
     case 'transfer-folder':folder.click();break
     case 'transfer-list':list.click();break
     case 'transfer-attach':pickTarget=getBook(id);candidate=null;single.click();break
     case 'transfer-bind':{
       if(!candidate||!pickTarget)return
       const {candidate:book,chapters}=candidate
       await operation('Добавляю файл',async job=>{
         await attachFile(pickTarget,book,chapters)
         redraw()
         if(work===job){goLibrary();toast('Книга добавлена. Прогресс сохранён.')}
       })
       break
     }
     case 'transfer-paste':
       sheet('Вставить названия',`<div class="transfer-panel"><p>По одной книге на строку. Автора можно указать после тире.</p>
       <textarea id="transfer-text" aria-label="Список книг" maxlength="150000" placeholder="Название — Автор" rows="5"></textarea>
       <label class="flex transfer-target">Полка<select id="transfer-shelf">
        <option value="later">Позже</option><option value="reading">Читаю</option><option value="read">Прочитано</option></select></label>
       <button class="primary" data-act="transfer-text">Проверить список</button></div>`)
       if(id==='incoming')$('#transfer-text').value=globalThis.EposAndroid?.takeText?.()||''
       $('#transfer-text').focus();break
     case 'transfer-text':{
       const records=pastedList($('#transfer-text').value,$('#transfer-shelf').value)
       if(!records.length){toast('Вставьте названия книг');return}
       const batch=newBatch()
       batch.items=records.map(record=>({record}))
       appendBatch(draft??=newBatch(),batch)
       preview();break
     }
     case 'transfer-preview':preview();break
     case 'transfer-start':{
       if(!draft||work)return
       const batch=draft
       await operation('Перенос библиотеки',async job=>{
         const bar=$('.transfer-panel .meter')
         bar.hidden=false
         const result=await runTransfer(batch,job.signal,(at,total,title)=>{
           if(job.signal.aborted)return
           $('#transfer-status').textContent=at+' из '+total+' · '+title
           bar.firstElementChild.style.width=(at*100/total)+'%'
         })
         redraw()
         if(work!==job)return
         draft=null
         sheet(result.stopped?'Перенос остановлен':result.issues.length?'Итоги переноса':'Перенос завершён',summary(result))
       });break
     }
     case 'transfer-stop':work?.abort();if($('#transfer-status'))$('#transfer-status').textContent='Останавливаю перенос…';break
     case 'transfer-done':goLibrary();break
   }
 }}
}
