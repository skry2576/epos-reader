import test from 'node:test'
import assert from 'node:assert/strict'
import {rankBooks} from '../web/lib/rank.js'

const original={id:'official',source:'openlibrary',title:'Метро 2033',author:'Дмитрий Глуховский',language:'ru'}
const translit={...original,id:'ol',source:'openlibrary',author:'Dmitriĭ Glukhovskiĭ',popularity:46}
const cat={...original,id:'fl',source:'fantlab',language:undefined,popularity:100}
const english={...translit,id:'en',title:'Metro 2033',language:'en',popularity:600}
const sequel={...cat,id:'fl2',title:'Метро 2033. Ветвь',popularity:5000}
const other={...cat,id:'ol2',author:'Ольга Швецова',popularity:1}
const input=[translit,other,sequel,english,cat,original]
test('An empty search never shows catalogue results or saved books',()=>{
 for(const q of ['','   ','...'])assert.deepEqual(rankBooks(input,q,'ru','popular',false,new Set(['fl'])),[])
})
test('Russian original and alternative spelling group together, preserving real popularity and other authors',()=>{
 for(const q of ['Метро 2033','МЕТРО-2033','Метро2033','Metro 2033']){
   const results=rankBooks(input,q)
   assert.equal(results.length,3)
   assert.equal(results[0].b.id,'official')
   assert.deepEqual(results[0].versions.map(b=>b.id).sort(),['fl','official','ol'])
   assert.equal(results[0].votes,100)
 }
})
test('Language and sorting are independent. Exact matches still come before sequels',()=>{
 assert.deepEqual(rankBooks(input,'Metro 2033','en').map(g=>g.b.id),['en'])
 assert.deepEqual(rankBooks(input,'Метро 2033','ru','popular').map(g=>g.b.id),['official','ol2','fl2'])
 assert.equal(rankBooks(input,'Метро','ru','popular')[0].b.id,'fl2')
})
test('A downloadable version wins and filtering omits fragments and links',()=>{
 const full={...original,id:'full',source:'wiki',author:'Глуховский'}
 const part={...full,id:'part',complete:false}
 assert.equal(rankBooks([...input,part,full],'Метро')[0].b.id,'full')
 assert.deepEqual(rankBooks([...input,part,full],'Метро','ru','match',true).map(g=>g.b.id),['full'])
})
test('Surname-first credits merge, different initials stay separate',()=>{
 const list=['Березин, Владимир Сергеевич','Владимир Березин','Дмитрий Березин','Vladimir Berezin']
  .map((author,i)=>({...original,author,id:String(i)}))
 assert.deepEqual(rankBooks(list,'метро').map(g=>g.versions.length),[3,1])
})

test('verified torrent is the default, even if the direct EPUB arrives earlier, and local books stay first',()=>{
 const direct={...original,source:'publisher',id:'direct',readUrl:'/api/files/books/1',format:'epub'}
 const torrent={...direct,source:'rutor',id:'torrent',format:'fb2',readUrl:'/api/files/rutor/1'}
 for(const items of [[direct,torrent],[torrent,direct]]){
   assert.equal(rankBooks(items,'Метро')[0].b.id,'torrent')
   assert.equal(rankBooks(items,'Метро','ru','match',false,new Set(['direct']))[0].b.id,'direct')
 }
})
test('different credits for the same name and combining marks merge without mixing languages',()=>{
 const direct={...original,title:'Вишнёвый сад',author:'Антон Чехов',source:'wiki'}
 const torrent={...direct,id:'t',author:'Чехов Антон',title:'Вишневый сад',source:'booktracker',readUrl:'/api/files/booktracker/10'}
 const groups=rankBooks([direct,torrent,{...direct,language:'en',id:'other'}],direct.title,'all')
 assert.equal(groups.length,2)
 assert.equal(groups[0].versions.length,2)
 assert.equal(groups[0].b.id,'t')
})

test('a book on this device wins over another transcription and unrelated scans',()=>{
 const title='Преступление и наказание'
 const list=['Фёдор Достоевский','Fiodor Dostoievski','Fyodor Dostoyevsky','Другой Автор']
   .map((author,i)=>({id:String(i),author,title,language:'ru',source:i?'iatorrent':'rsd',
      readUrl:'https://example.org/'+i,complete:true}))
 for(const books of [list,[...list].reverse()]){
   const groups=rankBooks(books,title,'ru','match',false,new Set(['0']))
   assert.equal(groups.length,2)
   assert.equal(groups[0].b.author,'Фёдор Достоевский')
   assert.equal(groups[0].versions.length,3)
 }
})
