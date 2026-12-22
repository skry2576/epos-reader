import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareScan} from '../web/lib/scan.js'

test('Noisy opening pages remain accessible, first text opens separately',()=>{
 const cover=Array(18).fill('и |')
 const lines=['Был ясный летний день.', 'В саду пели птицы.', 'Зеленели ветви у окна.']
 const input=[{title:'Начало',paragraphs:[...cover,...lines]},{title:'Глава 1',paragraphs:['Далее']}]
 const output=prepareScan(input)
 assert.equal(output[0].frontMatter,true)
 assert.deepEqual(output[1].paragraphs,lines)
 assert.deepEqual(output.flatMap(c=>c.paragraphs),input.flatMap(c=>c.paragraphs))
 assert.equal(prepareScan(output),output)
})

test('Ordinary introductions are never skipped',()=>{
 const input=[{title:'Введение',paragraphs:Array(25).fill('Длинное начало красивой книги.')}]
 assert.equal(prepareScan(input),input)
})
