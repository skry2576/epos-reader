import {h, button, icon, empty, link} from '../lib/ui.js'
import {state,library,getBook,labels,readable,saved,knownChapters,downloads} from '../lib/store.js'
import {isList,displayStatus} from '../lib/transfer.js'
import {languages,isTorrent} from '../lib/rank.js'
import {writerLabel} from '../data/subjects.js'
import {updateControls,updateBanner} from './updates.js'
const isScan=b=>b.readUrl?.toLowerCase().endsWith('_djvu.txt')||b.source==='iatorrent'&&b.format==='txt'

export const sections = {home:['Главная','home'], search:['Поиск','search'],library:['Библиотека','shelf'],marks:['Закладки','pin']}
export const nav = selected => Object.entries(sections).map(([id,[title,symbol]])=>`<button data-act="tab" data-id="${id}" ${id===selected?'aria-current="page"':''}>${icon(symbol,24,id===selected&&['home','marks'].includes(id))}${title}</button>`).join('')
const controls=()=>button('theme',state.settings.theme==='dark'?'Светлая тема':'Тёмная тема',state.settings.theme==='dark'?'sun':'moon')+button('add','Добавить книгу','plus','','circle')
export const head=(name,actions='')=>`<header class="bar"><h1>${name}</h1><div>${actions}</div></header>`
export function row(b,search=false,volume) {
 const p=state.progress[b.id]?.percent
 const meta=[!search&&isList(b)&&'Без файла',Number.isInteger(volume)&&volume>=0?'Книга '+(volume+1):'',writerLabel(b.author),search&&b.year,search&&state.settings.language==='all'&&b.language?.toUpperCase(),isScan(b)&&'Со скана',search&&isTorrent(b)&&'Торрент'].filter(Boolean)
 if(search&&b.cycle&&b.cycle!==b.title&&b.cycle!==b.seriesTitle&&b.cycle.length<=42)meta.splice(1,0,b.cycle)
 const direct=search&&readable(b)&&b.complete!==false
 const offline=downloads.has(b.id)
 return `<div class="row">
  <button class="row-open" data-act="${search?'info':'open'}" data-id="${h(b.id)}">
   <span class="row-info"><b>${h(b.title)}</b><span>${meta.map(h).join(' · ')}</span></span>
   ${!search&&p?`<span class="smallpct">${state.progress[b.id]?.locator?.approx?'≈ ':''}${Math.round(p)}%</span>`:''}
  </button>${direct?`<button class="textlink quick" data-act="${offline?'open':'download'}" data-id="${b.id}">${icon(offline?'book':'download',16)} ${offline?'Читать':'Скачать'}</button>`:search?'':button('info','О книге «'+b.title+'»','dots',b.id,'muted')}
 </div>`
}
export function home() {
 const bar=`<header class="bar brand"><div><img src="/assets/mark.svg" width="30" height="30" alt=""><strong>Эпос</strong></div><div>${updateControls()}${controls()}</div></header>${updateBanner()}`
 if(!state.library.length)return `${bar}<section class="welcome">
 <h1>Что будем<br>читать?</h1>
 <button class="find" data-act="tab" data-id="search">${icon('search',22)} Название, автор или ISBN</button>
 <button class="textlink" data-act="file">${icon('file',18)} Открыть файл</button>
 </section>`
 const reading=library().filter(b=>state.progress[b.id] && state.progress[b.id].percent<100 && readable(b)).sort((a,b)=>state.progress[b.id].updatedAt-state.progress[a.id].updatedAt)[0]
 let feature=''
 if(reading) {
  const b=reading, p=state.progress[b.id]
  const chapter=knownChapters(b.id)?.[p.chapter]?.title || ('Глава '+(p.chapter+1))
  feature=`<section class="featured">
   <div class="flex"><span class="eyebrow">Сейчас читаю</span>${button('info','О книге «'+b.title+'»','dots',b.id)}</div>
   <button class="featured-title" data-act="info" data-id="${b.id}"><h1 class="${b.title.length>18?'long':''}">${h(b.title)}</h1>
   <span>${h(b.author)}</span></button>
   <div class="flex progress-label"><span>${h(chapter)}</span><b>${Math.round(p.percent)}%</b></div>
   <div class="meter"><i style="width:${p.percent}%"></i></div>
   <button class="primary" data-act="open" data-id="${b.id}">${icon('book',20)} Продолжить</button>
  </section>`
 }
 const other=library().filter(b=>b!==reading).slice(0,5)
 if(reading&&!other.length)return bar+feature+`<button class="option more-books" data-act="tab" data-id="search">${icon('search',19)} Найти ещё книгу</button>`
 return `${bar}
 ${feature}<div class="flex line-title"><h2>Моя полка</h2><button class="textlink" data-act="tab" data-id="library">Все ${icon('next',17)}</button></div>
 <div class="rows">${other.map(b=>row(b)).join('')||empty('На полке есть место','Добавьте файл или найдите книгу по названию.')}</div>
 ${!reading||!other.length?'<button class="primary" data-act="tab" data-id="search">Найти книгу</button>':''}`
}
export function collection(filter,sorted) {
 let items=library()
 if(filter==='Читаю') items=items.filter(b=>state.progress[b.id] && state.progress[b.id].percent<100)
 if(filter==='Позже') items=items.filter(b=>!state.progress[b.id])
 if(filter==='Прочитано') items=items.filter(b=>state.progress[b.id]?.percent===100)
 if(filter==='Скачано') items=items.filter(b=>downloads.has(b.id))
 if(sorted)items.sort((a,b)=>a.title.localeCompare(b.title,'ru'))
 return head('Библиотека',button('sort',sorted?'По дате добавления':'По названию','sort','',''+(sorted?'accent':''))+button('add','Добавить книгу','plus','','circle'))+
 `<div class="filters">${['Все','Читаю','Скачано','Позже','Прочитано'].map(s=>`<button data-act="filter" data-id="${s}" aria-pressed="${filter===s}">${s}</button>`).join('')}</div>
 <div class="rows">${items.map(b=>row(b)).join('')||(!state.library.length?empty('Здесь пока пусто','Добавьте книгу или перенесите свою библиотеку.')+'<button class="secondary transfer-empty" data-act="transfer">'+icon('transfer',19)+'Перенести библиотеку</button>':empty('Здесь пока пусто','Здесь появятся книги из выбранной категории.'))}</div>`
}
export function marks(){
 return head('Закладки')+ (state.bookmarks.map(m=>`<div class="row mark"><button class="row-open" data-act="mark" data-id="${m.id}">
 <span class="row-info"><b>${h(getBook(m.bookId)?.title)}</b><span>${m.locator?.unplaced?'Цитата':m.locator?.withoutPercent?'Закладка':(m.locator?.approx?'≈ ':'')+Math.round(m.percent)+'%'} · ${h(m.quote)}</span></span></button>${button('unmark','Удалить закладку','trash',m.id,'muted')}</div>`).join('') || empty('Закладок пока нет','Нажмите значок закладки во время чтения, чтобы вернуться к нужному месту.'))
}
export function detail(b,series=''){
 const inShelf=saved(b.id)
 const progress = state.progress[b.id]
 const kind=isList(b)?'Без файла':b.complete===false?'Фрагмент':downloads.has(b.id)?'На устройстве':isTorrent(b)?'Торрент':readable(b)?'Онлайн':'Карточка'
 const format=b.format&&!['tei','html'].includes(b.format)?b.format.toUpperCase():''
 return `<div class="detail">
 <div class="eyebrow">${h([labels[b.source]||b.source,kind,format].filter(Boolean).join(' · '))}</div>
 <h2>${h(b.title)}</h2>
 ${isScan(b)?'<p>Текст распознан со скана. Возможны опечатки.</p>':''}
 <p>${h([b.author,b.year,!inShelf&&languages[b.language]].filter(Boolean).join(' · '))}</p>
 ${!inShelf&&b.seeders>0?`<p>Раздают по данным трекера · ${h(b.seeders)}</p>`:''}
 ${series}
 ${isList(b)?`<p>${displayStatus(progress?.percent)} · В списке нет текста книги. Добавьте свой файл или найдите издание.</p>
   <button class="primary" data-act="transfer-attach" data-id="${h(b.id)}">${icon('file',19)} Добавить файл</button>
   <button class="secondary" data-act="lookup" data-id="${h(b.id)}">${icon('search',19)} Найти книгу</button>`:!readable(b)?`<p>Полный текст для скачивания недоступен.</p>`:`<button class="primary" data-act="${inShelf?'open':'download'}" data-id="${b.id}">${icon(inShelf?'book':'download',20)} ${progress?'Продолжить':inShelf?'Читать':'Скачать'}</button>`}
 ${inShelf&&readable(b)&&!downloads.has(b.id)?`<button class="secondary" data-act="download" data-id="${b.id}">${icon('download',19)} ${b.complete===false?'Скачать фрагмент':'Скачать'}</button>`:''}
 ${inShelf&&readable(b)&&b.source!=='file'?`<button class="option" data-act="export" data-id="${b.id}">${icon('file',19)} Сохранить в файл</button>`:''}
 ${inShelf&&readable(b)&&b.url?link(b.url,'Источник текста','option'):''}
 ${inShelf?`<button class="option edit-lang" data-act="language" data-id="${b.id}">Язык книги <span>${h(languages[b.language]||'Указать')} ${icon('right',16)}</span></button>`:''}
 ${inShelf?`<button class="option danger" data-act="remove" data-id="${b.id}">${icon('trash',19)} Убрать с полки</button>`:''}
 </div>`
}
