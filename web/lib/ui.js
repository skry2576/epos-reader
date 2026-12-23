const paths = {
 updates:'<path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6M12 8v8m-3-3 3 3 3-3"/>',
 folder:'<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18"/>',
 transfer:'<path d="M3 4h4v16H3zm8 0v16m4-15 4-1 3 15-4 1z"/>',
 paste:'<path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M8 3h8v4H8zm0 9h8m-8 4h5"/>',
 download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
 home:'<path d="M3 10Q3 8.7 4.1 8L10 3.4Q12 2 14 3.4L20 8Q21 8.7 21 10v9a2 2 0 0 1-2 2h-4.5v-6h-5v6H5a2 2 0 0 1-2-2Z"/>',
 search:'<circle cx="10.5" cy="10.5" r="7.4"/><path d="m16 16 5 5"/>',
 shelf:'<path d="M3 4v16M8 4v16m4-15 4-1 5 15-4 1z"/>',
 pin:'<path d="M5.3 5.3A2.3 2.3 0 0 1 7.6 3h8.8a2.3 2.3 0 0 1 2.3 2.3v15.9L12 17l-6.7 4.2z"/>',
 back:'<path d="M20 12H4m7-7-7 7 7 7"/>',
 right:'<path d="m9 5 7 7-7 7"/>',left:'<path d="m15 5-7 7 7 7"/>',
 next:'<path d="M4 12h16m-7-7 7 7-7 7"/>',
 external:'<path d="M5 19 19 5M7 5h12v12"/>',
 close:'<path d="M6 6l12 12M6 18 18 6"/>',plus:'<path d="M12 4v16M4 12h16"/>',minus:'<path d="M4 12h16"/>',
 book:'<path d="M12 6C8 3.8 4 4.3 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-2-.7-6-1.2-10 1Zm0 0v14"/>',
 list:'<path d="M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5"/>',
 dots:'<g stroke="none" fill="currentColor"><circle cx="5" cy="12" r="1.65"/><circle cx="12" cy="12" r="1.65"/><circle cx="19" cy="12" r="1.65"/></g>',
 check:'<path d="m4 12 5 5 11-11"/>',
 moon:'<path d="M20.8 14.5A9.2 9.2 0 0 1 9.6 3.2a9 9 0 1 0 11.2 11.3Z"/>',
 sun:'<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
 trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
 file:'<path d="M14 2H5v20h14V7l-5-5zm0 0v6h5M9 14h6m-3-3v6"/>',
 sort:'<path d="M7 3v18M3 7l4-4 4 4M17 21V3m4 14-4 4-4-4"/>',
 more:'<path d="M3 6h5m4 0h9M3 17h9m4 0h5"/><circle cx="10" cy="6" r="2"/><circle cx="14" cy="17" r="2"/>'
}
export const $ = sel => document.querySelector(sel)
export const h = s => String(s ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const icon = (name, size=22, fill=false) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill?'currentColor':'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`
export const button = (act,label,name=act,id='',cls='') => `<button type="button" class="ib ${cls}" data-act="${act}" data-id="${h(id)}" title="${h(label)}" aria-label="${h(label)}">${icon(name)}</button>`
export const link = (url,label,cls='') => /^https:\/\//.test(url)? `<a class="${cls}" target="_blank" rel="noopener noreferrer" href="${h(url)}">${h(label)} ${icon('external',17)}</a>` : ''
export const clamp = (n,a,b)=>Math.min(Math.max(n,a),b)
export const norm = v => String(v).normalize('NFKC').toLowerCase().replaceAll('ё','е').replace(/[^\p{L}\p{N}]+/gu,' ').trim()
export function empty(title,text=''){return `<div class="empty"><h3>${h(title)}</h3><p>${h(text)}</p></div>`}
let toastTimer
export function toast(s) {
 clearTimeout(toastTimer)
 const el=$('#toast')
 el.textContent=s
 el.classList.add('on')
 toastTimer=setTimeout(()=>el.classList.remove('on'),2900)
}
export function updateClock(){
 $('#clock').textContent = new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})
}
