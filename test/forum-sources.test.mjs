import test from 'node:test'
import assert from 'node:assert/strict'
import bencode from 'bencode'
import {parseList,topicURL,pageURL,forums} from '../server/forum-index.mjs'
import {forumRow,forumCandidates,matchKey,contents,editions,selectFile} from '../server/forum-books.mjs'
import {forumIndex,forumProvider,ddMagnet,nnmMagnet} from '../server/forum-source.mjs'
import {publicMagnetPeers,parsePeerReply} from '../server/public-magnet.mjs'
import {discover} from '../server/peers.mjs'
import {providers,createSearch} from '../server/search.mjs'
import {rankBooks,isTorrent} from '../web/lib/rank.js'
import {searchKey} from '../web/lib/search-text.js'

const hash='f5'.repeat(20)
const key='magnet:?xt=urn:btih:'+hash
const dd='http://ddgroupclub.win/bt/announce.php?uk='
const author='Арсений Иванов',title='Река без имени'
const heading=author+' | '+title+' (2020) [FB2, EPUB]'
const ctrl=()=>AbortSignal.timeout(3500)
const row=(label=heading,source='nnm',topic='421')=>forumRow(source,{topic,label,seeders:4,section:forums[source].sections[0]})
const indexed=(r,inside)=>({...r,inside,titleKey:matchKey(r.title),authorKey:matchKey(r.author)})
const page=(label=heading)=>'<a class="maintitle" href="viewtopic.php?t=421">'+label+'</a><a href="download.php?id=321" rel="nofollow">Скачать</a><br>'+
 '<a rel="nofollow" href="'+key+'" title="Примагнититься"><img></a>'
const ddRow=(label=heading,topic='421',seeders=2)=>'<tr><td><a href="./viewtopic.php?t='+topic+'" class="torTopic"><b>'+label+'</b></a>'+
 '<a href="'+key+'&amp;tr='+encodeURIComponent(dd)+'">MAGNET</a></td><td class="seedmed"><b>'+seeders+'</b></td></tr>'
const files=(...list)=>({private:false,trackers:[],seeds:[],books:list.map((name,index)=>({name,index,size:4000}))})

test('После задержки при открытии каталога запрос можно повторить без кэширования ложного нуля',async t=>{
 let now=Date.now(),cold=true,reads=0
 t.mock.method(Date,'now',()=>now)
 const p=forumProvider('nnm',{interval:0,
   async index(){
     if(cold){now+=21500;cold=false}
     return [indexed(row())]
   },
   async read(){reads++;return page()}
 })
 const search=createSearch([p])
 const [slow]=await search.run(title)
 assert.equal(slow.ok,false)
 assert.equal(reads,0)
 const [retry]=await search.run(title)
 assert.equal(retry.ok,true)
 assert.equal(retry.books[0].title,title)
 assert.equal(reads,1)
})

test('six distinct torrent adapters lead default search and contain local catalogues',async()=>{
 const all=createSearch().sources
 assert.equal(all.filter(s=>s.torrent&&s.downloads).length,6)
 assert.equal(new Set(all.map(s=>s.id)).size,23)
 assert.ok(providers.slice(0,6).every(p=>p.torrent))
 for(const name of Object.keys(forums)){
   assert.ok(isTorrent({source:name}))
   const rows=await forumIndex(name)
   assert.ok(rows.length>50)
   assert.equal(new Set(rows.map(r=>r.topic)).size,rows.length)
   for(const r of rows){
     assert.ok(r.seeders>0&&r.titleKey&&r.label&&!/(?:https?:\/\/|magnet:\?)/i.test(r.label))
     assert.ok(forums[name].sections.includes(r.section))
   }
 }
})
test('public list excludes unseeded, non-books and unknown sources, preserving paging and the topic binding',()=>{
 const headingTag='<title>Раздел :: ddgroupclub.win</title>'
 const response=parseList(headingTag+ddRow()+ddRow(heading,'422',0)+ddRow('Роман [MP3]','423')+
   '<a href="viewforum.php?f=487&amp;start=50">2</a>','ddgroup',487)
 assert.equal(response.rows.length,1)
 assert.equal(response.next,true)
 assert.equal(response.rows[0].topic,'421')
 assert.deepEqual(ddMagnet(response.rows[0].magnet),{hash,trackers:[],publicMagnet:true})
 assert.deepEqual(parseList(headingTag+'There are no posts in this forum.','ddgroup',487).rows,[])
 assert.throws(()=>parseList('<title>Welcome</title>'+ddRow(),'ddgroup',487))
 assert.throws(()=>pageURL('ddgroup',-1))
 assert.throws(()=>topicURL('nnm','21&u=123'))
 assert.throws(()=>ddMagnet(key+'&tr='+encodeURIComponent(dd+'private')))
 assert.throws(()=>ddMagnet(key+'&tr='+encodeURIComponent('http://127.0.0.1/announce')))
})
test('Russian metadata respects format, language, years, approximate title, transliteration and separate numbers',()=>{
 assert.equal(searchKey('S.T.A.L.K.E.R. Сквозь Зоны'),'stalker сквозь зоны')
 assert.equal(searchKey('М. И. Р. А. Часть 3'),'мира часть 3')
 assert.equal(searchKey('A.B.C.D.Origins'),'abcd origins')
 const r=row()
 assert.deepEqual([r.author,r.title,r.year,r.format],[author,title,'2020','epub'])
 for(const t of ['Аудиокнига [MP3, FB2]','Отрывок [FB2]','Море (2020) [EPUB, ENG]','Книга [PDF] на украинском языке'])assert.equal(row(t),undefined)
 const records=[r,row('Владимир Ветров | Первая мировая война (2024) [FB2]'),row('Шум 2034 (2012) [FB2]')].map(r=>indexed(r))
 for(const t of ['река имени','иванов река','имени река','reka imeni','река имнеи'])assert.equal(forumCandidates(records,t)[0]?.title,title)
 assert.equal(forumCandidates(records,'война и мир').length,0)
 assert.equal(forumCandidates(records,'шум 2033').length,0)
 assert.equal(forumCandidates(records,'шум 2034').length,1)
 const collection=indexed(row('Иван Сомов | Собрание сочинений [8 книг] [FB2]'),'\nivanov 04 reka bez imeni\n')
 assert.equal(forumCandidates([collection],'Река без имени').length,1)
})
test('an archive, unbound magnet or a magnet supplied by a reply cannot substitute for the topic attachment',()=>{
 assert.deepEqual(nnmMagnet(page(),row()),{hash,trackers:[],publicMagnet:true})
 assert.throws(()=>nnmMagnet(page().replace('t=421','t=420'),row()))
 assert.throws(()=>nnmMagnet(page('Другой текст'),row()))
 assert.throws(()=>nnmMagnet(page().replace('download.php','instead.php'),row()))
 assert.throws(()=>nnmMagnet(page().replace(hash,hash+'&tr=http://example.org'),row()))
 assert.throws(()=>nnmMagnet(page()+'<b>Рассказы.zip.torrent</b>',row()))
})
test('no peers at search time, no peer GET or guessed key, one explicit POST selects the book',async()=>{
 const r=row()
 let invited=0,reads=0,saved=0
 const p=forumProvider('nnm',{interval:0,index:async()=>[indexed(r)],
   read:async(s,url)=>{assert.equal(s,'nnm');assert.equal(url,r.url);reads++;return page()},
   magnet:async(id,trackers,signal,fn,options)=>{
     invited++;assert.equal(id,hash);assert.deepEqual(trackers,[]);assert.equal(options.publicMagnet,true)
     return fn(files('Река без имени.fb2','Река без имени.epub'))
   },fetchBook(torrent,i,signal,ok){assert.equal(ok,true);saved++;return i}})
 assert.deepEqual(await p.search(title,ctrl(),'en'),[])
 assert.deepEqual(await p.search('Другой запрос',ctrl(),'ru'),[])
 assert.equal(reads,0)
 const [book]=await p.search(title,ctrl(),'ru')
 assert.equal(book.title,title)
 assert.ok(!JSON.stringify(book).includes(hash))
 assert.deepEqual(await p.search(title,ctrl(),'all'),[book])
 assert.equal(reads,1)
 const id=book.readUrl.split('/').slice(4).join('/')
 await assert.rejects(p.download(id,ctrl(),false),/локальный/)
 await assert.rejects(p.download(id+'2',ctrl(),true),{code:'EXPIRED_EDITION'})
 assert.equal(invited,0)
 assert.equal(await p.download(id,ctrl(),true),1)
 assert.deepEqual([invited,saved],[1,1])
 const stopped=AbortSignal.abort()
 await assert.rejects(p.search(title,stopped,'ru'),{name:'AbortError'})
})
test('a local contents hit is checked live, page shifts are resolved and only the chosen book is read',async()=>{
 const label='Арсений Иванов - Собрание сочинений [32 книги] (2021) FB2'
 const r=row(label,'ddgroup')
 let requests=0,transfer=0
 const p=forumProvider('ddgroup',{index:async()=>[indexed(r,'\n'+matchKey(title)+'\n')],interval:0,
   async read(source,url){
     requests++
     if(url===r.url)return '<div class="post_body"><div class="sp-body" title="Список книг"><br>01. Снег.fb2<br>02. Река без имени.fb2<br></div></div>'
     const head='<title>Книги :: DDGroupClub</title>'
     return url.endsWith('start=50')?head+ddRow(label):head+ddRow(heading,'504')+'<a href="viewforum.php?f=487&start=50">'
   },
   magnet:async(hash,trackers,signal,fn,options)=>{transfer++;assert.deepEqual(trackers,[]);assert.ok(options.publicMagnet);return fn(files('Снег.fb2','02. Река без имени.fb2'))},
   fetchBook:async(torrent,i)=>i})
 const result=await p.search(title,ctrl())
 assert.equal(requests,3)
 assert.equal(result.length,1)
 assert.equal(result[0].title,title)
 assert.equal(transfer,0)
 assert.equal(await p.download(result[0].readUrl.split('/').slice(4).join('/'),ctrl(),true),1)
 assert.equal(transfer,1)
})
test('only consecutive structured continuations from the uploader extend an anthology, never other posts or prose',()=>{
 const r=row('Арсений Иванов - Сборник произведений (4 книги) [2017-2020, FB2]','booktracker')
 const item=(n,t)=>'<div class="sp-body" title="'+n+'.'+t+' ('+n+' книга серии)"><div></div>Автор: '+author+'<div></div>Год выпуска:2018<div></div>Описание: Говорят о другой книге.</div>'
 const post=(u,body)=>'<p class="nick">'+u+'</p><div class="post_body">'+body+'<!--/post_body-->'
 const html=post('someone',item(1,'Полет'))+post('someone',item(2,title)+item(3,'Снова в пути'))+
    post('other',item(4,'Один')+item(5,'Подмена'))+post('someone',item(6,'Тоже комментарий'))
 const items=contents(html,r)
 assert.deepEqual(items.map(f=>f.title),['Полет',title,'Снова в пути'])
 const hits=editions(r,items,title)
 assert.equal(hits.length,1)
 assert.equal(hits[0].year,'2018')
 assert.equal(editions(r,items,'другая книга').length,0)
 assert.equal(selectFile(files('Снова в пути.fb2','Иванов - 2. Река без имени.fb2'),r,hits[0]).index,1)
 assert.throws(()=>selectFile(files('Снег.fb2'),r,hits[0]))
 assert.throws(()=>selectFile(files('Другое - Река без имени.fb2','Какое-то - Река без имени.fb2'),r,hits[0]))
 assert.throws(()=>selectFile(files('Избранное - Андрей Петров/Река без имени.fb2'),r,hits[0]))
 assert.equal(selectFile(files('Цикл - Андрей Петров/Река без имени.fb2','Сборник - Арсений Иванов/Река без имени.fb2'),r,hits[0]).index,1)
 const copies=files('Цикл - Иванов Арсений/1. Река без имени.fb2','По годам - Арсений Иванов/2. Река без имени.fb2')
 assert.equal(selectFile(copies,r,hits[0]).index,0)
 copies.books[0].size++
 assert.throws(()=>selectFile(copies,r,hits[0]))
 assert.throws(()=>selectFile({...files('Река без имени.fb2'),private:true},r,hits[0]))
})
test('series lookup binds to an existing volume and keeps same titles by different authors apart',()=>{
 const r=row('Книжная серия - Северный берег [8 книг] (2020) FB2','ddgroup')
 const series={id:'set',title:'Северный берег',shared:true,volumes:[{id:'vol',title,author}]}
 const html='<div class="post_body"><div class="sp-body" title="Состав раздачи"><span class="post-b"> 01. Первый том </span><br>1. '+title+'<br>2. Неизвестное название</div></div>'
 const items=contents(html,r)
 const versions=editions(r,items,'северный берег',{series})
 assert.equal(versions.length,1)
 assert.equal(versions[0].workId,'vol')
 const unrelated=row('Другой Автор | Северный берег (2015) [FB2]')
 assert.deepEqual(editions(unrelated,[],'северный берег',{series}),[])
 const homonym=row('Марина Берег | Энциклопедия садоводства (2018) [EPUB]')
 assert.deepEqual(editions(homonym,[],'берег',{series:{...series,title:'Берег'}}),[])
 const all=[{id:'a',title,author,language:'ru'},{id:'b',title,author:'Иванов Арсений',language:'ru'},{id:'c',title,author:'Андрей Петров',language:'ru'}]
 assert.equal(rankBooks(all,title).length,2)
})

const compact=Buffer.from([8,8,8,8,0x1a,0xe1])
const local=Buffer.from([127,0,0,1,0x1a,0xe1])
const id=Buffer.alloc(20,1)
const response=(t,r)=>Buffer.from(bencode.encode({y:'r',t,r:{id,...r}}))
test('read-only replies require matching transaction and public peer and node addresses',()=>{
 const token=Buffer.from('token')
 const nodes=Buffer.concat([id,local,id,compact])
 const packet=response(token,{nodes,values:[compact,local,Buffer.from([1,1,1,1,0,80]),Buffer.of(1)]})
 assert.deepEqual(parsePeerReply(packet,token),{peers:[{ip:'8.8.8.8',port:6881}],nodes:[{id,ip:'8.8.8.8',port:6881}]})
 assert.equal(parsePeerReply(packet,Buffer.of(0)),undefined)
 assert.equal(parsePeerReply(Buffer.alloc(1501),token),undefined)
 assert.equal(parsePeerReply(Buffer.from('broken'),token),undefined)
})
test('public discovery is opt-in and finite, deduplicates, never announces and obeys cancellation',async()=>{
 const requests=[]
 const signal=ctrl()
 const options={resolve:async()=> '1.1.1.1',send:async(dest,bytes)=>{
   const q=bencode.decode(bytes)
   assert.equal(q.ro,1)
   assert.deepEqual(Buffer.from(q.a.info_hash),id)
   requests.push(Buffer.from(q.q).toString())
   if(dest.ip==='1.1.1.1')return response(q.t,{nodes:Buffer.concat([id,local,id,compact])})
   return response(q.t,{values:[compact,local,compact]})
 }}
 let calls=0
 const lookup=async(hash,signal)=>{calls++;return publicMagnetPeers(hash,signal,options)}
 for(const torrent of [{trackers:[]},{trackers:[],private:true,publicMagnet:true}]){
   assert.deepEqual(await discover(torrent,{hash:id},signal,null,lookup),[])
 }
 assert.equal(calls,0)
 assert.deepEqual(await discover({trackers:[],publicMagnet:true},{hash:id},signal,null,lookup),[{ip:'8.8.8.8',port:6881}])
 assert.deepEqual(requests,['get_peers','get_peers'])
 await assert.rejects(publicMagnetPeers(id,AbortSignal.abort(),options),{name:'AbortError'})
})
