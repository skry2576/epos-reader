import test from 'node:test'
import assert from 'node:assert/strict'
import {fileForEdition} from '../server/archive-open.mjs'
import {providers} from '../server/global.mjs'
const record={key:'/books/OL63351960M',title:'Евгений Онегин',language:['rus'],ia:['evgeniionegin00push'],has_fulltext:true,ebook_access:'public'}
const metadata={identifier:record.ia[0],title:record.title,creator:'Александр Пушкин',mediatype:'texts',language:'rus'}
const files=[{name:'evgeniionegin00push_djvu.txt',size:'306218',format:'DjVuTXT'}]
test('Open Library limits selection to public Russian editions and uses the matching Archive file',async t=>{
 const calls=[]
 t.mock.method(globalThis,'fetch',async input=>{
  const url=new URL(input)
  calls.push(url)
  if(url.host==='archive.org')return Response.json({metadata,files})
  return Response.json({docs:[{key:'/works/OL444W',title:'Eugene Onegin',author_name:['Александр Пушкин'],ia:['other'],editions:{docs:[record]}}]})
 })
 const result=await providers.find(p=>p.id==='openlibrary').search('Евгений Онегин',AbortSignal.timeout(5000),'ru')
 assert.match(calls[0].searchParams.get('q'),/language:rus AND ebook_access:public/)
 assert.equal(calls[1].pathname,'/metadata/evgeniionegin00push')
 assert.equal(result[0].readUrl,'https://archive.org/download/evgeniionegin00push/evgeniionegin00push_djvu.txt')
 assert.equal(result[0].language,'ru')
 assert.equal(result[0].complete,true)
})
test('Borrow-only edition is not downloadable even when the parent work is public',async t=>{
 const fetcher=t.mock.method(globalThis,'fetch',async()=>Response.json({metadata,files}))
 for(const patch of [{ebook_access:'borrowable'},{ebook_access:'printdisabled'},{ebook_access:undefined},{ia:['..']},{language:['eng']},{has_fulltext:false}]){
   assert.equal(await fileForEdition({...record,...patch},'ru'),undefined)
 }
 assert.equal(fetcher.mock.callCount(),0)
})
test('Archive restrictions and a mismatched edition block download even with a public catalogue label',async t=>{
 const responses=[{metadata,files:[{...files[0],private:true}]},{metadata:{...metadata,language:'eng'},files},
 {metadata:{...metadata,'access-restricted-item':'true'},files},{metadata,files,lendingInfo:{is_lendable:true}}]
 t.mock.method(globalThis,'fetch',async()=>Response.json(responses.shift()))
 for(let i=0;i<4;i++)assert.equal(await fileForEdition(record,'ru'),undefined)
})
