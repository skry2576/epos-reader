// Run manually when preparing a release. Keep only public catalogue metadata,
// never user names, posts, magnet links, cookies, books or .torrent files.
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import {gzipSync} from 'node:zlib'
import {forums,readList,forumHTML,topicURL} from '../server/forum-index.mjs'
import {forumRow,matchKey,contents} from '../server/forum-books.mjs'
import {authorMagnet} from '../server/booktracker.mjs'
const root=new URL('../var/trackers/',import.meta.url)
const out=new URL('../server/forum-snapshot.json.gz',import.meta.url)
const fetching=process.argv.includes('--fetch'),bundle=process.argv.includes('--build')
const detail=process.argv.includes('--contents')
const caps={nnm:485,booktracker:545,ddgroup:60}
const selected=process.argv.filter(x=>x.startsWith('--source=')).map(x=>x.slice(9))
if(selected.some(s=>!Object.hasOwn(forums,s))||selected.length&&bundle)throw Error('Invalid selection for a catalogue build.')
if(!fetching&&!bundle&&!detail)throw Error('Use --fetch for headings, --contents for public book lists, --build for packaging.')
await mkdir(root,{recursive:true})
const dir=new URL('contents/',root)
await mkdir(dir,{recursive:true})
// Index the names inside popular public collections without shipping their
// source HTML. A name only selects a candidate, never authorizes a download.
async function addContents(source,records){
 if(source==='nnm'||!bundle&&!detail)return
 const many=records.filter(r=>r[7]&&/\b(?:fb2|epub|mobi|rtf)\b/i.test(r[1]))
 const weight=([,label,seeders])=>{
   const count=Number(label.match(/(\d{1,4})\s+(?:книг|произведен)/iu)?.[1]||10)
   return Math.min(100,seeders)*Math.min(16,Math.sqrt(count))
 }
 many.sort((a,b)=>weight(b)-weight(a))
 const selected=many.slice(0,source==='ddgroup'?90:320)
 let found=0,pages=0,errors=0,hold=0
 for(const entry of selected){
   const [topic,label,seeders,section,start]=entry
   const path=new URL(source+'-'+topic+'.json',dir)
   let cache
   try{cache=JSON.parse(await readFile(path,'utf8'))}catch{}
   if(cache?.label!==label)cache=undefined
   if(detail&&(!cache||cache.time<Date.now()-7*24*3600000)){
     if(hold>Date.now())await delay(hold-Date.now())
     try{
       const html=await forumHTML(source,topicURL(source,topic),AbortSignal.timeout(12000))
       if(source==='booktracker')authorMagnet(html,String(topic))
       const items=contents(html,forumRow(source,{topic,label,seeders,section,start}))
       const titles=[...new Set(items.map(t=>matchKey(t.title)).filter(t=>t.length>=3&&t.length<=150))]
       cache={label,time:Date.now(),titles}
       await writeFile(path,JSON.stringify(cache))
       errors=0
     }catch(e){
       console.warn(source,topic,e.status||'',e.message)
       if([401,403,429,503].includes(e.status)||++errors>=4)break
     }
     hold=Date.now()+forums[source].delay
   }
   if(!cache?.titles.length)continue
   const inside='\n'+cache.titles.join('\n')+'\n'
   entry.push(inside)
   found+=cache.titles.length
   if(++pages%35===0)console.log('list',source,pages,found)
 }
 console.log('inside',source,pages,found)
}
async function collect(source){
 const queue=forums[source].sections.map(section=>[section,0])
 const releases=new Map()
 let failures=0,pages=0,next=0,errors=0
 const counts={}
 while(queue.length&&pages<caps[source]){
   const [section,start]=queue.shift()
   const url=new URL(source+'-'+section+'-'+start+'.json',root)
   let page
   try{page=JSON.parse(await readFile(url,'utf8'))}catch{}
   if(fetching&&(!page||page.time<Date.now()-24*3600000)){
     if(next>Date.now())await delay(next-Date.now())
     try{
       const result=await readList(source,section,start,AbortSignal.timeout(12500))
       page={time:Date.now(),next:result.next,rows:result.rows.map(({topic,label,seeders})=>[+topic,label,seeders])}
       await writeFile(url,JSON.stringify(page))
       failures=0
     }catch(e){
       errors++;failures++
       console.warn(source,section,start,e.status||'',e.message)
       if([401,403,429,503].includes(e.status)||failures>=3)break
     }
     next=Date.now()+forums[source].delay
   }
   if(!page)continue
   if(page.next&&start<50000)queue.push([section,start+50])
   for(const [topic,title,seeders] of page.rows)if(!releases.has(topic)){
     const info=forumRow(source,{topic,label:title,seeders,section,start})
     if(!info||source==='nnm'&&info.collection)continue
     releases.set(topic,[topic,title,seeders,section,start,matchKey(info.title),matchKey(info.author),Number(info.collection)])
     counts[section]=(counts[section]||0)+1
   }
   if(++pages%20===0)console.log(source,pages,releases.size)
 }
 console.log(source,JSON.stringify({pages,errors,records:releases.size,counts}))
 if(bundle&&(errors>0||!releases.size))throw Error('Inspect catalogue errors before publishing '+source)
 const entries=[...releases.values()]
 await addContents(source,entries)
 return [source,entries]
}
const records=Object.fromEntries(await Promise.all((selected.length?selected:Object.keys(forums)).map(collect)))
if(bundle){
 const bytes=gzipSync(JSON.stringify({version:1,records}),{level:9})
 await writeFile(new URL(out.href+'.tmp'),bytes)
 await rename(new URL(out.href+'.tmp'),out)
 console.log('Saved',bytes.length,'bytes')
}
