import test from 'node:test'
import assert from 'node:assert/strict'
import {bookPagination,countColumns} from '../web/lib/pagination.js'

function reader(counts){
 const queue=new Map(),measures=[],notifications=[]
 let id=0
 const timers={
   setTimeout(fn){queue.set(++id,fn);return id},
   clearTimeout(n){queue.delete(n)}
 }
 const book=bookPagination(counts.length,i=>{
   measures.push(i)
   return counts[i]
 },()=>notifications.push(book.total),timers)
 function flush(){
   while(queue.size){
     const [key,fn]=queue.entries().next().value
     queue.delete(key)
     fn()
   }
 }
 return {book,queue,measures,notifications,flush}
}

test('the gap between CSS columns is counted only between pages, including fractional widths',()=>{
 for(const gap of [0,32,46]){
   for(const width of [271,319.578125,388.5]){
     for(const n of [1,2,3,27,450]){
       const scrollWidth=Math.round(n*width+(n-1)*gap)
       assert.equal(countColumns(width,scrollWidth,gap),n)
     }
   }
 }
 assert.equal(countColumns(320,0,46),1)
})

test('book page numbers are continuous and reversible across short and long chapters',()=>{
 const counts=[1,4,1,2,1307]
 const {book,flush,measures,queue}=reader(counts)
 book.setLayout('portrait',1,counts[1])
 assert.equal(book.total,0)
 assert.equal(book.number(1,2),null)
 assert.equal(book.locate(2),null)
 flush()
 assert.deepEqual(measures,[0,2,3,4])
 assert.equal(book.total,1315)
 let number=0
 for(const [chapter,count] of counts.entries()){
   book.setLayout('portrait',chapter,count)
   for(let page=0;page<count;page++){
     assert.equal(book.number(chapter,page),++number)
     assert.deepEqual(book.locate(number),{chapter,page})
   }
 }
 assert.equal(book.locate(0),null)
 assert.equal(book.locate(NaN),null)
 assert.equal(book.locate(1.5),null)
 assert.equal(book.locate(number+1),null)
 assert.equal(queue.size,0)
})

test('a single chapter is ready synchronously, including one-page books',()=>{
 const {book,queue}=reader([1])
 book.setLayout('small',0,1)
 assert.equal(book.total,1)
 assert.deepEqual(book.locate(1),{chapter:0,page:0})
 book.setLayout('large',0,3)
 assert.equal(book.number(0,2),3)
 assert.equal(book.total,3)
 assert.equal(queue.size,0)
})

test('rapid font changes cancel obsolete work and restoring a layout reuses its page counts',()=>{
 const counts=[2,3,1]
 const {book,queue,flush,notifications,measures}=reader(counts)
 book.setLayout('19px',0,2)
 assert.equal(book.number(0,0),1)
 flush()
 assert.equal(book.total,6)
 book.setLayout('20px',0,3)
 book.setLayout('21px',0,4)
 book.setLayout('22px',0,5)
 assert.equal(queue.size,1)
 assert.equal(book.total,0)
 counts[1]=7
 flush()
 assert.equal(book.total,13)
 assert.deepEqual(notifications,[6,13])
 book.setLayout('19px',1,3)
 assert.equal(book.total,6)
 assert.equal(book.number(1,1),4)
 assert.deepEqual(measures,[1,2,1,2])
 assert.equal(queue.size,0)
})

test('changing chapter during layout, font loading and closing never expose stale totals',()=>{
 const counts=[1,3,1]
 const {book,queue,flush,measures,notifications}=reader(counts)
 book.setLayout('portrait',0,1)
 book.setLayout('portrait',1,3)
 flush()
 assert.deepEqual(measures,[2])
 assert.equal(book.total,5)
 book.setLayout('portrait',1,4)
 assert.equal(book.total,6)
 assert.equal(book.number(2,0),6)
 book.reset()
 counts[2]=4
 book.setLayout('portrait',1,4)
 flush()
 assert.equal(book.total,9)
 book.setLayout('landscape',1,7)
 book.reset()
 flush()
 assert.equal(queue.size,0)
 assert.equal(book.total,0)
 assert.deepEqual(notifications,[5,9])
})
