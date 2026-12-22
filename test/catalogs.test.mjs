import assert from 'node:assert/strict'
import test from 'node:test'
import {parseFeed,coolConfig,opdsCatalog} from '../server/opds.mjs'
import {gutenbergRows} from '../server/gutenberg.mjs'
import {dramaRows,wolneBook} from '../server/editions.mjs'
import {ramzesBook,sitemapBooks} from '../server/ramzes.mjs'

const feed=`<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/">
<entry><id>tag:book:741</id><title>Утро на берегу</title>
<dc:language>ru</dc:language><author><name>Иванова Анна</name></author>
<link rel="alternate" href="/b/741" type="text/html"/>
<link rel="http://opds-spec.org/acquisition/open-access" href="/b/741/fb2" type="application/fb2+zip"/>
</entry></feed>`
test('an OPDS feed must explicitly offer the complete file from the original host',()=>{
 const [record]=parseFeed(feed,coolConfig)
 assert.equal(record.book.author,'Анна Иванова')
 assert.equal(record.book.format,'fb2.zip')
 assert.equal(record.link,'https://coollib.net/b/741/fb2')
 for(const alt of [
   feed.replace('open-access','borrow'),feed.replace('open-access','sample'),feed.replace('open-access','buy'),
   feed.replace('/b/741/fb2','https://other.example/b/741/fb2'),feed.replace('/b/741/fb2','/b/700/fb2'),
   feed.replace('<title>','<rights>Недоступно</rights><title>'),feed.replace('<title>','<title>Отрывок · '),
   feed.replace('>ru<','>en<')
 ])assert.equal(parseFeed(alt,coolConfig).length,0)
 assert.throws(()=>parseFeed('<!DOCTYPE hello>'+feed,coolConfig))
})
test('OPDS fallback after a gateway failure, only issued keys work and HTML is never a book',async()=>{
 const hits=[]
 const source=opdsCatalog(coolConfig,{
   async get(url){hits.push(url.pathname);if(hits.length===1)throw Object.assign(Error(),{status:502});return Buffer.from(feed)},
   async download(){return Buffer.from('<html>login</html>')}
 })
 await assert.rejects(source.download('741'),/поиск/)
 const list=await source.search('утро')
 assert.deepEqual(hits,['/opds/opensearch','/opds/search'])
 assert.equal(list[0].title,'Утро на берегу')
 await assert.rejects(source.download('741'),/полный файл/)
})
test('the sitemap contains only local slugs, public domain books require a real free EPUB form',()=>{
 const slug='utro-na-beregu-234',url='https://ramzeslibrary.com/book/'+slug
 const page=`<script type="application/ld+json">${JSON.stringify({'@type':'Book',name:'Утро на берегу',
   url,inLanguage:'ru',isAccessibleForFree:true,license:'https://creativecommons.org/publicdomain/mark/1.0/',
   author:{name:'Анна Иванова'}})}</script><form action="${url}/download/epub"></form>`
 assert.deepEqual(sitemapBooks('<loc>'+url+'</loc><loc>https://other.example/book/'+slug+'</loc>'),[slug])
 assert.equal(ramzesBook(page,slug).format,'epub')
 for(const item of [page.replace('true','false'),page.replace('mark','absent'),page.replace('action=','other=')])
   assert.equal(ramzesBook(item,slug),undefined)
})
test('Gutenberg CSV respects quoted commas and line breaks, keeps texts only',()=>{
 const rows=gutenbergRows('Text#,Type,Issued,Title,Language,Authors\n1,Text,2000,"Утро,\n ночь",ru,"Иванова, Анна, 1800-1900"\n2,Sound,2000,Test,en,Someone')
 assert.deepEqual(rows,[{num:'1',title:'Утро, ночь',author:'Анна Иванова',language:'ru'}])
})
test('drama catalogues check the corpus license and Wolne Lektury checks the exact language and file',()=>{
 const play={language:'ru',title:'Пьеса',name:'play',id:'rus123',authors:[{fullname:'А. Петров'}]}
 const data={name:'rus',licence:'CC0',plays:[play]}
 assert.equal(dramaRows(data,'ru')[0].author,'А. Петров')
 assert.equal(dramaRows({...data,licence:'unknown'},'ru').length,0)
 const book={title:'Пьеса',language:'pol',url:'https://wolnelektury.pl/katalog/lektura/play/',
   epub:'https://wolnelektury.pl/media/book/epub/play.epub',authors:[{name:'А. Петров'}]}
 assert.equal(wolneBook(book,'play','ru'),undefined)
 assert.equal(wolneBook({...book,epub:'https://elsewhere.test/a'},'play','all'),undefined)
 assert.equal(wolneBook(book,'play','pl').language,'pl')
})
