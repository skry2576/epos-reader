import {$,button,h,clamp,icon,toast} from '../lib/ui.js'
import {state,savePrefs,progress,addMark,removeMark} from '../lib/store.js'
import {bookPagination,countColumns} from '../lib/pagination.js'
import {createPageReader} from './pages.js'

function renderSection(article,section,segments){
 const heading=document.createElement('h2')
 heading.textContent=section.title
 article.replaceChildren(heading)
 let at=0
 for(const str of section.paragraphs){
   const p=document.createElement('p')
   if(str.includes('\n'))p.className='verse'
   p.textContent=str||' '
   article.append(p)
   if(segments)segments.push({node:p.firstChild,at,length:p.firstChild.length})
   at+=str.length+1
 }
}

export function createReader(book,chapters,initial,finish){
 if(chapters[0].kind)return createPageReader(book,chapters,initial,finish)
 const settings=state.settings
 const positions=[0]
 for(const c of chapters)positions.push(positions.at(-1)+c.paragraphs.join('\n').length+1)
 const total=positions.at(-1)
 const screen=$('#screen')
 screen.classList.add('reading')
 $('#main').innerHTML=`<div class="reader-top">
  ${button('back','Назад')}<button data-act="info" id="bookname" data-id="${book.id}">${h(book.title)}</button>
  <button class="ib" data-act="type" aria-label="Настройки чтения">Аа</button><button class="ib" data-act="pin" id="pin"></button>
 </div>
 <div class="reader-area">
  <article id="page" class="reader-page"></article>
  <div class="page-measure" aria-hidden="true" inert><article class="reader-page"></article></div>
 </div>
 <footer class="reader-bottom">
  <div class="reader-progress"><output id="page-count" aria-label="Страница"></output><input id="position" type="range" min="1" max="1" aria-label="Позиция в книге"><output id="percent"></output></div>
  <div class="flex reader-end">${button('prev','Предыдущая страница','left')}<button data-act="chapters" aria-label="Оглавление">${icon('list',18)}<span id="chapter"></span></button>${button('next','Следующая страница','right')}</div>
 </footer>`
 const article=$('#page'), area=$('.reader-area'),slider=$('#position')
 const probe=$('.page-measure article'),counterLabel=$('#page-count'),percentage=$('#percent')
 let chapter=clamp(initial?.chapter||0,0,chapters.length-1),offset=initial?.offset||0,page=0,step=0,pages=0,mark,text,segments
 let closed=false,width,gap,seeking=false
 const pagination=bookPagination(chapters.length,i=>{
   renderSection(probe,chapters[i])
   const count=countColumns(width,probe.scrollWidth,gap)
   probe.replaceChildren()
   return count
 },updateProgress)
 function build(){
   const section=chapters[chapter]
   text=section.paragraphs.join('\n')
   segments=[]
   renderSection(article,section,segments)
   $('#chapter').textContent=section.title
 }
 function pageAt(index) {
   if(index<=0)return 0
   const s=segments.findLast(x=>x.at<=index)||segments[0]
   const i=clamp(index-s.at,0,s.length-1)
   const r=new Range()
   r.setStart(s.node,i); r.setEnd(s.node,i+1)
   const x=r.getBoundingClientRect().left-article.getBoundingClientRect().left
   return clamp(Math.floor((x+2)/step),0,pages-1)
 }
 function firstChar(n){
   if(n<=0)return 0
   if(n>=pages)return text.length
   let lo=0,hi=text.length
   while(lo<hi){
     const mid=Math.floor((lo+hi)/2)
     if(pageAt(mid)<n)lo=mid+1
     else hi=mid
   }
   return lo
 }
 function percent(){
  return chapter===chapters.length-1 && page===pages-1?100:Math.min(99,Math.round(100*(positions[chapter]+offset)/total))
 }
 function locate(){return {chapter,offset,percent:percent()}}
 function displayPosition(number,pct,count){
   const label=number==null?'Считаю…':number+' из '+(count||'…')
   if(counterLabel.textContent!==label)counterLabel.textContent=label
   const preview=$('#pref-page-count')
   if(preview&&preview.textContent!==label)preview.textContent=label
   slider.setAttribute('aria-valuetext',count?'Страница '+label:pct+'%')
   slider.style.setProperty('--pct',(count>1?(number-1)*100/(count-1):pct)+'%')
   percentage.textContent=pct+'%'
 }
 function updateProgress(){
   if(seeking)return
   const count=pagination.total,pct=percent()
   const number=pagination.number(chapter,page)
   // Use the original text-based range until every chapter has been measured.
   slider.min=count?1:0
   slider.max=count||1000
   slider.disabled=count===1
   slider.value=count?number:pct*10
   counterLabel.style.minWidth=count?`calc(${String(count).length*2}ch + 2em)`:''
   displayPosition(number,pct,count)
 }
 function updatePin(){
   const start=firstChar(page), end=firstChar(page+1)
   mark=state.bookmarks.find(m=>!m.locator?.unplaced&&!m.locator?.pending&&m.bookId===book.id&&m.chapter===chapter&&m.offset>=start&&m.offset<end)
   const el=$('#pin')
   el.setAttribute('aria-label',mark?'Убрать закладку':'Добавить закладку')
   el.setAttribute('aria-pressed',String(!!mark))
   el.innerHTML=icon('pin',22,!!mark)
 }
 function show(n,remember=true){
   seeking=false
   page=clamp(n,0,pages-1)
   article.style.transform=`translateX(${-page*step}px)`
   if(remember) offset=firstChar(page)
   updateProgress()
   $('[data-act="prev"]').disabled=chapter===0&&page===0
   updatePin()
   if(remember) progress(book.id,locate())
 }
 function layout(target,remember=false){
   if(closed)return
   screen.dataset.paper=settings.paper
   Object.assign(area.style,{fontFamily:settings.font==='sans'?'var(--ui)':'var(--literary)',fontSize:settings.size+'px',lineHeight:settings.spacing})
   const rect=article.getBoundingClientRect()
   if(!rect.width||!rect.height)return
   const style=getComputedStyle(article)
   width=rect.width
   gap=parseFloat(style.columnGap)
   step=width+gap
   pages=countColumns(width,article.scrollWidth,gap)
   pagination.setLayout([width,rect.height,gap,style.fontFamily,style.fontSize,style.lineHeight].join('|'),chapter,pages)
   offset=clamp(offset,0,Math.max(0,text.length-1))
   show(target??pageAt(offset),remember)
 }
 function go(c,target=0,at=0){
   c=clamp(c,0,chapters.length-1)
   if(chapter!==c){chapter=c;build()}
   offset=at
   layout(target,true)
 }
 function move(dir){
   if(page+dir>=0&&page+dir<pages)show(page+dir)
   else if(dir>0&&chapter+1===chapters.length)finish()
   else if(chapter+dir>=0)go(chapter+dir,dir>0?0:Number.MAX_SAFE_INTEGER)
   screen.classList.remove('focus')
 }
 const choice=(key,list)=>`<div class="choices">${Object.entries(list).map(([v,name])=>`<button class="${v}" data-act="pref" data-id="${key}:${v}" aria-pressed="${settings[key]===v}">${name}</button>`).join('')}</div>`
 const counter=(label,key)=>`<div class="text-option"><span>${label}</span><div>${button('pref','Уменьшить · '+label,'minus',key+':-1')}<b>${settings[key]}</b>${button('pref','Увеличить · '+label,'plus',key+':1')}</div></div>`
 function preferences(){
   return choice('paper',{white:'Светлая',sepia:'Сепия',dark:'Тёмная'})+choice('font',{serif:'С засечками',sans:'Без засечек'})+
     counter('Кегль','size')+counter('Интервал','spacing')+
     `<div class="page-preview"><span>Страница</span><output id="pref-page-count">${counterLabel.textContent}</output></div>`
 }
 function pref(command){
  const [key,val]=command.split(':')
  const value=key==='size'?clamp(settings.size+Number(val),15,28):key==='spacing'?clamp(Math.round((settings.spacing+Number(val)*.1)*100)/100,1.3,2):val
  savePrefs({[key]:value})
  layout()
 }
 function contents(){return `<div class="toc">${chapters.map((c,i)=>`<button class="option ${i===chapter?'accent':''}" data-act="jump" data-id="${i}">${h(c.title)}${i===chapter?icon('check',17):''}</button>`).join('')}</div>`}
 async function toggleMark(){
  if(mark){await removeMark(mark.id);toast('Закладка удалена')}
  else{await addMark(book.id,locate(),text.slice(offset,offset+125).replace(/\s+/g,' ').trim());toast('Закладка добавлена')}
  if(!closed)updatePin()
 }
 slider.oninput=()=>{
   seeking=true
   const n=Number(slider.value)
   if(slider.min==='0')displayPosition(null,Math.round(n/10),0)
   else if(pagination.total>1)displayPosition(n,Math.round(100*(n-1)/(pagination.total-1)),pagination.total)
 }
 slider.onchange=()=>{
   seeking=false
   if(slider.min==='0'){
     const at=Math.floor(total*Number(slider.value)/1000)
     const i=Math.min(chapters.length-1,positions.findLastIndex(x=>x<=at))
     return go(i,null,at-positions[i])
   }
   const target=pagination.locate(Number(slider.value))
   if(!target)return updateProgress()
   if(target.chapter===chapter)show(target.page)
   else go(target.chapter,target.page)
 }
 slider.onpointercancel=slider.onblur=()=>{
   if(seeking){seeking=false;updateProgress()}
 }
 let down,last=0
 area.onpointerdown=e=>{if(e.isPrimary)down={x:e.clientX,y:e.clientY,at:Date.now()}}
 area.onpointercancel=()=>{down=null}
 area.onpointerup=e=>{
   if(!down||!e.isPrimary||e.button!==0)return
   const {x,y,at}=down;down=null
   if(!getSelection().isCollapsed||Date.now()-at>800)return
   const dx=e.clientX-x
   if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(e.clientY-y))return move(dx<0?1:-1)
   if(Math.abs(dx)>10||Math.abs(e.clientY-y)>12)return
   const part=(e.clientX-area.getBoundingClientRect().left)/area.clientWidth
   if(part<.28)move(-1)
   else if(part>.72)move(1)
   else screen.classList.toggle('focus')
 }
 area.onwheel=e=>{
   e.preventDefault()
   if(Math.abs(e.deltaY)>6&&Date.now()-last>325){last=Date.now();move(Math.sign(e.deltaY))}
 }
 function fontsChanged(){
   pagination.reset()
   layout()
 }
 const observer=new ResizeObserver(()=>layout())
 observer.observe(area)
 document.fonts.addEventListener('loadingdone',fontsChanged)
 build()
 layout()
 progress(book.id,locate())
 return {move,go,contents,pref,preferences,toggleMark,book,chapters,
  close(){
    closed=true
    observer.disconnect()
    document.fonts.removeEventListener('loadingdone',fontsChanged)
    pagination.reset()
    screen.classList.remove('reading','focus')
    delete screen.dataset.paper
  }}
}
