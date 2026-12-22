import {$,button,h,clamp,icon,toast} from '../lib/ui.js'
import {state,progress,addMark,removeMark} from '../lib/store.js'
import {decoder} from '../lib/worker.js'
import {archive} from '../lib/zip.js'

async function renderSource({kind,file,images},signal){
 if(kind==='djvu'){
   const worker=decoder()
   signal.addEventListener('abort',worker.close,{once:true})
   await worker.run({mode:'djvu',file},signal)
   return async (page,canvas)=>{
     const image=await worker.run({mode:'page',page},signal)
     canvas.width=image.width;canvas.height=image.height
     canvas.getContext('2d').putImageData(image,0,0)
   }
 }
 if(kind==='cbz'){
   const get=archive(new Uint8Array(await file.arrayBuffer()),Infinity)
   return async (page,canvas)=>{
     const bytes=await get(images[page],20*1024*1024)
     const image=await createImageBitmap(new Blob([bytes]))
     try{
       const scale=Math.min(1,3200/Math.max(image.width,image.height))
       canvas.width=Math.max(1,Math.round(scale*image.width))
       canvas.height=Math.max(1,Math.round(scale*image.height))
       canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
     }finally{image.close()}
   }
 }
 const pdf=await import('/vendor/pdf.min.mjs')
 pdf.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.min.mjs'
 const data=new Uint8Array(await file.arrayBuffer())
 signal.throwIfAborted()
 const task=pdf.getDocument({data,useWasm:false,useWorkerFetch:false,disableFontFace:true,useSystemFonts:true,
   maxImageSize:24000000,verbosity:pdf.VerbosityLevel.ERRORS})
 signal.addEventListener('abort',()=>task.destroy().catch(()=>{}),{once:true})
 const doc=await task.promise
 return async (page,canvas)=>{
   const source=await doc.getPage(page+1)
   try{
     const view=source.getViewport({scale:1})
     const viewport=source.getViewport({scale:Math.min(2400/Math.max(view.width,view.height),3)})
     canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height)
     await source.render({canvasContext:canvas.getContext('2d'),viewport}).promise
   }finally{source.cleanup()}
 }
}
export function createPageReader(book,chapters,initial,finish){
 const section=chapters[0],pages=section.pages
 const screen=$('#screen')
 screen.classList.add('reading')
 screen.dataset.paper=state.settings.paper
 $('#main').innerHTML=`<div class="reader-top">
   ${button('back','Назад')}<button data-act="info" id="bookname" data-id="${book.id}">${h(book.title)}</button>
   ${button('pref','Уменьшить','minus','smaller')}${button('pref','Увеличить','plus','larger')}
   <button class="ib" data-act="pin" id="pin"></button>
 </div>
 <div class="reader-area scan"><div id="canvas-box"></div><div class="scan-status" role="status"></div></div>
 <footer class="reader-bottom">
   <div class="reader-progress"><input id="position" type="range" min="1" max="${pages}" aria-label="Позиция в книге"><output id="percent"></output></div>
   <div class="flex reader-end">${button('prev','Предыдущая страница','left')}<button data-act="chapters" aria-label="Перейти к странице">${icon('list',18)}<span id="chapter"></span></button>${button('next','Следующая страница','right')}</div>
 </footer>`
 const area=$('.scan'),box=$('#canvas-box'),status=$('.scan-status'),slider=$('#position')
 let page=0,zoom=1,mark,painting=false,target=-1,render,down
 const ctl=new AbortController()
 const locate=()=>({chapter:0,offset:page,percent:pages<=1?100:Math.round(page*100/(pages-1))})
 function pin(){
   mark=state.bookmarks.find(m=>!m.locator?.unplaced&&!m.locator?.pending&&m.bookId===book.id&&m.offset===page)
   const el=$('#pin')
   el.innerHTML=icon('pin',22,!!mark)
   el.setAttribute('aria-label',mark?'Убрать закладку':'Добавить закладку')
   el.setAttribute('aria-pressed',String(!!mark))
 }
 async function toggleMark(){
   if(mark){await removeMark(mark.id);toast('Закладка удалена')}
   else{await addMark(book.id,locate(),'Страница '+(page+1));toast('Закладка добавлена')}
   if(!ctl.signal.aborted)pin()
 }
 function scale(){
   const canvas=box.querySelector('canvas')
   if(!canvas)return
   const ratio=Math.min(area.clientWidth/canvas.width,area.clientHeight/canvas.height)
   canvas.style.width=Math.round(canvas.width*ratio*zoom)+'px'
   area.style.touchAction=zoom===1?'pan-y':'auto'
   $('[data-id="smaller"]').disabled=zoom<=1
   $('[data-id="larger"]').disabled=zoom>=4
 }
 function pref(key){
   zoom=clamp(zoom+(key==='larger'?.5:-.5),1,4)
   scale()
 }
 async function paint(){
   if(painting)return
   painting=true
   while(!ctl.signal.aborted&&target!==page){
     target=page
     status.textContent='Открываю страницу…'
     try{
       render??=await renderSource(section,ctl.signal)
       const canvas=document.createElement('canvas')
       canvas.setAttribute('aria-label','Страница '+(target+1))
       await render(target,canvas)
       if(ctl.signal.aborted||page!==target)continue
       box.replaceChildren(canvas)
       status.textContent=''
       scale()
       area.scrollTo(0,0)
     }catch(e){
       if(ctl.signal.aborted)break
       box.replaceChildren()
       status.textContent=/^[А-ЯЁ]/.test(e.message)?e.message:'Не удалось открыть страницу.'
     }
   }
   painting=false
 }
 function go(index){
   page=clamp(index,0,pages-1)
   const pct=locate().percent
   slider.value=page+1
   slider.style.setProperty('--pct',pct+'%')
   $('#chapter').textContent=(page+1)+' из '+pages
   $('#percent').textContent=pct+'%'
   $('[data-act="prev"]').disabled=page===0
   pin();progress(book.id,locate());paint()
 }
 function move(step){
   if(page+step>=pages)return finish()
   screen.classList.remove('focus')
   go(page+step)
 }
 slider.oninput=()=>{$('#chapter').textContent=slider.value+' из '+pages}
 slider.onchange=()=>go(Number(slider.value)-1)
 area.onpointerdown=e=>{if(e.isPrimary)down=e.clientX}
 area.onpointercancel=()=>{down=null}
 area.onpointerup=e=>{
   if(down==null||zoom>1||!e.isPrimary)return
   const dx=e.clientX-down
   down=null
   if(Math.abs(dx)>45)return move(dx<0?1:-1)
   if(Math.abs(dx)>10)return
   const x=(e.clientX-area.getBoundingClientRect().left)/area.clientWidth
   if(x<.25)move(-1)
   else if(x>.75)move(1)
   else screen.classList.toggle('focus')
 }
 const observer=new ResizeObserver(scale)
 observer.observe(area)
 function contents(){
   const rows=Array.from({length:pages},(_,i)=>`<button class="option ${page===i?'accent':''}" data-act="jump" data-id="${i}">Страница ${i+1}${i===page?icon('check',17):''}</button>`)
   return '<div class="toc">'+rows.join('')+'</div>'
 }
 go(initial?.offset||0)
 return {book,chapters,go,move,contents,pref,toggleMark,close(){
   ctl.abort();observer.disconnect();screen.classList.remove('reading','focus');delete screen.dataset.paper
 }}
}
