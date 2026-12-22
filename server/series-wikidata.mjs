import {titleKey,seriesForQuery} from '../web/lib/series.js'

// P179 is the series, P527 its parts, P1545 the ordinal on either statement.
// Accept only explicit numbers. Search rank and API response order are unrelated
// to the reading order.
const qid=value=>typeof value==='string'&&/^Q[1-9]\d{0,15}$/.test(value)
const statements=(item,key)=>(item?.claims?.[key]||[]).filter(s=>s.rank!=='deprecated')
const value=claim=>claim.mainsnak?.datavalue?.value
const number=statement=>{
 const n=statement.qualifiers?.P1545?.[0]?.datavalue?.value
 return /^[1-9]\d{0,2}$/.test(String(n))?Number(n):0
}
const name=(item,lang)=>{
 const values=[lang,'ru','en'].map(code=>item?.labels?.[code]?.value)
 return values.find(s=>typeof s==='string'&&s.trim()&&s.length<250)?.trim()
}

export async function wikidataSeries(query,lang,hints,get,signal){
 const key=titleKey(query)
 const seed=hints?.find(h=>h.titles.some(t=>titleKey(t)===key)&&h.series.some(qid))
 if(!seed)return
 const entities=async ids=>{
   signal.throwIfAborted()
   const params=new URLSearchParams({action:'wbgetentities',ids:ids.join('|'),props:'labels|claims',
     languages:[...new Set(['ru','en',...(lang==='all'?[]:[lang])])].join('|'),format:'json',formatversion:'2'})
   const response=await get('https://www.wikidata.org/w/api.php?'+params,signal)
   return response.entities||{}
 }
 const id=seed.series.find(qid)
 const group=(await entities([id]))[id]
 const title=name(group,lang)
 const parts=new Map(statements(group,'P527').map(c=>[value(c)?.id,number(c)]).filter(([part])=>qid(part)))
 if(!title||parts.size<2||parts.size>45||!parts.has(seed.work))return
 const items=await entities([...parts.keys()])
 const positions=new Map()
 for(const [work,place] of parts){
   const item=items[work]
   const link=statements(item,'P179').find(c=>value(c)?.id===id)
   const ordinal=place||link&&number(link)
   const book=name(item,lang)
   if(!ordinal||!book||positions.has(ordinal)||place&&link&&number(link)&&number(link)!==place)return
   const credits=statements(item,'P50').map(c=>value(c)?.id)
   if(credits.length&&!credits.some(author=>seed.authors.includes(author)))return
   const years=statements(item,'P577').flatMap(c=>{
     const date=value(c)
     return date?.precision>=9&&/^\+[12]\d{3}-/.test(date.time)?[Number(date.time.slice(1,5))]:[]
   })
   const aliases=[...new Set(['ru','en'].map(code=>name(item,code)).filter(n=>n&&n!==book))]
   positions.set(ordinal,{id:'wd-'+work,title:book,aliases,year:years.length?Math.min(...years):undefined})
 }
 const volumes=Array.from({length:positions.size},(_,i)=>positions.get(i+1))
 if(volumes.some(v=>!v))return
 const result={id:'wd-'+id,title,author:seed.author,volumes,source:'https://www.wikidata.org/wiki/'+id}
 const byYear=[...volumes].sort((a,b)=>a.year-b.year)
 if(volumes.every(v=>v.year)&&byYear.some((v,i)=>v!==volumes[i]))result.publication=byYear.map(v=>v.id)
 if(seriesForQuery(result,query))return result
}
