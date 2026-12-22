// Bake a small offline autocomplete list from our existing public indexes.
// Files, URLs, reader history and download availability never enter the list.
import {classicTitles} from '../server/classics.mjs'
import {dracor} from '../server/editions.mjs'
import {writeFile} from 'node:fs/promises'
const titles=await classicTitles(AbortSignal.timeout(16000))
const plays=(await dracor.warm()).filter(r=>r.language==='ru')
const rows=new Map()
for(const [title,author] of [...titles,...plays.map(p=>[p.title,p.author])]){
 if(!title||!author||title.length>100||author.length>120)continue
 rows.set([title,author].join('|'),[title,author])
}
if(rows.size<50)throw Error('Incomplete catalogue')
const src='// Generated from RusLit, RSD and RusDraCor by tools/refresh-hints.mjs.\nexport const classics=[\n'+
  [...rows.values()].map(a=>' '+JSON.stringify(a)).join(',\n')+'\n]\n'
await writeFile(new URL('../web/data/classics.js',import.meta.url),src)
console.log('Titles',rows.size,'authors',new Set([...rows.values()].map(a=>a[1])).size,src.length)
