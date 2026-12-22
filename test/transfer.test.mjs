import test from 'node:test'
import assert from 'node:assert/strict'
import {DOMParser} from '@xmldom/xmldom'
import init from 'sql.js/dist/sql-asm-memory-growth.js'
import {packed,bundle} from './fixtures.mjs'
import {readLibraryDB} from '../web/lib/library-db.js'
import {parseOtherText,parseOtherJson,epubNotes} from '../web/lib/reader-exports.js'
import {parseReadEra,parseCatalog,readList,bookFiles,findWork,fingerprint,fileTag,coordinates,workIndex} from '../web/lib/transfer.js'
import {archive} from '../web/lib/zip.js'

const txt=(name,data)=>new File([data],name)
const signal=()=>new AbortController().signal
const one={data:{doc_title:'Первый том',doc_authors:'Автор',doc_format:'EPUB',doc_position:JSON.stringify({ratio:.46}),doc_file_name_title:'MyBook'},
   bookmarks:[{note_type:2,note_body:'Закладка 1',note_data:'{"ratio":0.15}'}],
   citations:[{note_body:'Волна за волной',note_extra:'Моя заметка',note_index:.06}]}
const two={data:{doc_title:'Следующий том',user_authors:'Марина Андреева',doc_have_read_time:1689070365809}}
const deleted={data:{doc_title:'Убрана с полки',doc_delete_time:90}}
const chapters=[{paragraphs:['Сначала шёл дождь.','Потом вышло солнце.']},{paragraphs:['Волна за волной набегала на берег.','Эта глава вторая.']}]

test('ReadEra legacy ZIP and numbered parts import marks, skip deleted rows, ignore unrelated content',async()=>{
 const docs=[one,two,deleted]
 const a=await readList(txt('ReadEra.bak',packed({'dir/library.json':JSON.stringify({docs}),'ignored.bin':'unused'})))
 const b=await readList(txt('New.bak',packed({'docs_2.json':JSON.stringify([two,deleted]),'docs_1.json':JSON.stringify([one])})))
 assert.deepEqual(a,b)
 assert.equal(a.skipped,1)
 assert.equal(a.records.length,2)
 assert.equal(a.records[0].percent,46)
 assert.equal(a.records[1].percent,100)
 assert.equal(a.records[1].author,'Марина Андреева')
 assert.equal(a.records[0].marks[1].quote,'Волна за волной — Моя заметка')
 assert.equal(a.records[0].marks[0].percent,15)
 assert.throws(()=>parseReadEra({docs:[{unrelated:true}]}))
 await assert.rejects(readList(txt('broken.bak',packed({'secret.json':'{}'}))),/ReadEra/)
})

test('Imported places survive a file arriving later and follow the quoted text in a different edition',()=>{
 const r=parseReadEra({docs:[one]}).records[0]
 const first=coordinates(r)
 assert.equal(first.progress.locator.pending,true)
 const final=coordinates({...first.progress,format:r.format,marks:first.marks},chapters)
 assert.equal(final.progress.percent,46)
 assert.equal(final.marks.length,2)
 assert.equal(final.marks[1].chapter,1)
 assert.equal(final.marks[1].offset,0)
 assert.equal(final.marks[1].locator,undefined)
 assert.equal(final.marks[0].locator.approx,true)
 const missing=coordinates({marks:[{quote:'Несовпадающий фрагмент'}]},chapters)
 assert.equal(missing.marks[0].locator.unplaced,true)
 assert.equal(missing.progress,undefined)
})

test('Page and text positions use the correct units, including the last page and absolute PDF indexes',()=>{
 const r={format:'pdf',page:27,percent:28,marks:[{quote:'Поле',page:21,percent:22}]}
 const stored=coordinates(r)
 const mapped=coordinates({...stored.progress,format:'pdf',marks:stored.marks},[{kind:'pdf',pages:101}])
 assert.equal(mapped.progress.offset,27)
 assert.equal(mapped.marks[0].offset,21)
 assert.equal(coordinates({percent:100},chapters).progress.chapter,1)
 const par=coordinates({paragraph:2},chapters)
 assert.equal(par.progress.chapter,1)
 assert.equal(par.progress.offset,0)
})

test('Goodreads CSV preserves quoted punctuation and multiline reviews; Russian CSV and Windows-1251 titles work',async()=>{
 const csv='Title,Author,Exclusive Shelf,My Review\r\n"One, ""two""",A,read,"first\nsecond"\r\nThird,B,currently-reading,\r\nFourth,C,to-read,'
 const parsed=parseCatalog(csv).records
 assert.deepEqual(parsed.map(r=>r.percent),[100,0,undefined])
 assert.equal(parsed[0].title,'One, "two"')
 assert.equal(parsed[0].via,'Goodreads')
 assert.equal(parseCatalog('sep=;\nНазвание;Автор;Прогресс\nДюна;Герберт;42,5%').records[0].percent,42.5)
 assert.equal(parseCatalog('Title\tAuthors\tRead Status\nBook\tAuthor\tcurrently-reading').records[0].via,'StoryGraph')
 const ru=Uint8Array.from([...Buffer.from('Title;Authors\n'),0xc4,0xfe,0xed,0xe0,59,65])
 assert.equal((await readList(txt('каталог.csv',ru))).records[0].title,'Дюна')
 assert.throws(()=>parseCatalog('Name;Other\n"missing;quote'))
 assert.throws(()=>parseCatalog('url,text\nhttps://example.org,a'))
})

test('Readwise table collects several highlights into a single title without importing review fields',()=>{
 const records=parseCatalog('Book Title,Book Author,Highlight,Note\nRiver,Author,First,Source\nRiver,Author,Second,').records
 assert.equal(records.length,1)
 assert.deepEqual(records[0].marks.map(m=>m.quote),['First — Source','Second'])
 assert.equal(records[0].via,'Readwise')
})

test('KOReader accepts raw metadata as literal data and supports single and multi-book JSON exports',async()=>{
 const lua='-- file\\n'.replace('\\n','\n')+'return { ["doc_props"] = { ["title"]="Море", ["authors"]="Оля" }, ["percent_finished"]=0.63, ["doc_pages"]=80, ["annotations"]={ [1]={ ["text"]="Ветер", ["pageno"]=40, ["note"]="красиво" } } }'
 const r=(await readList(txt('metadata.epub.lua',lua))).records[0]
 assert.equal(r.title,'Море')
 assert.equal(r.percent,63)
 assert.equal(r.marks[0].percent,50)
 assert.equal(r.marks[0].quote,'Ветер — красиво')
 const doc={title:'История',author:'Марина',number_of_pages:300,entries:[{page:54,text:'Фраза'}]}
 assert.equal(parseOtherJson({documents:[doc]},'all.json').records[0].marks[0].percent,18)
 assert.equal(parseOtherJson(doc,'one.json').records[0].via,'KOReader')
 for(const example of ['return { doc_props=os.execute("bad") }','return { doc_props={} } print("bad")','return { x=function() end }','return '+('{'.repeat(70))])
   assert.throws(()=>parseOtherText(example,'metadata.epub.lua'))
})

test('Librera, Readest, Cool Reader and Kindle retain available progress, notes and authors',async()=>{
 const lib=await readList(txt('data.zip',packed({'app-Progress.json':'{"Book.epub":{"p":0.513}}','app-Bookmarks.json':'{"231":{"text":"Выход","path":"/books/Book.epub","p":0.5}}'})))
 assert.equal(lib.records[0].percent,51.3)
 assert.equal(lib.records[1].marks[0].percent,50)
 assert.equal(lib.records[0].title,lib.records[1].title)
 assert.equal(parseOtherJson([{title:'Дом',progress:[1,4]}],'library.json').records[0].percent,25)
 const bmk='# Cool Reader 3 - exported bookmarks\n# book title: Скалы\n# author: Илья\n## 41.20% - comment\n<< Тёплая осень\n>> моё'
 const cool=parseOtherText(bmk,'book.bmk.txt').records[0]
 assert.equal(cool.marks[0].percent,41.2)
 assert.equal(cool.marks[0].quote,'Тёплая осень — моё')
 const clips=parseOtherText('Письма (Иванова, Анна)\n- Your Highlight on page 3 | Added today\n\nЦитата\n==========\nПисьма (Иванова, Анна)\n- Ваша закладка на странице 9\n==========','My Clippings.txt').records
 assert.equal(clips[0].author,'Анна Иванова')
 assert.equal(clips[0].marks.length,2)
 assert.equal(clips[0].marks[1].page,8)
})

test('Moon+ Reader manual export and companion .po file use chapter offsets and percent',()=>{
 const fields=[3,'Вода','/books/water.epub','/books/water.epub',1,0,8,30,1,2000,'','Заметка','Много воды',0,0,0]
 const r=parseOtherText('123\n\n\n#\n'+fields.join('\n'),'water.mrexpt').records[0]
 assert.equal(r.marks[0].chapter,1)
 assert.equal(r.marks[0].offset,8)
 const companion=parseOtherText('167712211*98@27#2:41.2','water.epub.po').records[0]
 assert.equal(companion.percent,41.2)
 assert.equal(findWork(companion,[r]),r)
})

test('Calibre EPUB can carry embedded annotations and reading order despite missing metadata',async()=>{
 const notes=[{type:'last-read',pos:'epubcfi(/6/4[spine]!/4/2/1:9)'},{type:'highlight',highlighted_text:'Волна за волной'},
    {type:'bookmark',title:'Убрано',removed:true}]
 const payload='encoding=json+base64:\n'+Buffer.from(JSON.stringify(notes)).toString('base64')
 const r=await epubNotes(archive(packed({'META-INF/calibre_bookmarks.txt':payload})))
 assert.equal(r.chapter,1)
 assert.equal(r.marks.length,1)
 assert.equal(coordinates(r,chapters).marks[0].chapter,1)
})

test('Books include ZIP entries, skip service files and block transfers from a torrent even if selected',async()=>{
 const set=await bookFiles([txt('Книги.zip',bundle),txt('image.jpg','fake'),txt('book.torrent','fake'),txt('Empty.txt','')],signal())
 assert.equal(set.items.length,2)
 assert.equal(set.skipped,2)
 assert.equal(set.issues.length,1)
 assert.equal((await set.items[0].load()).name,'На берегу.fb2')
 const a=txt('test1.txt','1234'),b=txt('test2.txt','1234')
 assert.equal(await fingerprint(a),await fingerprint(b))
 assert.equal(await fileTag('test1.epub'),await fileTag('test1',true))
 const stop=new AbortController()
 stop.abort()
 await assert.rejects(bookFiles([a],stop.signal),{name:'AbortError'})
})
test('Matching respects the author, rejects ambiguous titles and accepts a Goodreads series suffix',()=>{
 const first={title:'Сад',author:'Пётр Лазарев'}
 const second={title:'Сад',author:'Анна Петрова'}
 assert.equal(findWork({title:'Сад'},[first,second]),undefined)
 assert.equal(findWork({title:'Сад',author:'Андрей Петров'},[first]),undefined)
 assert.equal(findWork({...first,title:'Сад (Сага, #1)',source:'goodreads'},[first]),first)
 assert.equal(findWork({title:'Сад',author:'Петрова Анна'},[first,second]),second)
})
test('Local reader databases select only normal tables and normalize each supported schema',async()=>{
 const sql=await init()
 const run=commands=>{
   const db=new sql.Database()
   try{db.run(commands);return readLibraryDB(sql,db.export())}finally{db.close()}
 }
 const fb=run("CREATE TABLE Books(book_id INTEGER,title TEXT);CREATE TABLE BookReadingProgress(book_id INTEGER,numerator INTEGER,denominator INTEGER);CREATE TABLE Bookmarks(book_id INTEGER,bookmark_text TEXT,visible INTEGER);INSERT INTO Books VALUES(5,'Вода');INSERT INTO BookReadingProgress VALUES(5,4,5);INSERT INTO Bookmarks VALUES(5,'Слово',1),(5,'Скрыто',0)")
 assert.equal(fb.via,'FBReader');assert.equal(fb.records[0].percent,80);assert.equal(fb.records[0].marks.length,1)
 const moon=run("CREATE TABLE books(book,filename);CREATE TABLE notes(book,filename,original);INSERT INTO books VALUES('Лето','s.epub');INSERT INTO notes VALUES('Лето','s.epub','Зелёный луг')")
 assert.equal(moon.records[0].marks[0].text,'Зелёный луг')
 const cool=run("CREATE TABLE book(id,title);CREATE TABLE bookmark(book_fk,type,percent,pos_text);INSERT INTO book VALUES(1,'Письмо');INSERT INTO bookmark VALUES(1,0,5712,''),(1,1,3900,'Привет')")
 assert.equal(cool.records[0].percent,57.12);assert.equal(cool.records[0].marks.length,1)
 const kobo=run("CREATE TABLE content(ContentID,ContentType,Title,___PercentRead);CREATE TABLE Bookmark(VolumeID,Text);INSERT INTO content VALUES('k',6,'Облака',30);INSERT INTO Bookmark VALUES('k','Ветер')")
 assert.equal(kobo.records[0].percent,30)
 const cal=run("CREATE TABLE books(id,title);CREATE TABLE books_authors_link(book,author);CREATE TABLE authors(id,name);INSERT INTO books VALUES(1,'Река');INSERT INTO authors VALUES(11,'Аня');INSERT INTO books_authors_link VALUES(1,11)")
 assert.equal(cal.records[0].author,'Аня')
 assert.throws(()=>run('CREATE VIEW books AS SELECT 1; CREATE TABLE notes(note)'))
 assert.throws(()=>readLibraryDB(sql,new Uint8Array(100)))
})

test('Google Play Books exported notes import a page hint without keeping their links',async()=>{
 const notes=[{title:'Глава',notes:[{content:'Строка текста',link:'https://play.google.com/books/reader?id=abc&pg=GBS.PA21'},{content:'Ещё строка',link:'https://example.org/'}]}]
 const [r]=(await readList(txt('notes.json',JSON.stringify(notes)))).records
 assert.equal(r.via,'Google Play Книги')
 assert.equal(r.marks[0].page,20)
 assert.equal(r.marks[1].page,undefined)
 assert.equal(JSON.stringify(r).includes('https://'),false)
})
test('XLSX supports shared strings, sparse columns, inline titles and numeric percentages without reading formulas',async t=>{
 const previous=globalThis.DOMParser
 globalThis.DOMParser=DOMParser
 t.after(()=>{if(previous)globalThis.DOMParser=previous;else delete globalThis.DOMParser})
 const common='xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
 const data=packed({
   'xl/sharedStrings.xml':'<sst '+common+'><si><t>Название</t></si><si><t>Автор</t></si><si><t>Прогресс</t></si></sst>',
   'xl/worksheets/sheet1.xml':'<worksheet '+common+'><sheetData>'+
     '<row><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row>'+
     '<row><c r="A2" t="inlineStr"><is><t>Лето, осень</t></is></c><c r="C2"><f>1+1</f><v>2</v></c><c r="D2"><v>37</v></c></row>'+
     '</sheetData></worksheet>'
 })
 const [r]=(await readList(txt('книги.xlsx',data))).records
 assert.equal(r.title,'Лето, осень')
 assert.equal(r.author,'Автор не указан')
 assert.equal(r.percent,37)
 assert.equal(r.via,'XLSX')
})

test('The work index preserves ambiguous authors, aliases and file hashes on large shelves',()=>{
 const books=Array.from({length:1000},(_,i)=>({title:'Том '+i,author:'Автор '+i}))
 books[2].alias='book-2'
 books[5].fileHash='0123'
 const index=workIndex(books)
 for(const needle of [{title:'Том 4'},{title:'book-2'},{title:'Другое издание',fileHash:'0123'},
   {title:'Том 20 (Серия, #5)',source:'goodreads'},{title:'Нет на полке'}])
   assert.equal(index.find(needle),findWork(needle,books))
 index.add({title:'Том 4',author:'Ирина Михайлова'})
 assert.equal(index.find({title:'Том 4'}),undefined)
 assert.equal(index.find({title:'Том 4',author:'Ирина Михайлова'}).author,'Ирина Михайлова')
})
test('A large draft selects only the supported batch, keeping companion files together in either order',async t=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
 Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=>null},configurable:true})
 t.after(()=>{if(old)Object.defineProperty(globalThis,'localStorage',old);else delete globalThis.localStorage})
 const {appendBatch,prepareTransfer,newBatch,pastedList}=await import('../web/lib/migrate.js')
 const sets=[
   [txt('app-Progress.json','{"Book.epub":{"p":0.513}}'),txt('app-Bookmarks.json','{"231":{"text":"Выход","path":"/books/Book.epub","p":0.5}}')],
   [txt('water.epub.po','167712211*98@27#2:41.2'),txt('water.mrexpt','123\n\n\n#\n'+[3,'Вода','water.epub','',1,0,8,30,1,2000,'','Заметка','Много воды',0,0,0].join('\n'))]
 ]
 for(const pair of sets)for(const files of [pair,[...pair].reverse()]){
   const draft=newBatch()
   for(const file of files)appendBatch(draft,await prepareTransfer([file],'list',signal()))
   assert.equal(draft.items.length,1)
   const r=draft.items[0].record
   assert.ok(r.percent>40)
   assert.equal(r.marks.length,1)
   if(r.via==='Moon+ Reader')assert.equal(r.title,'Вода')
 }
 const draft=newBatch()
 const books=Array.from({length:1200},(_,i)=>'Книга '+i+' — Автор')
 const data=pastedList([...books,books[3]].join('\n'),'read')
 appendBatch(draft,{...newBatch(),items:data.map(record=>({record}))})
 assert.equal(draft.items.length,1200)
 assert.equal(draft.items.filter(i=>i.checked).length,1000)
 assert.equal(draft.skipped,1)
 assert.equal(draft.items.at(-1).record.percent,100)
})
test('Several ZIPs can be read in arbitrary order from the preview',async()=>{
 const input=['Осень','Зима','Лето'].map(name=>txt(name+'.zip',packed({['folder/'+name+'.txt']:name})))
 const parsed=await bookFiles(input,signal())
 for(const i of [2,0,1,0])assert.equal(await (await parsed.items[i].load()).text(),input[i].name.split('.')[0])
})

test('LiveLib book and quotation tables ignore profile links and match each other',()=>{
 const a=parseCatalog('Наименование\tАвтор(ы)\tСтатус\tСсылка на книгу\nРека\tАлла\tПрочитал\tURL').records[0]
 const b=parseCatalog('Наименование книги\tАвтор(ы)\tЦитата\tСсылка на книгу\nРека\tАлла\tСветило солнце\tURL').records[0]
 assert.equal(a.via,'LiveLib')
 assert.equal(a.percent,100)
 assert.equal(findWork(b,[a]),a)
 assert.equal(b.marks[0].quote,'Светило солнце')
 assert.ok(!JSON.stringify(b).includes('URL'))
})
