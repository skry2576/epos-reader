// Executed in a disposable worker. Only ordinary tables and explicitly named
// columns are queried. Neither schema SQL nor expressions come from the caller.
const fail=()=>{throw Error('База не распознана. Выберите резервную копию или таблицу CSV.')}
export function readLibraryDB(SQL,bytes){
 if(bytes.length<100||bytes.length>64*1024*1024||new TextDecoder().decode(bytes.subarray(0,16))!=='SQLite format 3\0')fail()
 const db=new SQL.Database(bytes)
 try{
   db.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY;')
   const tables=new Set(db.exec("SELECT lower(name) FROM sqlite_master WHERE type='table' AND lower(ltrim(sql)) LIKE 'create table %' LIMIT 500")[0]?.values.flat()||[])
   const has=name=>tables.has(name.toLowerCase())
   function rows(table,fields){
     if(!has(table))return []
     const columns=new Map(db.exec('PRAGMA table_info("'+table+'")')[0]?.values.map(row=>[String(row[1]).toLowerCase(),true]))
     const keys=fields.split(' ').filter(k=>columns.has(k.toLowerCase()))
     if(!keys.length)return []
     const stmt=db.prepare('SELECT '+keys.map(k=>'"'+k+'"').join(',')+' FROM "'+table+'" LIMIT 30001')
     const out=[]
     let length=0
     try{
       while(stmt.step()){
         const row={},values=stmt.get()
         if(out.length>=30000)throw Error('Выгрузка слишком велика. Выберите часть библиотеки.')
         for(const [index,value] of values.entries()){
           if(typeof value==='string')length+=value.length
           if(length>24*1024*1024)throw Error('Слишком много текста в выгрузке. Выберите часть библиотеки.')
           if(typeof value==='string'||typeof value==='number')row[keys[index]]=value
         }
         out.push(row)
       }
     }finally{stmt.free()}
     return out
   }
   const records=new Map()
   function add(id,title,author,file,extra={}){
     if(!title&&!file)return
     records.set(id,{title,author,file,marks:[],...extra})
     return records.get(id)
   }
   function credits(authors,links,k1,k2,k3){
     const names=new Map(authors.map(a=>[a[k1],a.name]))
     const map=new Map()
     for(const r of links){
       const name=names.get(r[k3])
       if(!name)continue
       const id=r[k2]
       map.set(id,map.has(id)?map.get(id)+', '+name:name)
     }
     return map
   }
   const ratio=v=>Number.isFinite(v)&&v>=0&&v<=1?Math.round(v*10000)/100:undefined
   let via
   if(has('Books')&&has('notes')&&(has('statistics')||!has('authors'))){
     via='Moon+ Reader'
     const byName=new Map()
     for(const b of rows('books','_id book author filename percent progress')){
       const key=b.filename?.toLowerCase()||b.book
       const rec=add(key,b.book,b.author,b.filename,{percent:b.percent??b.progress})
       if(rec&&b.book)byName.set(b.book,rec)
     }
     for(const n of rows('notes','book filename lastChapter lastPosition bookmark original note')){
       const key=n.filename?.toLowerCase()||n.book
       const rec=records.get(key)||byName.get(n.book)||add(key,n.book,'',n.filename)
       if(!rec)continue
       rec.marks.push({text:n.original||n.bookmark,memo:n.note,chapter:n.lastChapter,offset:n.lastPosition})
     }
   }else if(has('book')&&has('bookmark')){
     via='Cool Reader'
     const authors=credits(rows('author','id name'),rows('book_author','book_fk author_fk'),'id','book_fk','author_fk')
     for(const b of rows('book','id title filename'))add(b.id,b.title,authors.get(b.id),b.filename)
     for(const m of rows('bookmark','book_fk type percent pos_text title_text comment_text time_stamp')){
       const rec=records.get(m.book_fk)
       if(!rec)continue
       const percent=m.percent/100
       if(m.type===0)rec.percent=percent
       else rec.marks.push({text:m.pos_text||m.title_text,memo:m.comment_text,percent})
     }
   }else if(has('Books')&&(has('BookState')||has('BookReadingProgress')||has('BookAuthor'))){
     via='FBReader'
     const authors=credits(rows('Authors','author_id name'),rows('BookAuthor','book_id author_id'),'author_id','book_id','author_id')
     const files=new Map(rows('Files','file_id name').map(f=>[f.file_id,f.name]))
     for(const b of rows('Books','book_id title file_id file_name language exists')){
       if(b.exists===0)continue
       add(b.book_id,b.title,authors.get(b.book_id),files.get(b.file_id)||b.file_name)
     }
     for(const p of rows('BookReadingProgress','book_id numerator denominator')){
       const rec=records.get(p.book_id)
       if(rec&&p.denominator>0)rec.percent=ratio(p.numerator/p.denominator)
     }
     for(const p of rows('BookState','book_id paragraph word char')){
       const rec=records.get(p.book_id)
       if(rec&&rec.percent==null)rec.paragraph=p.paragraph
     }
     for(const m of rows('Bookmarks','book_id visible bookmark_text paragraph word char annotation')){
       const rec=records.get(m.book_id)
       if(rec&&m.visible!==0)rec.marks.push({text:m.bookmark_text,memo:m.annotation,paragraph:m.paragraph})
     }
   }else if(has('content')&&has('Bookmark')){
     via='Kobo'
     for(const b of rows('content','ContentID ContentType Title Attribution ___PercentRead ReadStatus')){
       if(b.ContentType!==6||!b.Title)continue
       const percent=b.ReadStatus===2?100:b.___PercentRead|| (b.ReadStatus===1?0:undefined)
       add(b.ContentID,b.Title,b.Attribution,b.ContentID,{percent})
     }
     for(const m of rows('Bookmark','VolumeID ContentID Text Annotation Hidden')){
       const rec=records.get(m.VolumeID)||records.get(m.ContentID)
       if(rec&&m.Hidden!==1&&m.Hidden!=='true'&&(m.Text||m.Annotation))rec.marks.push({text:m.Text,memo:m.Annotation})
     }
   }else if(has('books')&&has('books_authors_link')){
     via='Calibre'
     const authors=credits(rows('authors','id name'),rows('books_authors_link','book author'),'id','book','author')
     for(const b of rows('books','id title pubdate'))add(b.id,b.title,authors.get(b.id),'',{year:String(b.pubdate||'').slice(0,4)})
     for(const row of rows('annotations','book annot_data')){
       const rec=records.get(row.book)
       if(!rec||!row.annot_data)continue
       try{
         const a=JSON.parse(row.annot_data)
         if(!a.removed&&['bookmark','highlight'].includes(a.type))rec.marks.push({text:a.highlighted_text||a.title,memo:a.notes,cfi:a.start_cfi||a.pos})
       }catch{/* Skip an invalid annotation, not its book. */}
     }
   }else fail()
   if(!records.size)fail()
   return {via,records:[...records.values()]}
 }finally{db.close()}
}
