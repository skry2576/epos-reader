package ru.epos.reader.tests;

import android.app.*;
import android.content.*;
import android.os.*;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.view.*;
import android.webkit.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;

/** Runs only from a separate instrumentation APK on a disposable emulator. */
public final class ReaderTest extends Instrumentation {
    private WebView view;
    private Activity activity;
    private String mode;
    private final StringBuilder results = new StringBuilder();

    @Override public void onCreate(Bundle opts) {
        super.onCreate(opts);
        mode = opts.getString("mode", "import");
        start();
    }

    private WebView find(View node) {
        if (node instanceof WebView) return (WebView)node;
        if (node instanceof ViewGroup) {
            ViewGroup group = (ViewGroup)node;
            for (int i=0; i<group.getChildCount(); i++) {
                WebView match = find(group.getChildAt(i));
                if (match != null) return match;
            }
        }
        return null;
    }

    private String js(String expr) throws Exception {
        AtomicReference<String> value = new AtomicReference<>();
        CountDownLatch latch = new CountDownLatch(1);
        runOnMainSync(() -> view.evaluateJavascript(expr, result -> {
            value.set(result);
            latch.countDown();
        }));
        if (!latch.await(20, TimeUnit.SECONDS)) throw new AssertionError("WebView timeout");
        return value.get();
    }

    private void until(String label, String condition, int seconds) throws Exception {
        long limit=SystemClock.elapsedRealtime()+seconds*1000L;
        while (SystemClock.elapsedRealtime()<limit) {
            if ("true".equals(js("Boolean("+condition+")"))) {
                android.util.Log.i("EposQA","OK "+label);
                results.append("\nOK ").append(label);
                return;
            }
            SystemClock.sleep(180);
        }
        String screen=js("document.body?.innerText?.slice(0,420)");
        if (mode.startsWith("update")) screen+=" "+js("window.EposUpdates?.state()");
        if (mode.startsWith("flibusta")) screen+=" "+js("[document.querySelector('#page-count')?.textContent,JSON.parse(localStorage['epos.state']).progress['flibusta-270213'],document.querySelector('.detail .eyebrow')?.textContent,document.querySelector('#toast')?.textContent]");
        if ((mode.equals("collection") || mode.equals("results") || mode.equals("sources")) && "true".equals(js("!!document.querySelector('[data-act=sources]')"))) {
            js("document.querySelector('[data-act=sources]').click()");
            screen+=" "+js("document.querySelector('#source-stats')?.innerText?.slice(0,540)");
        }
        throw new AssertionError(label+" "+screen);
    }

    private void upload() throws Exception {
        js("(()=>{const file=new File([('Книга для проверки\\n\\n'+'Здесь начинается рассказ о тёплом летнем дне и долгой прогулке по лесу. '.repeat(5)+'\\n\\n').repeat(80)],'Проверка Эпос.txt',{type:'text/plain'});"
           +"const input=document.querySelector('#upload'),dt=new DataTransfer();dt.items.add(file);input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
        until("imported Russian text", "document.querySelector('#page')?.innerText.includes('прогулке')",15);
        SystemClock.sleep(600);
        js("document.querySelector('[data-act=next]').click()");
        until("page moved", "Number(document.querySelector('#position')?.value)>Number(document.querySelector('#position')?.min)",5);
        js("document.querySelector('#pin').click()");
        until("bookmark", "JSON.parse(localStorage['epos.state']).bookmarks.length>0",6);
        until("synced", "JSON.parse(localStorage['epos.pending']||'[]').length===0",8);
        results.append("\n").append(js("JSON.parse(localStorage['epos.state']).library[0].title"));
    }

    private void resume() throws Exception {
        until("library restored", "JSON.parse(localStorage['epos.state']).library.length>0",8);
        until("bookmark persisted", "JSON.parse(localStorage['epos.state']).bookmarks.length>0",6);
        js("document.querySelector('[data-id=marks][data-act=tab]').click()");
        until("bookmark tab","document.querySelector('#main [data-act=mark]')",5);
        js("document.querySelector('#main [data-act=mark]').click()");
        until("offline text restored", "document.querySelector('#page')?.innerText.includes('прогулке')",10);
        until("position restored", "Number(document.querySelector('#position').value)>Number(document.querySelector('#position').min) && document.querySelector('#pin').getAttribute('aria-pressed')==='true'",5);
        runOnMainSync(() -> activity.onBackPressed());
        until("Android back", "!document.querySelector('#page') && !document.querySelector('#tabs').hidden",6);
    }

    // Optional test output. Only capture the WebView containing this fixture.
    private void captureReader(String file) throws Exception {
        until("reader unobscured","!document.querySelector('#toast.on')",7);
        AtomicReference<android.graphics.Bitmap> image = new AtomicReference<>();
        runOnMainSync(() -> {
            android.graphics.Bitmap b=android.graphics.Bitmap.createBitmap(view.getWidth(),view.getHeight(),android.graphics.Bitmap.Config.ARGB_8888);
            view.draw(new android.graphics.Canvas(b));
            image.set(b);
        });
        java.io.File target=new java.io.File(getTargetContext().getExternalFilesDir("qa"),file+".png");
        try(java.io.FileOutputStream output=new java.io.FileOutputStream(target)){
            if(!image.get().compress(android.graphics.Bitmap.CompressFormat.PNG,100,output))throw new AssertionError("Screenshot failed");
        }finally{image.get().recycle();}
        results.append("\n").append(target);
    }

    private void pagination() throws Exception {
        // Make the three chapters different lengths. Count the columns from
        // the last paragraph's actual position, independently of scrollWidth.
        js("(()=>{const text=[12,20,14].map((n,i)=>'Глава '+(i+1)+'\\n\\n'+Array.from({length:n},(_,j)=>"
           +"'Переход '+(j+1)+'. '+('Тропа шла вдоль кромки соснового леса. С вершины холма мы увидели море, и стало понятно, что до берега мы успеем дойти ещё до заката. ').repeat(2)).join('\\n\\n')).join('\\n\\n');"
           +"const input=document.querySelector('#upload'),dt=new DataTransfer();dt.items.add(new File([text,' Конец. № '+Date.now()],'К перевалу.txt',{type:'text/plain'}));"
           +"input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()");
        until("three chapters loaded","document.querySelector('#page h2')?.textContent==='Глава 1' && document.querySelector('#position').min==='1' && +document.querySelector('#position').max>3 && document.fonts.status==='loaded'",15);
        js("window.qa={s:document.querySelector('#position'),label:()=>document.querySelector('#page-count').textContent,"
           +"saved:()=>JSON.parse(localStorage['epos.state']).progress[document.querySelector('#bookname').dataset.id],"
           +"count:()=>{const a=document.querySelector('#page'),r=a.getBoundingClientRect(),end=[...a.lastElementChild.getClientRects()].at(-1);return 1+Math.round((end.x-r.x)/(r.width+parseFloat(getComputedStyle(a).columnGap)))},"
           +"pref:v=>[...document.querySelectorAll('[data-act=pref]')].find(b=>b.dataset.id===v).click(),"
           +"seek:n=>{qa.s.value=n;qa.s.dispatchEvent(new Event('input'));qa.s.dispatchEvent(new Event('change'))},"
           +"visible:()=>{let start=qa.anchor.offset;const box=document.querySelector('.reader-area').getBoundingClientRect();"
           +"for(const p of document.querySelectorAll('#page p')){if(start<p.textContent.length){const r=new Range();r.setStart(p.firstChild,start);r.setEnd(p.firstChild,start+1);"
           +"const rect=r.getBoundingClientRect();return rect.x>=box.left-1&&rect.x<=box.right+1&&rect.y>=box.top-1&&rect.y<=box.bottom}start-=p.textContent.length+1}return false}}");
        js("qa.initial=+qa.s.max;qa.first=qa.count()");
        until("first page of whole book", "qa.label()==='1 из '+qa.initial && qa.s.min==='1' && qa.first<qa.initial",5);
        button("chapters");
        until("chapter list","document.querySelectorAll('[data-act=jump]').length===3",5);
        js("document.querySelectorAll('[data-act=jump]')[1].click()");
        until("chapter jump", "qa.label()===(qa.first+1)+' из '+qa.initial && !document.querySelector('.sheet')",5);
        js("qa.second=qa.count()");
        button("prev");
        until("last page of previous chapter","qa.label()===qa.first+' из '+qa.initial && qa.saved().chapter===0",4);
        button("next");
        button("next");
        js("qa.anchor=qa.saved();qa.before=qa.label()");
        until("second chapter, second page","qa.anchor.chapter===1 && qa.anchor.offset>0 && qa.visible() && +qa.s.value===qa.first+2",4);
        button("pin");
        until("page bookmarked","document.querySelector('#pin').getAttribute('aria-pressed')==='true'",5);
        if(mode.equals("pagepreview"))captureReader("epos-text-19");
        button("type");
        until("page count in text settings","document.querySelector('#pref-page-count')?.textContent===qa.before",4);
        js("for(let i=0;i<5;i++)qa.pref('size:1')");
        until("larger type keeps bookmarked text on screen", "qa.s.min==='1' && +qa.s.max>qa.initial && qa.visible() && qa.saved().offset===qa.anchor.offset && document.querySelector('#pref-page-count').textContent===qa.label() && document.querySelector('#pin').getAttribute('aria-pressed')==='true'",8);
        results.append("\n").append(js("[qa.before,qa.label(),qa.anchor.offset,qa.saved().offset]"));
        if(mode.equals("pagepreview")){
            captureReader("epos-text-settings");
            button("close");
            until("show enlarged text","!document.querySelector('.sheet')",5);
            captureReader("epos-text-24");
            button("type");
            until("settings reopened","document.querySelector('#pref-page-count')?.textContent===qa.label()",4);
        }
        js("qa.large=+qa.s.max;qa.pref('spacing:1');qa.pref('spacing:1')");
        until("wider spacing increases total", "qa.s.min==='1' && +qa.s.max>qa.large && qa.visible()",8);
        js("qa.pref('font:sans')");
        until("different font, same passage", "qa.s.min==='1' && +qa.s.max>1 && getComputedStyle(document.querySelector('#page')).fontFamily.includes('Onest') && qa.visible()",8);
        js("qa.pref('font:serif');qa.pref('spacing:-1');qa.pref('spacing:-1');for(let i=0;i<5;i++)qa.pref('size:-1')");
        until("original pagination restored","qa.label()===qa.before && qa.visible()",8);
        button("close");
        until("settings closed","!document.querySelector('.sheet')",5);
        js("document.querySelector('.device').style.height='78%'");
        until("viewport height changes page count", "qa.s.min==='1' && +qa.s.max>qa.initial && qa.visible()",8);
        js("document.querySelector('.device').style.height=''");
        until("viewport restored","qa.label()===qa.before && qa.visible()",8);
        js("qa.seek(qa.initial)");
        until("last page equals sum of actual columns", "qa.saved().chapter===2 && qa.initial===qa.first+qa.second+qa.count() && qa.label()===qa.initial+' из '+qa.initial && document.querySelector('#percent').textContent==='100%'",6);
        js("qa.seek(qa.first+2)");
        until("slider back to bookmark","qa.label()===qa.before && qa.visible() && document.querySelector('#pin').getAttribute('aria-pressed')==='true'",6);
        results.append("\n").append(js("[qa.first,qa.second,qa.initial,qa.label()]"));
        until("no horizontal overflow","document.documentElement.scrollWidth===innerWidth && document.querySelector('.reader-progress').scrollWidth<=document.querySelector('.reader-progress').clientWidth+1",4);
    }

    private void search() throws Exception {
        js("document.querySelector('#tabs [data-id=search]').click()");
        until("empty search","document.querySelector('#query')&&!document.querySelector('#results .row')",6);
        js("document.querySelector('#query').value='Капитанская дочка';document.querySelector('#find').requestSubmit()");
        until("online results","document.querySelector('#results [data-act=download]')",40);
        SystemClock.sleep(2000);
        results.append("\n").append(js("document.querySelector('#results').innerText.slice(0,240)"));
        if (mode.equals("search")) return;
        js("document.querySelector('#results [data-act=download]').click()");
        until("downloaded and opened", "document.querySelector('#page,#bookname')",95);
        until("downloaded offline","JSON.parse(localStorage['epos.offline']).length>0",10);
        results.append("\n").append(js("document.querySelector('#toast').textContent"));
    }

    private void longBook() throws Exception {
        // Reflow while a 100-chapter book is still being counted. No network.
        js("(()=>{const line='Мимо окон проплывали деревья и крыши домов, а за рекой в утреннем свете медленно поднимался туман. ';"
          +"const text=Array.from({length:100},(_,i)=>'Глава '+(i+1)+'\\n\\n'+('День '+(i+1)+'. '+line.repeat(4)+'\\n').repeat(24)).join('\\n');"
          +"const input=document.querySelector('#upload'),dt=new DataTransfer();dt.items.add(new File([text,'Конец. № '+Date.now()],'Большая книга.txt',{type:'text/plain'}));"
          +"input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()");
        until("long book opened","document.querySelector('#page h2')?.textContent==='Глава 1'",20);
        js("window.startQA=performance.now();window.rangeQA=document.querySelector('#position');window.labelQA=document.querySelector('#page-count');"
          +"document.querySelector('[data-act=next]').click();document.querySelector('[data-act=type]').click();"
          +"for(let i=0;i<3;i++)document.querySelector('[data-id=\"size:1\"]').click();"
          +"window.turnedQA=document.querySelector('#page').style.transform.includes('-');"
          +"window.scrubQA=!rangeQA.disabled && rangeQA.min==='0';rangeQA.value=495;rangeQA.dispatchEvent(new Event('input'));rangeQA.dispatchEvent(new Event('change'))");
        until("reading stays available during reflow","turnedQA && scrubQA && document.querySelector('#page h2').textContent==='Глава 50'",6);
        until("1,000+ pages after rapid reflow","+rangeQA.max>1000 && labelQA.textContent===rangeQA.value+' из '+rangeQA.max",45);
        results.append("\n").append(js("[labelQA.textContent,Math.round(performance.now()-startQA)+' ms']"));
        button("close");
        until("reading again","!document.querySelector('.sheet')",6);
        js("window.endQA=rangeQA.max;rangeQA.value=1001;rangeQA.dispatchEvent(new Event('change'))");
        until("seek to page 1001","labelQA.textContent==='1001 из '+endQA && document.querySelector('#page h2').textContent!=='Глава 1'",5);
        button("next");
        until("page 1002","labelQA.textContent==='1002 из '+endQA",5);
        js("rangeQA.value=endQA;rangeQA.dispatchEvent(new Event('change'))");
        until("last chapter","document.querySelector('#page h2').textContent==='Глава 100' && labelQA.textContent===endQA+' из '+endQA",5);
        js("document.querySelector('[data-act=type]').click();for(let i=0;i<3;i++)document.querySelector('[data-id=\"size:-1\"]').click();"
          +"document.querySelector('.sheet .close').click()");
        until("settings dismissed while counting","!document.querySelector('.sheet')",5);
        button("back");
        until("close while counting","!document.querySelector('#page') && !document.querySelector('.page-measure') && !document.querySelector('#page-count')",6);
        until("settings saved","JSON.parse(localStorage['epos.pending']||'[]').length===0",12);
    }

    private void query(String q) throws Exception {
        android.util.Log.i("EposQA","Search "+q);
        js("document.querySelector('#query').value="+org.json.JSONObject.quote(q)+";document.querySelector('#find').requestSubmit()");
    }

    private void discovery() throws Exception {
        js("document.querySelector('#tabs [data-id=search]').click()");
        until("no recommendations before input","document.querySelector('#query')&&!document.querySelector('#results button')",6);
        js("(()=>{const b=document.querySelector('#query');b.value='сталк';b.dispatchEvent(new Event('input',{bubbles:true}))})()");
        until("local prefix suggestions","document.querySelector('.series-card strong')?.textContent==='S.T.A.L.K.E.R.'&&document.querySelector('[data-act=suggest]')",6);
        query("стлакер");
        until("one-word typo","document.querySelector('.search-scope')?.innerText.includes('Сталкер') && document.querySelector('.series-card strong')?.textContent==='S.T.A.L.K.E.R.'",5);
        js("document.querySelector('.series-card').click()");
        until("multiple authors and subcycles","document.querySelectorAll('.volumes li').length>300&&document.querySelector('#series-filter')",7);
        js("(()=>{const el=document.querySelector('#series-filter');el.value='орехов';el.dispatchEvent(new Event('input',{bubbles:true}))})()");
        until("pseudonym inside series","document.querySelectorAll('.volumes li:not([hidden])').length>=3&&document.querySelector('.volumes').innerText.includes('Зона поражения')&&!document.querySelector('.volumes').innerText.includes('Тени Чернобыля')",7);
        runOnMainSync(() -> activity.onBackPressed());
        until("close filter","!document.querySelector('.series-view')",6);
        query("cnfkrth");
        until("keyboard layout","document.querySelector('.series-card strong')?.textContent==='S.T.A.L.K.E.R.'",5);
        query("книги про зону отчуждения");
        until("topic match","document.querySelector('.series-card strong')?.textContent==='S.T.A.L.K.E.R.'",6);
        query("Парси Джексон");
        until("second series replaces previous results","document.querySelector('.series-card strong')?.textContent.includes('Перси Джексон')&&!document.querySelector('#results').innerText.includes('S.T.A.L.K.E.R.')",7);
        js("document.querySelector('[data-act=clear]').click()");
        until("cleared suggestions","!document.querySelector('#results button')",5);
    }

    // Measure the actual Android server without reloading the process between
    // queries. A successful empty reply is different from a failed provider.
    private void sourceTiming() throws Exception {
        for (String q : new String[]{"Лава","Братья Карамазовы","Сталкер"}) {
            results.append("\n").append(q);
            js("(()=>{const start=performance.now();window.eposTiming={done:false,rows:[],error:false};"
              +"const log=window.eposTiming; (async()=>{"
              +"const ids=new Set((await (await fetch('/api/sources')).json()).filter(p=>p.torrent).map(p=>p.id));"
              +"const res=await fetch('/api/search?lang=ru&stream=1&q='+encodeURIComponent("+org.json.JSONObject.quote(q)+"));"
              +"if(!res.ok)throw Error();const reader=res.body.getReader(),d=new TextDecoder();let pending='';"
              +"for(;;){const {done,value}=await reader.read();if(done)break;"
              +"pending+=d.decode(value,{stream:true});const lines=pending.split('\\n');pending=lines.pop();"
              +"for(const line of lines.filter(Boolean)){const p=JSON.parse(line);if(!ids.has(p.id))continue;"
              +"log.rows.push([p.id,Math.round(performance.now()-start),p.ok?p.books.length:'failed'])}}"
              +"})().catch(()=>log.error=true).finally(()=>log.done=true)})()");
            until("search stream ended","window.eposTiming.done",65);
            results.append("\n").append(js("window.eposTiming.rows"));
            until("all six tracker statuses", "!window.eposTiming.error && new Set(window.eposTiming.rows.map(r=>r[0])).size===6",3);
        }
    }

    private void sources() throws Exception {
        js("document.querySelector('#tabs [data-id=search]').click()");
        until("empty initial screen", "document.querySelector('#query')&&!document.querySelector('#results .row')",7);
        query("Братья Карамазовы");
        until("Russian book with a download action", "document.querySelector('#results .row b')?.textContent==='Братья Карамазовы'&&document.querySelector('#results .row [data-act=download]')",40);
        js("document.querySelector('[data-act=sources]').click()");
        until("23 sources, 6 torrent sources", "document.querySelectorAll('#source-stats .source-state').length===23&&document.querySelector('#source-stats')?.textContent.includes('из 6')&&document.querySelector('#source-stats').innerText.includes('Флибуста')",8);
        until("NNM and Booktracker verified a release", "['NNM-Club','Книжный трекер'].every(n=>[...document.querySelectorAll('#source-stats .source-state')].some(r=>r.innerText.includes(n)&&r.innerText.includes('Раздач')))",30);
        results.append("\n").append(js("document.querySelector('#source-stats')?.innerText.slice(0,295)"));
        runOnMainSync(() -> activity.onBackPressed());
        until("close source list","!document.querySelector('#source-stats')",7);
        query("Лава");
        until("DDGroup title", "document.querySelector('#results')?.innerText.includes('Дмитрюк')",35);
        js("document.querySelector('[data-act=sources]').click()");
        until("DDGroup verified a release", "[...document.querySelectorAll('#source-stats .source-state')].some(r=>r.innerText.includes('DDGroupClub')&&r.innerText.includes('Раздач'))",15);
        results.append("\n").append(js("document.querySelector('#source-stats')?.innerText.slice(0,295)"));
    }

    private void flibusta() throws Exception {
        js("document.querySelector('#tabs [data-id=search]').click()");
        until("empty search before typing","document.querySelector('#query')&&!document.querySelector('#results .row')",8);
        query("Капитанская дочка");
        button("sources");
        String row="[...document.querySelectorAll('#source-stats .source-state')].find(b=>b.innerText.includes('Флибуста'))";
        until("one Flibusta among 23 sources","document.querySelectorAll('#source-stats .source-state').length===23 && "+row,8);
        until("live Russian Flibusta results","/Найдено [1-9]/.test(("+row+")?.innerText)",40);
        results.append("\n").append(js("("+row+").innerText"));
        button("close");
        until("return to results","!document.querySelector('#source-stats')",8);
        String work="[...document.querySelectorAll('#results .row-open')].find(b=>b.querySelector('b').innerText==='Капитанская дочка' && b.innerText.includes('Пушкин'))";
        until("Pushkin edition",work,8);
        js("("+work+").click()");
        until("Flibusta edition offered","document.querySelector('.sheet [data-id=\"flibusta-270213\"]')",10);
        js("document.querySelector('.sheet details summary')?.click();document.querySelector('.sheet [data-act=info][data-id=\"flibusta-270213\"]')?.click()");
        until("download directly from the selected library","document.querySelector('.detail .eyebrow')?.textContent.includes('Флибуста') && document.querySelector('.detail [data-act=download][data-id=\"flibusta-270213\"]')",6);
        js("document.querySelector('.detail [data-act=download]').click()");
        until("downloaded the selected FB2 from Flibusta","document.querySelector('#bookname')?.dataset.id==='flibusta-270213' && document.querySelector('#page p')",90);
        until("book saved locally with page count","JSON.parse(localStorage['epos.offline']).includes('flibusta-270213') && document.querySelector('#position').min==='1' && +document.querySelector('#position').max>20",30);
        results.append("\n").append(js("[document.querySelector('#bookname').textContent,document.querySelector('#page-count').textContent]"));
        advanceFlibusta();
    }

    private void advanceFlibusta() throws Exception {
        button("next");
        until("turn the page","Number(document.querySelector('#position').value)>1",6);
        results.append("\n").append(js("[document.querySelector('#page-count').textContent,JSON.parse(localStorage['epos.state']).progress['flibusta-270213']]"));
        until("saved position on the device","JSON.parse(localStorage['epos.state']).progress['flibusta-270213'].offset>0 && JSON.parse(localStorage['epos.pending']||'[]').length===0",8);
    }

    private void collectionSearch() throws Exception {
        js("document.querySelector('#tabs [data-id=search]').click()");
        query("Сталкер");
        until("verified book files in one collection","document.querySelectorAll('#results .row').length>=25&&document.querySelector('[data-act=search-more]')&&document.querySelector('#results').innerText.includes('Зона поражения')",45);
        results.append("\n").append(js("document.querySelector('#results').innerText.slice(0,300)"));
        js("document.querySelector('[data-act=search-more]').click()");
        until("next page","document.querySelectorAll('#results .row').length>30",8);
        js("document.querySelector('.series-card').click()");
        until("file linked to correct volume","document.querySelector('[aria-label=\"Скачать «Зона поражения»\"]')",8);
        runOnMainSync(() -> activity.onBackPressed());
        until("close chronology","!document.querySelector('.series-view')",6);
        query("сталкер зона поражен");
        until("filter by incomplete title","document.querySelector('#results .row b')?.textContent==='Зона поражения'&&document.querySelector('#results [data-act=download]')",35);
        js("document.querySelector('[data-act=sources]').click()");
        until("trackers status","document.querySelector('#source-stats')?.textContent.includes('из 6')",6);
        results.append("\n").append(js("document.querySelector('#source-stats').innerText.slice(0,150)"));
    }

    private void series() throws Exception {
        js("document.querySelector('#tabs [data-id=search]').click()");
        until("no initial series","document.querySelector('#query')&&!document.querySelector('.series-card')",5);
        query("Метро 2034");
        until("middle book 2 of 3","document.querySelector('.series-card')?.innerText.includes('Книга 2 из 3')",30);
        js("document.querySelector('.series-card').click()");
        until("trilogy and selected part","document.querySelectorAll('.volumes li').length===3&&document.querySelector('.volumes [aria-current] b')?.textContent==='Метро 2034'",6);
        results.append("\n").append(js("document.querySelector('.series-view').innerText.slice(0,200)"));
        if(mode.equals("cached"))return;
        runOnMainSync(() -> activity.onBackPressed());
        until("closed series","!document.querySelector('.series-view')",5);
        query("Последнее желание");
        until("Witcher reading order","document.querySelector('.series-card')?.innerText.includes('Книга 1 из 9')",24);
        js("document.querySelector('.series-card').click()");
        until("Witcher book 1","document.querySelector('.volume b')?.textContent==='Последнее желание'",6);
        js("document.querySelector('[data-order=timeline]').click()");
        until("story chronology","document.querySelector('.volume b')?.textContent==='Перекрёсток воронов'&&document.querySelector('.volumes [aria-current] b')?.textContent==='Последнее желание'",5);
        js("document.querySelector('[data-order=publication]').click()");
        until("publication order","document.querySelector('.volume b')?.textContent==='Меч Предназначения'",5);
        js("document.querySelector('[data-order=main]').click()");
        until("enter title search","document.querySelector('.volumes [data-act=series-find][data-index=\"1\"]')",8);
        String title=js("document.querySelector('.volumes [data-act=series-find][data-index=\"1\"] b').textContent");
        if(!title.contains("Меч Предназначения")) throw new AssertionError("Expected the second book");
        js("document.querySelector('.volumes [data-act=series-find][data-index=\"1\"]').click()");
        until("found next book","!document.querySelector('.series-view')&&document.querySelector('#query')?.value==="+title,6);
        runOnMainSync(() -> activity.onBackPressed());
        until("back to series","document.querySelector('.volumes [aria-current] b')?.textContent==='Последнее желание'&&document.querySelector('#query')?.value==='Последнее желание'",6);
        runOnMainSync(() -> activity.onBackPressed());
        until("back to original search","!document.querySelector('.series-view')&&document.querySelector('#query')?.value==='Последнее желание'",6);
        query("Ведьмак");
        until("disambiguated series","document.querySelector('.series-card strong')?.textContent==='Ведьмак'&&document.querySelector('.series-card')?.innerText.includes('9 книг')",20);
        query("Гарри Поттер и узник Азкабана");
        query("Перси Джексон");
        until("Percy Jackson","document.querySelector('.series-card')?.innerText.includes('Перси Джексон')",30);
        js("document.querySelector('.series-card').click()");
        until("seven novels","document.querySelectorAll('.volumes li').length===7&&document.querySelector('.volume b')?.textContent.includes('похититель молний')",6);
        until("fits screen","document.documentElement.scrollWidth===innerWidth&&document.querySelector('.sheet-body').scrollWidth<=document.querySelector('.sheet-body').clientWidth+1",5);
        results.append("\n").append(js("document.querySelector('.series-view').innerText.slice(0,390)"));
    }

    private void catalogContext() throws Exception {
        js("document.querySelector('#tabs [data-id=search]').click()");
        until("empty search","document.querySelector('#query')&&!document.querySelector('#results button')",6);
        query("Герои Олимпа 2");
        until("unbundled volume by number","document.querySelector('.series-card')?.innerText.includes('Книга 2 из 5')&&document.querySelector('.search-scope')?.innerText.includes('Сын Нептуна')",22);
        button("series");
        until("highlighted the selected book","document.querySelector('.volumes [aria-current] b')?.textContent==='Сын Нептуна'",6);
        runOnMainSync(() -> activity.onBackPressed());
        until("back to results","!document.querySelector('.series-view')",5);
        query("Хроники Амбера 2");
        until("books inside nested cycles","document.querySelector('.series-card')?.innerText.includes('Книга 2 из 10')&&document.querySelector('.search-scope')?.innerText.includes('Ружья Авалона')",22);
        query("Герои Олимпа метка");
        until("title fragment after switching series","document.querySelector('.series-card')?.innerText.includes('Книга 3 из 5')&&document.querySelector('.search-scope')?.innerText.includes('Метка Афины')",15);
        query("Вселенная Метро 2033 Дьяков");
        until("author inside a shared series","document.querySelector('.series-card')?.innerText.includes('Книги по годам')&&document.querySelector('.series-card strong')?.textContent.includes('Метро 2033')",22);
        button("series");
        until("large shared series","document.querySelectorAll('.volumes li').length>80&&document.querySelector('#series-filter')",6);
        until("author from query in filter","document.querySelector('#series-filter').value.toLowerCase()==='дьяков'",5);
        until("real author and works in catalogue","document.querySelectorAll('.volumes li:not([hidden])').length>=3&&document.querySelector('.volumes').innerText.includes('К свету')",7);
        runOnMainSync(() -> activity.onBackPressed());
        until("series closed","!document.querySelector('.series-view')",5);
        query("Герои Олимпа 99");
        until("invalid number stays untouched","document.querySelector('#query')?.value==='Герои Олимпа 99'&&!document.querySelector('.search-scope')&&!document.querySelector('.series-card')",6);
        query("Тёмная башня 2");
        until("same selector works for another writer","document.querySelector('.series-card')?.innerText.includes('Книга 2 из')&&document.querySelector('.search-scope')?.innerText.includes('Извлечение троих')",22);
        button("literal");
        until("literal search removes correction","!document.querySelector('.search-scope')&&!document.querySelector('.series-card')&&document.querySelector('#query')?.value==='Тёмная башня 2'",6);
        query("Тёмная Башня");
        until("same title selects the entire cycle","document.querySelector('.series-card')?.innerText.includes('8 книг')",10);
        button("series");
        until("no volume selected by default","document.querySelectorAll('.volumes li').length===8&&!document.querySelector('.volumes [aria-current]')",6);
        js("document.querySelector('.volumes [data-volume=\"6\"] .volume').click()");
        until("explicit selection keeps the seventh book","document.querySelector('.series-card')?.innerText.includes('Книга 7 из 8')&&document.querySelector('.search-scope')?.innerText.includes('Тёмная Башня')",10);
    }

    // Live metadata only. Do not initiate a transfer of a book.
    private void catalogueResults() throws Exception {
        js("document.querySelector('#tabs [data-id=search]').click()");
        query("Герои Олимпа 2");
        until("file for the requested volume","document.querySelector('#results .row b')?.textContent==='Сын Нептуна'&&document.querySelector('#results [data-act=download]')&&document.querySelector('.series-card')?.innerText.includes('Книга 2 из 5')",35);
        query("Дозоры");
        until("one-word series in reading order","document.querySelector('.series-card strong')?.textContent==='Дозоры'&&[...document.querySelectorAll('#results .row b')].map(b=>b.textContent).join('|')==='Ночной Дозор|Дневной Дозор|Сумеречный Дозор|Последний Дозор|Новый Дозор|Шестой Дозор'",40);
        query("книги про Роланда из Гилеада");
        until("live topic suggestion","document.querySelector('[data-act=suggest][data-query=\"Тёмная Башня\"]')&&document.querySelector('#results').innerText.includes('Серия по теме')",22);
        js("document.querySelector('[data-act=suggest][data-query=\"Тёмная Башня\"]').click()");
        until("topic opens the cycle","document.querySelector('.series-card strong')?.textContent==='Тёмная Башня'&&document.querySelector('.series-card')?.innerText.includes('8 книг')",20);
    }

    private void cachedContext() throws Exception {
        js("document.querySelector('#tabs [data-id=search]').click()");
        until("no cached suggestions before typing","document.querySelector('#query')&&!document.querySelector('#results button')",6);
        js("(()=>{const b=document.querySelector('#query');b.value='герои оли';b.dispatchEvent(new Event('input',{bubbles:true}))})()");
        until("cached hints","document.querySelector('[data-act=suggest][data-query=\"Герои Олимпа\"]')",4);
        query("Герои Олимпа 4");
        until("offline number in unbundled series","document.querySelector('.series-card')?.innerText.includes('Книга 4 из 5')&&document.querySelector('.search-scope')?.innerText.includes('Дом Аида')",5);
        query("Хроники Амбера ружья");
        until("offline title fragment in nested cycle","document.querySelector('.series-card')?.innerText.includes('Книга 2 из 10')&&document.querySelector('.search-scope')?.innerText.includes('Ружья Авалона')",5);
    }

    private void rapidQueries() throws Exception {
        js("document.querySelector('#tabs [data-id=search]').click()");
        until("ready for fast search","document.querySelector('#query')",4);
        String[] trials = {"Метро 2034","Ведьмак","Перси Джексон","Гарри Поттер и узник Азкабана"};
        for(int i=0;i<12;i++){
            query(trials[i%trials.length]);
            if (i%4==0) SystemClock.sleep(295);
            else if(i%3==0) SystemClock.sleep(90);
        }
        query("Герои Олимпа");
        until("live series outside built-in index","document.querySelector('.series-card strong')?.textContent==='Герои Олимпа'",25);
        SystemClock.sleep(1500);
        until("no stale results after fast submits", "document.querySelector('#query')?.value==='Герои Олимпа'&&document.querySelector('.series-card strong')?.textContent==='Герои Олимпа'",5);
        js("document.querySelector('.series-card').click()");
        until("live cycle has its five novels","document.querySelectorAll('.volumes li').length===5",6);
    }

    private void button(String name) throws Exception {
        js("document.querySelector('[data-act="+name+"]').click()");
    }

    // The platform activity is intercepted with a deterministic SAF response.
    // WebView, the activity callback, folder enumeration and actual content
    // provider streams are all exercised by the release APK.
    private void pick(String option, String... documents) throws Exception {
        boolean tree=option.equals("folder");
        String authority="ru.epos.reader.tests.fixture";
        Intent data=new Intent().addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if(tree) data.setData(DocumentsContract.buildTreeDocumentUri(authority,"root"));
        else{
            Uri first=DocumentsContract.buildDocumentUri(authority,documents[0]);
            if(documents.length==1)data.setData(first);
            else{
                ClipData clip=ClipData.newRawUri("Books",first);
                for(int i=1;i<documents.length;i++)clip.addItem(new ClipData.Item(
                    DocumentsContract.buildDocumentUri(authority,documents[i])));
                data.setClipData(clip);
            }
        }
        IntentFilter filter=new IntentFilter(tree?Intent.ACTION_OPEN_DOCUMENT_TREE:Intent.ACTION_OPEN_DOCUMENT);
        filter.addCategory(Intent.CATEGORY_OPENABLE);
        if(!tree)filter.addDataType("*/*");
        ActivityMonitor monitor=addMonitor(filter,new ActivityResult(Activity.RESULT_OK,data),true);
        try{
            js("document.addEventListener('change',e=>{if(e.target.files)window.selectedFixture=Array.from(e.target.files,f=>[f.name,f.webkitRelativePath,f.size,f.type])},{once:true,capture:true})");
            String name="transfer-"+option;
            until("picker visible "+option,"document.querySelector('[data-act="+name+"]')",5);
            SystemClock.sleep(260);
            String target=js("(()=>{const b=document.querySelector('[data-act="+name+"]');b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();return [(r.left+r.width/2)*devicePixelRatio,(r.top+r.height/2)*devicePixelRatio]})()");
            org.json.JSONArray pt=new org.json.JSONArray(target);
            float x=(float)pt.getDouble(0),y=(float)pt.getDouble(1);
            runOnMainSync(()->{
                long now=SystemClock.uptimeMillis();
                MotionEvent down=MotionEvent.obtain(now,now,MotionEvent.ACTION_DOWN,x,y,0);
                MotionEvent up=MotionEvent.obtain(now,now+80,MotionEvent.ACTION_UP,x,y,0);
                view.dispatchTouchEvent(down);view.dispatchTouchEvent(up);
                down.recycle();up.recycle();
            });
            for(int i=0;i<40&&monitor.getHits()==0;i++)SystemClock.sleep(100);
            if(monitor.getHits()!=1)throw new AssertionError("System picker "+option+" "+target+" "+js("document.body.innerText.slice(-280)"));
        }finally{removeMonitor(monitor);}
        until("result "+option,"document.querySelector('#transfer-start')||document.querySelector('.transfer-errors')||document.querySelector('.sheet h2').innerText==='Нет книг для переноса'",35);
        results.append("\nFixtures ").append(js("window.selectedFixture"));
        results.append("\n").append(js("document.querySelector('.transfer-errors')?.textContent||'ok'"));
        until("preview "+option,"document.querySelector('#transfer-start')",3);
        results.append("\n").append(js("document.querySelector('.transfer-summary').innerText"));
    }
    private void transferMenu() throws Exception {
        js("document.querySelector('#tabs [data-id=library]').click()");
        button("add");button("transfer");
        until("library transfer menu","document.querySelector('[data-act=transfer-folder]')",5);
    }
    private void finishTransfer() throws Exception {
        button("transfer-start");
        until("transfer report","document.querySelector('[data-act=transfer-done]')",40);
        results.append("\n").append(js("document.querySelector('.sheet-body').innerText.slice(0,380)"));
        button("transfer-done");
        until("library opened","document.querySelector('#tabs [data-id=library][aria-current]')",5);
    }
    private void transfer() throws Exception {
        transferMenu();
        pick("list","backup");
        until("one ReadEra record","document.querySelectorAll('[data-pick]').length===1 && document.querySelector('.transfer-preview').innerText.includes('ReadEra')",5);
        finishTransfer();
        String state="JSON.parse(localStorage['epos.state'])";
        String book=state+".library.find(b=>b.title==='Море')";
        until("placeholder before file",book+"?.source==='readera' && "+state+".progress["+book+".id]?.percent===36",6);
        js("window.legacyId="+book+".id");
        transferMenu();
        pick("folder");
        until("folder and subfolder without cover","document.querySelectorAll('[data-pick]').length===2&&document.querySelector('.transfer-preview').innerText.includes('Холм')",6);
        finishTransfer();
        until("matching file attached",book+".id===window.legacyId && "+book+".source==='file' && "+state+".progress[window.legacyId]?.percent===36",8);
        transferMenu();
        pick("list","csv","tsv");
        until("two selections from the Android picker","document.querySelectorAll('[data-pick]').length===3",5);
        js("document.querySelectorAll('[data-pick]')[1].click()");
        until("preview deselection","document.querySelector('#transfer-start').innerText.includes('2')",5);
        finishTransfer();
        until("two chosen statuses and ignored row",state+".library.some(b=>b.title==='Свет'&&"+state+".progress[b.id]?.percent===100) && "+state+".library.some(b=>b.title==='Парк'&&"+state+".progress[b.id]?.percent===47) && !"+state+".library.some(b=>b.title==='Дороги')",5);
        transferMenu();
        pick("list","pro","pos");
        until("merged Moon companion preview","document.querySelectorAll('[data-pick]').length===1",5);
        finishTransfer();
        until("Moon archive and position",state+".library.filter(b=>b.title==='Роса').length===1&&"+state+".library.some(b=>b.title==='Роса'&&"+state+".progress[b.id]?.percent===53.4)&&"+state+".bookmarks.some(m=>m.quote==='Утренняя прохлада')",12);
        transferMenu();
        pick("folder");
        finishTransfer();
        until("duplicate folder skipped",state+".library.filter(b=>b.title==='Море'||b.title==='Холм').length===2",5);
        checkTransfer();
    }
    private void checkTransfer() throws Exception {
        String state="JSON.parse(localStorage['epos.state'])";
        until("restored book after transfer",state+".library.some(b=>b.title==='Море'&&b.source==='file')",5);
        js("document.querySelector('#tabs [data-id=marks]').click()");
        until("restored imported quote","[...document.querySelectorAll('[data-act=mark]')].some(b=>b.innerText.includes('Важное место'))",5);
        js("[...document.querySelectorAll('[data-act=mark]')].find(b=>b.innerText.includes('Важное место')).click()");
        until("imported mark opens the right chapter","document.querySelector('#page')?.innerText.includes('Ветер нёс запах сосен')",8);
        until("existing pre-upgrade library retained",state+".library.some(b=>b.title==='Проверка Эпос'&&"+state+".bookmarks.some(m=>m.bookId===b.id))",6);
    }

    private void mixedTransfer() throws Exception {
        transferMenu();
        pick("list","live","notes","invalid");
        until("HTML rows and a broken report","document.querySelectorAll('[data-pick]').length===2&&document.querySelector('.transfer-errors')&&document.querySelector('.transfer-preview').innerText.includes('LiveLib')&&document.querySelector('.transfer-preview').innerText.includes('PocketBook')",5);
        button("transfer-more");
        pick("files","forest");
        until("file added to draft","document.querySelectorAll('[data-pick]').length===3",5);
        finishTransfer();
        String state="JSON.parse(localStorage['epos.state'])";
        String id=state+".library.find(b=>b.title==='Лес')?.id";
        until("mixed file & notes bound once",state+".library.filter(b=>b.title==='Лес').length===1 && "+state+".library.some(b=>b.title==='Лес'&&b.source==='file'&&b.author==='Алла Миронова') && "+state+".progress["+id+"]?.percent===100 && "+state+".bookmarks.some(m=>m.bookId==="+id+"&&m.quote.includes('Лес у реки')&&!m.locator)",8);
    }
    private void sharedBooks() throws Exception {
        Intent toApp=new Intent(Intent.ACTION_SEND_MULTIPLE)
            .setClassName("ru.epos.reader","ru.epos.reader.MainActivity")
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).setType("text/plain");
        java.util.ArrayList<Uri> files=new java.util.ArrayList<>();
        for(String name:new String[]{"sea","hill"})
            files.add(DocumentsContract.buildDocumentUri("ru.epos.reader.tests.fixture",name));
        toApp.putParcelableArrayListExtra(Intent.EXTRA_STREAM,files);
        runOnMainSync(()->activity.startActivity(toApp));
        until("incoming share asks first","document.querySelector('[data-act=transfer-shared]')&&document.querySelector('.sheet-body').innerText.includes('2')",10);
        String state="JSON.parse(localStorage['epos.state'])";
        js("window.lengthBefore="+state+".library.length");
        SystemClock.sleep(320);
        String xy=js("(()=>{const b=document.querySelector('[data-act=transfer-shared]').getBoundingClientRect();return [(b.left+b.width/2)*devicePixelRatio,(b.top+b.height/2)*devicePixelRatio]})()");
        org.json.JSONArray pt=new org.json.JSONArray(xy);
        float x=(float)pt.getDouble(0),y=(float)pt.getDouble(1);
        runOnMainSync(()->{
            long now=SystemClock.uptimeMillis();
            MotionEvent down=MotionEvent.obtain(now,now,MotionEvent.ACTION_DOWN,x,y,0);
            MotionEvent up=MotionEvent.obtain(now,now+80,MotionEvent.ACTION_UP,x,y,0);
            view.dispatchTouchEvent(down);view.dispatchTouchEvent(up);
            down.recycle();up.recycle();
        });
        until("received shared files","document.querySelectorAll('[data-pick]').length===2&&document.querySelector('.transfer-preview').innerText.includes('Холм')",15);
        button("close");
        until("cancelling keeps shelf unchanged","!document.querySelector('.sheet')&&"+state+".library.length===window.lengthBefore",5);
        Intent text=new Intent(Intent.ACTION_SEND).setClassName("ru.epos.reader","ru.epos.reader.MainActivity")
            .setType("text/plain").putExtra(Intent.EXTRA_TEXT,"Эхо — Ирина\nТуман — Алина");
        runOnMainSync(()->activity.startActivity(text));
        until("received shared text","document.querySelector('#transfer-text')?.value.includes('Эхо')",8);
        button("transfer-text");
        until("preview shared list","document.querySelectorAll('[data-pick]').length===2",5);
        button("close");
    }

    private void reopen() throws Exception {
        boolean fromFlibusta=mode.startsWith("flibusta");
        String selector="#main [data-act=open]"+(fromFlibusta?"[data-id=\"flibusta-270213\"]":"");
        js("document.querySelector('#tabs [data-id=library]').click()");
        until("book on shelf","document.querySelector('"+selector+"')",6);
        results.append("\n").append(js("document.querySelector('#main').innerText.slice(0,200)"));
        js("document.querySelector('"+selector+"').click()");
        until("saved book readable","document.querySelector('#bookname')",12);
        if (mode.equals("flibustaturn")) {
            until("loaded page numbers","document.querySelector('#position')?.min==='1' && +document.querySelector('#position').max>20",18);
            results.append("\n").append(js("[document.querySelector('#page-count').textContent,JSON.parse(localStorage['epos.state']).progress['flibusta-270213']]"));
            advanceFlibusta();
        } else if (fromFlibusta) {
            until("reopened the saved edition offline","!navigator.onLine && document.querySelector('#bookname').dataset.id==='flibusta-270213' && document.querySelector('#page p')",12);
            until("restored pagination","Number(document.querySelector('#position')?.max)>20 && Number(document.querySelector('#position')?.value)>1",18);
            results.append("\n").append(js("document.querySelector('#page-count').textContent"));
        }
        results.append("\n").append(js("document.querySelector('#bookname').innerText"));
    }

    private void firstOpen() throws Exception {
        if (mode.equals("firstshare")) {
            until("incoming book list has priority","document.querySelector('#transfer-text')?.value.includes('Проверка передачи')"
                + " && !document.querySelector('#installed-notes') && EposUpdates.pendingNotesVersion()!==''",8);
            button("close");
        }
        if (!mode.equals("firstquiet")) {
            until("installed release opens automatically","document.querySelector('[role=dialog][aria-label=\"Что нового\"] #installed-notes li')"
                + " && document.querySelector('#installed-notes h4').textContent.includes(JSON.parse(EposUpdates.state()).current)"
                + " && !document.querySelector('#installed-notes [data-act=update-install]')",10);
            until("marked seen before dismissing","EposUpdates.pendingNotesVersion()===''",5);
            SystemClock.sleep(450);
            if (mode.equals("firstleave")) return;
            if (mode.equals("firstshare")) runOnMainSync(() -> activity.onBackPressed());
            else {
                captureReader("update-first");
                js("document.querySelector('#installed-notes .primary').click()");
            }
        }
        until("home unobstructed","!document.querySelector('#overlay > *') && !document.querySelector('#main').inert"
            + " && EposUpdates.pendingNotesVersion()===''",6);
        js("document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('epos-update'))");
        SystemClock.sleep(650);
        until("no repeated announcement","!document.querySelector('#installed-notes') && !history.state?.sheet",4);
        button("updates");
        until("notes can be reopened manually","document.querySelector('#update-details .release-notes li')",6);
        button("close");
        until("manual close does not repeat","!document.querySelector('#overlay > *')",6);
    }

    private void notes() throws Exception {
        if (mode.equals("updatenotesrefresh")) {
            js("window.previousCheck=updateState().checked");
            button("updates");
            button("update-check");
            until("latest release fetched","updateState().checked>previousCheck",35);
            button("close");
            until("menu closed","!document.querySelector('#update-details')",6);
        }
        js("window.originalUpdate=updateState()");
        boolean available="true".equals(js("Boolean(originalUpdate.version)"));
        if (available) {
            until("visible preview on Home","document.querySelector('.update-preview')?.innerText.includes('Что нового')",6);
            js("document.querySelector('#app-update .update-info').click()");
        } else button("updates");
        until("release notes in reader","originalUpdate.notes && document.querySelector('#update-details .release-notes li')"
            + " && !document.querySelector('#update-details a, #update-details img')"
            + " && document.querySelector('#update-details h3').innerText.includes(originalUpdate.version || originalUpdate.current)",8);
        until("preview starts no transfer","updateState().phase===originalUpdate.phase && updateState().checked===originalUpdate.checked"
            + " && !document.querySelector('#update-details progress') && !!document.querySelector('#update-details [data-act=update-install]')===!!originalUpdate.version",5);
        until("text fits the sheet","document.fonts.status==='loaded' && document.querySelector('.sheet-body').scrollWidth<=document.querySelector('.sheet-body').clientWidth",6);
        SystemClock.sleep(400);
        if (mode.equals("updatenotesoffline")) {
            button("update-check");
            until("cached changes survive failed check","updateState().phase==='offline' && updateState().notes===originalUpdate.notes"
                + " && document.querySelector('#update-details .release-notes li')",35);
        } else captureReader(available?"update-before":"update-current");
        button("close");
        until("closed without downloading","!document.querySelector('#update-details') && !document.querySelector('#app-update progress')",6);
    }

    private void updates() throws Exception {
        until("updates available from Home", "window.EposUpdates && document.querySelector('[data-act=updates]')",8);
        js("window.updateState=()=>JSON.parse(EposUpdates.state())");
        until("automatic check finished","!['idle','checking'].includes(updateState().phase)",32);
        results.append("\n").append(js("(({current,version,phase,notes})=>({current,version,phase,description:notes?.length}))(updateState())"));
        if (mode.startsWith("updatenotes")) { notes(); return; }
        if (mode.equals("updateoffline")) {
            button("updates");
            button("update-check");
            until("offline failure is contained","updateState().phase==='offline' && document.querySelector('#update-details').innerText.includes('GitHub')",30);
            button("close");
            until("home still usable","!document.querySelector('#update-details') && document.querySelector('#tabs')",6);
            return;
        }
        if (mode.equals("updatecurrent")) {
            button("updates");
            until("no obsolete update offered","!document.querySelector('[data-act=update-install]') && document.querySelector('#update-details').innerText.includes('последняя версия')",5);
            js("window.lastCheck=updateState().checked");
            button("update-check");
            until("manual refresh bypasses cache","updateState().phase==='current' && updateState().checked>lastCheck",36);
            return;
        }
        until("new release found","updateState().version && document.querySelector('#app-update [data-act=update-install]')",6);
        if (mode.equals("updateavailable")) {
            button("updates");
            until("update details","document.querySelector('#update-details').innerText.includes(updateState().version) && document.querySelector('#update-details [data-act=update-install]')",5);
            return;
        }
        if (!Build.PRODUCT.startsWith("sdk_") || !"ranchu".equals(Build.HARDWARE))
            throw new AssertionError("Use a disposable SDK emulator only");
        button("update-install");
        if (mode.equals("updatedeny")) {
            until("denial leaves library usable","updateState().phase==='denied' && document.querySelector('#app-update [data-act=update-install]')",120);
            return;
        }
        until("download starts after permission","updateState().phase==='downloading' && document.querySelector('#app-update progress')",120);
        if (mode.equals("updatecancel")) {
            button("update-cancel");
            until("cancel before installing","updateState().phase==='available' && !document.querySelector('#app-update progress')",8);
            return;
        }
        until("downloaded and verified","['installing','installFailed','downloadFailed','invalidFile','storage'].includes(updateState().phase)",150);
        until("Android install prompt","updateState().phase==='installing'",5);
        until("cancel installer to return","updateState().phase==='available' && document.querySelector('#app-update [data-act=update-install]')",100);
    }

    @Override public void onStart() {
        Bundle report=new Bundle();
        try {
            Intent intent=new Intent(Intent.ACTION_MAIN).setClassName("ru.epos.reader","ru.epos.reader.MainActivity")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (mode.equals("firstshare")) intent.setAction(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_TEXT,"Проверка передачи");
            activity=startActivitySync(intent);
            for (int i=0; i<180 && view==null; i++) {
                runOnMainSync(() -> view=find(activity.getWindow().getDecorView()));
                SystemClock.sleep(150);
            }
            if (view==null) throw new AssertionError("Missing embedded reader");
            until("startup", "document.querySelector('#tabs [data-id=search]')",45);
            if (mode.equals("import")) upload();
            else if (mode.equals("firstquiet") || mode.equals("firstshow") ||
                     mode.equals("firstleave") || mode.equals("firstshare")) firstOpen();
            else if (mode.equals("updaterules")) {
                UpdateRules.run(getTargetContext());
                results.append("\nOK descriptions, cache, version order, release assets, redirects, size and SHA-256");
            }
            else if (mode.startsWith("updatenotes") || mode.equals("updateavailable") || mode.equals("updatecurrent") || mode.equals("updateoffline") ||
                     mode.equals("updatedeny") || mode.equals("updatecancel") || mode.equals("updateprompt")) updates();
            else if (mode.equals("share")) sharedBooks();
            else if (mode.equals("mixed")) mixedTransfer();
            else if (mode.equals("folder")){transferMenu();pick("folder");}
            else if (mode.equals("pro")){transferMenu();pick("list","pro","pos");}
            else if (mode.equals("transfer")) transfer();
            else if (mode.equals("restored")) checkTransfer();
            else if (mode.equals("series")||mode.equals("cached")) series();
            else if (mode.equals("rapid")) rapidQueries();
            else if (mode.equals("context")) catalogContext();
            else if (mode.equals("results")) catalogueResults();
            else if (mode.equals("known")) cachedContext();
            else if (mode.equals("discovery")) discovery();
            else if (mode.equals("collection")) collectionSearch();
            else if (mode.equals("sources")) sources();
            else if (mode.equals("flibusta")) flibusta();
            else if (mode.equals("timing")) sourceTiming();
            else if (mode.equals("resume")) resume();
            else if (mode.equals("pagination")||mode.equals("pagepreview")) pagination();
            else if (mode.equals("longbook")) longBook();
            else if (mode.equals("search")||mode.equals("download")) search();
            else if (mode.equals("reopen")||mode.equals("flibustaoffline")||mode.equals("flibustaturn")) reopen();
            else throw new AssertionError("Unknown mode");
            report.putString("stream", results.toString()+"\nPASS "+mode+"\n");
            finish(Activity.RESULT_OK,report);
        } catch (Throwable e) {
            report.putString("stream", results.toString()+"\nFAILED "+mode+" "+e.toString()+"\n");
            finish(Activity.RESULT_CANCELED,report);
        }
    }
}
