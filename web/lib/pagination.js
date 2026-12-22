// Chapters start on a new screen. Keep page numbers local to this layout,
// never in the saved reading position (chapter + character offset).
export function countColumns(width,scrollWidth,gap){
 return Math.max(1,Math.round((scrollWidth+gap)/(width+gap)))
}

export function bookPagination(length,measure,changed,timers=globalThis){
 const cache=new Map()
 let entry,timer=null,visible=0

 function cancel(){
   if(timer!==null)timers.clearTimeout(timer)
   timer=null
 }
 function advance(){
   const {counts,starts}=entry
   while(starts.length<=length){
     const count=counts[starts.length-1]
     if(!count)break
     starts.push(starts.at(-1)+count)
   }
   if(starts.length>length)cancel()
   // Yield to input between batches. Slow display refresh should not throttle
   // the entire book to a single chapter per frame.
   else if(timer===null)timer=timers.setTimeout(batch,0)
 }
 function batch(){
   timer=null
   const until=performance.now()+7
   const {counts,starts}=entry
   const known=starts.length>visible
   let i=starts.length-1
   do{
     if(!counts[i])counts[i]=measure(i)
     i++
   }while(i<length&&performance.now()<until)
   advance()
   if(starts.length>length||(!known&&starts.length>visible))changed()
 }
 function setLayout(key,chapter,pages){
   visible=chapter
   if(entry?.key!==key){
     cancel()
     entry=cache.get(key)||{key,counts:[],starts:[1]}
     cache.delete(key)
     cache.set(key,entry)
     if(cache.size>4)cache.delete(cache.keys().next().value)
   }
   // The visible chapter is already laid out. Its real width is authoritative.
   if(entry.counts[chapter]!==pages){
     entry.counts[chapter]=pages
     entry.starts.length=Math.min(entry.starts.length,chapter+1)
   }
   advance()
 }
 function reset(){
   cancel()
   entry=null
   cache.clear()
 }
 return {
   setLayout,reset,
   get total(){return (entry?.starts[length]??1)-1},
   number(chapter,page){
     const first=entry?.starts[chapter]
     return first==null?null:first+page
   },
   locate(number){
     const starts=entry?.starts
     if(!starts?.[length]||!Number.isInteger(number)||number<1||number>=starts[length])return null
     const chapter=starts.findLastIndex(first=>first<=number)
     return {chapter,page:number-starts[chapter]}
   }
 }
}
