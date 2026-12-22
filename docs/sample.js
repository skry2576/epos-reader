// The sample stays in this tab. It needs no backend or storage.
const byId=id=>document.getElementById(id)
const reader=byId('reader'), chapter=byId('chapter'), frame=byId('window')
const slider=byId('seek'), mark=byId('mark')
const gap=parseFloat(getComputedStyle(chapter).columnGap)
const segments=[]
let length=0, total=1, page=0, step=1, anchor=0, pin=null, size=17
for(const item of chapter.children){
  const node=item.firstChild
  segments.push({node,at:length})
  length+=node.length
}

// Keep the same passage in view when the type size or screen width changes.
function pageOf(offset){
  if(!offset)return 0
  const part=segments.findLast(s=>s.at<=offset)
  const i=Math.min(part.node.length-1,offset-part.at)
  const range=document.createRange()
  range.setStart(part.node,i)
  range.setEnd(part.node,i+1)
  const x=range.getBoundingClientRect().left-chapter.getBoundingClientRect().left
  return Math.max(0,Math.min(total-1,Math.floor((x+1)/step)))
}
function startOf(n){
  if(n<=0)return 0
  let low=0,high=length-1
  while(low<high){
    const middle=(low+high)>>1
    if(pageOf(middle)<n)low=middle+1
    else high=middle
  }
  return low
}
function show(n,move=true){
  page=Math.min(total-1,Math.max(0,n))
  if(move)anchor=startOf(page)
  chapter.style.transform='translateX('+(-step*page)+'px)'
  const label=(page+1)+' из '+total
  byId('count').textContent=label
  slider.max=total
  slider.value=page+1
  slider.setAttribute('aria-valuetext','Страница '+label)
  byId('prev').disabled=page===0
  byId('next').disabled=page===total-1
  byId('size').textContent=size
  byId('smaller').disabled=size<=13
  byId('larger').disabled=size>=25
  const here=pin!==null&&pageOf(pin)===page
  mark.setAttribute('aria-pressed',String(here))
  mark.title=here?'Снять закладку':'Заложить страницу'
  byId('return').hidden=pin===null||here
}
function layout(){
  chapter.style.fontSize=size+'px'
  const width=chapter.getBoundingClientRect().width
  if(!width)return
  step=width+gap
  total=Math.max(1,Math.round((chapter.scrollWidth+gap)/step))
  show(pageOf(anchor),false)
}
byId('prev').onclick=()=>show(page-1)
byId('next').onclick=()=>show(page+1)
byId('smaller').onclick=()=>{size=Math.max(13,size-2);layout()}
byId('larger').onclick=()=>{size=Math.min(25,size+2);layout()}
slider.oninput=()=>show(Number(slider.value)-1)
byId('theme').onclick=event=>{
  const night=reader.classList.toggle('night')
  event.currentTarget.setAttribute('aria-pressed',String(night))
  event.currentTarget.querySelector('use').setAttribute('href',night?'#sun':'#moon')
}
mark.onclick=()=>{
  pin=mark.getAttribute('aria-pressed')==='true'?null:anchor
  show(page,false)
}
byId('return').onclick=()=>{
  if(pin===null)return
  anchor=pin
  show(pageOf(pin),false)
  mark.focus({preventScroll:true})
}
reader.addEventListener('keydown',event=>{
  if(event.target===slider||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey)return
  if(event.key==='ArrowRight'||event.key==='ArrowLeft'){
    event.preventDefault()
    show(page+(event.key==='ArrowRight'?1:-1))
  }
})
let touch
frame.onpointerdown=e=>{
  if(e.isPrimary&&e.pointerType!=='mouse')touch={x:e.clientX,y:e.clientY}
}
frame.onpointercancel=()=>{touch=null}
frame.onpointerup=e=>{
  if(!e.isPrimary||!touch)return
  const x=e.clientX-touch.x,y=e.clientY-touch.y
  touch=null
  if(Math.abs(x)>38&&Math.abs(x)>Math.abs(y)*1.4&&getSelection().isCollapsed)
    show(page+(x<0?1:-1))
}
layout()
document.fonts.ready.then(layout)
new ResizeObserver(layout).observe(frame)
