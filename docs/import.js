/* Copyright (c) 2026 RACEORA. All rights reserved. Proprietary and confidential: no license is granted to copy, modify, distribute or create derivative works from this code, in whole or in part, without written permission.
   © 2026 RACEORA. כל הזכויות שמורות. אין להעתיק, לשכפל, לשנות, להפיץ או לעשות שימוש בקוד זה או בחלק ממנו ללא אישור בכתב. */
if(!window.tr){window.tr=function(s){return s};window.TL=function(h){return h}}  /* works even with a page that has no i18n.js */
/* העוזר שלי · import from another calendar (.ics file or calendar link)
   Loaded after the main script and uses its globals (state, W, uid, dkey, weekStart, save, render, sb, aiJson, ...). */
(function(){
const IMP={list:[],snap:null,src:'',busy:false};
const $i=id=>document.getElementById(id);
const WEEKS=26;          // one-time events: from today, half a year ahead
const PER_SERIES=60;     // at most this many dates from one repeating event
const MAX_ITEMS=400;

/* ---------- ICS parsing ---------- */
function unfold(t){return String(t||'').replace(/\r\n?/g,'\n').replace(/\n[ \t]/g,'')}
function unesc(v){return String(v||'').replace(/\\n/gi,'\n').replace(/\\([,;\\])/g,'$1').trim()}
function parseLine(l){
  let q=false,i=0;for(;i<l.length;i++){const c=l[i];if(c==='"')q=!q;else if(c===':'&&!q)break}
  if(i>=l.length)return null;
  const head=l.slice(0,i),value=l.slice(i+1);
  const parts=head.split(';');const name=parts.shift().toUpperCase();const params={};
  parts.forEach(p=>{const j=p.indexOf('=');if(j>0)params[p.slice(0,j).toUpperCase()]=p.slice(j+1).replace(/^"|"$/g,'')});
  return {name,params,value};
}
function parseIcs(text){
  const out=[];let cur=null,depth=0;
  for(const raw of unfold(text).split('\n')){
    const l=raw.trim();if(!l)continue;
    const p=parseLine(l);if(!p)continue;
    if(p.name==='BEGIN'){if(p.value.toUpperCase()==='VEVENT'&&!cur){cur={ex:[]};depth=0}else if(cur)depth++;continue}
    if(p.name==='END'){if(cur){if(depth>0)depth--;else if(p.value.toUpperCase()==='VEVENT'){out.push(cur);cur=null}}continue}
    if(!cur||depth>0)continue;
    if(p.name==='EXDATE')cur.ex.push(p);else if(!cur[p.name])cur[p.name]=p;
  }
  return out;
}
function tzOffsetMin(ms,tz){
  try{
    const f=new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
    const p=Object.fromEntries(f.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
    return (Date.UTC(+p.year,+p.month-1,+p.day,+p.hour%24,+p.minute,+p.second)-ms)/60000;
  }catch(e){return null}
}
function icsDate(v,params){
  const m=String(v||'').trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);if(!m)return null;
  const [,Y,M,D,h,mi,s,z]=m;
  if(h===undefined)return {d:new Date(+Y,+M-1,+D),allDay:true};
  if(z)return {d:new Date(Date.UTC(+Y,+M-1,+D,+h,+mi,+(s||0)))};
  const tz=params&&params.TZID;
  if(tz){
    const guess=Date.UTC(+Y,+M-1,+D,+h,+mi,+(s||0));const off=tzOffsetMin(guess,tz);
    if(off!==null){let utc=guess-off*60000;const off2=tzOffsetMin(utc,tz);if(off2!==null&&off2!==off)utc=guess-off2*60000;return {d:new Date(utc)}}
  }
  return {d:new Date(+Y,+M-1,+D,+h,+mi,+(s||0))};   // floating or unknown zone: the user's own clock
}
function durMs(v){
  const m=String(v||'').match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);if(!m)return 0;
  return (m[1]==='-'?-1:1)*(((+m[2]||0)*7+(+m[3]||0))*864e5+(+m[4]||0)*36e5+(+m[5]||0)*6e4+(+m[6]||0)*1e3);
}
const WD={SU:0,MO:1,TU:2,WE:3,TH:4,FR:5,SA:6};
function parseRule(v){
  const r={};String(v||'').split(';').forEach(x=>{const [k,val]=x.split('=');if(k)r[k.toUpperCase()]=val||''});
  r.interval=Math.max(1,+r.INTERVAL||1);r.count=+r.COUNT||0;
  r.until=r.UNTIL?icsDate(r.UNTIL,{}):null;
  r.byday=(r.BYDAY||'').split(',').filter(Boolean).map(x=>{const m=x.match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);return m?{n:m[1]?+m[1]:0,d:WD[m[2]]}:null}).filter(Boolean);
  r.bymonthday=(r.BYMONTHDAY||'').split(',').filter(Boolean).map(Number);
  return r;
}
const sameTime=(base,d)=>{const x=new Date(d);x.setHours(base.getHours(),base.getMinutes(),0,0);return x};
function nthWeekday(y,mo,wd,n){
  if(n>0){const f=new Date(y,mo,1);const d=1+((wd-f.getDay()+7)%7)+(n-1)*7;const x=new Date(y,mo,d);return x.getMonth()===mo?x:null}
  const last=new Date(y,mo+1,0);const d=last.getDate()-((last.getDay()-wd+7)%7)+(n+1)*7;const x=new Date(y,mo,d);return d>0&&x.getMonth()===mo?x:null;
}
// every start of a repeating event, in order (bounded)
function expand(start,r,winEnd){
  const out=[];let n=0,guard=0;
  const untilMs=r.until?r.until.d.getTime()+(r.until.allDay?864e5-1:0):Infinity;
  const push=d=>{if(d<start)return true;if(d.getTime()>untilMs||d>winEnd)return false;n++;out.push(d);return !(r.count&&n>=r.count)};
  const F=r.FREQ;
  if(F==='DAILY'){for(let d=new Date(start);guard++<4000;d=new Date(d.getFullYear(),d.getMonth(),d.getDate()+r.interval,d.getHours(),d.getMinutes()))if(!push(d))break}
  else if(F==='WEEKLY'){
    const days=(r.byday.length?r.byday.map(x=>x.d):[start.getDay()]).sort((a,b)=>a-b);
    const ws=weekStart(start);
    outer:for(let w=0;guard++<2000;w+=r.interval){for(const wd of days){const d=sameTime(start,addDays(ws,w*7+wd));if(!push(d))break outer}}
  }
  else if(F==='MONTHLY'){
    outer2:for(let k=0;guard++<600;k+=r.interval){
      const y=start.getFullYear(),mo=start.getMonth()+k,base=new Date(y,mo,1);
      let ds=[];
      if(r.byday.length)ds=r.byday.map(b=>nthWeekday(base.getFullYear(),base.getMonth(),b.d,b.n||1));
      else ds=(r.bymonthday.length?r.bymonthday:[start.getDate()]).map(md=>{const x=md>0?new Date(base.getFullYear(),base.getMonth(),md):new Date(base.getFullYear(),base.getMonth()+1,md+1);return x.getMonth()===base.getMonth()?x:null});
      for(const d0 of ds.filter(Boolean).sort((a,b)=>a-b)){if(!push(sameTime(start,d0)))break outer2}
    }
  }
  else if(F==='YEARLY'){for(let k=0;guard++<200;k+=r.interval){const d=new Date(start.getFullYear()+k,start.getMonth(),start.getDate(),start.getHours(),start.getMinutes());if(d.getMonth()!==start.getMonth())continue;if(!push(d))break}}
  else out.push(start);
  return out;
}

/* ---------- event type guess ---------- */
const KW=[
  ['shift',/משמרת|shift|לעבוד|עבודה במסעדה|מלצר/i],
  ['workout',/אימון|כושר|ריצה|יוגה|פילאטיס|שחי[יה]|חדר כושר|gym|workout|run\b|yoga|pilates|crossfit|קרוספיט|אופניים|טניס|כדורגל|כדורסל|אגרוף|swim/i],
  ['partner',/דייט|\bdate\b|בת הזוג|בן הזוג|אשתי|בעלי|חברה שלי|משפחה|אמא|אבא|הורים|סבתא|סבא|יום הולדת|יומולדת|birthday|חתונה|ארוחת שישי|family/i],
  ['business',/פגישה|לקוח|meeting|\bcall\b|זום|zoom|meet|teams|שיחה|עסק|פרויקט|הצעת מחיר|דדליין|deadline|work/i]
];
const guessType=t=>{for(const [k,re] of KW)if(re.test(t))return k;return 'other'};

/* ---------- build the list to show ---------- */
function build(text){
  const vevs=parseIcs(text);
  if(!vevs.length&&!/BEGIN:VCALENDAR/i.test(text))throw {msg:tr('זה לא נראה כמו יומן. צריך קובץ ‎.ics‎ או קישור ליומן.')};
  const today=new Date();today.setHours(0,0,0,0);
  const winEnd=addDays(today,WEEKS*7);
  // instances that were moved or cancelled one time (RECURRENCE-ID) hide the original date
  const moved={};
  vevs.forEach(v=>{if(v['RECURRENCE-ID']&&v.UID){const r=icsDate(v['RECURRENCE-ID'].value,v['RECURRENCE-ID'].params);if(r)(moved[v.UID.value]||(moved[v.UID.value]=new Set())).add(dkey(r.d))}});
  const list=[];
  for(const v of vevs){
    if(!v.DTSTART)continue;
    if(v.STATUS&&/CANCELLED/i.test(v.STATUS.value))continue;
    const st=icsDate(v.DTSTART.value,v.DTSTART.params);if(!st)continue;
    let enMs=null;
    if(v.DTEND){const e=icsDate(v.DTEND.value,v.DTEND.params);if(e)enMs=e.d.getTime()}
    else if(v.DURATION)enMs=st.d.getTime()+durMs(v.DURATION.value);
    if(enMs===null||enMs<st.d.getTime())enMs=st.d.getTime()+(st.allDay?864e5:0);
    const lenMin=Math.round((enMs-st.d.getTime())/6e4);
    const allDay=st.allDay||lenMin>=24*60;
    const title=unesc(v.SUMMARY&&v.SUMMARY.value).replace(/\s+/g,' ').slice(0,80)||tr('אירוע');
    const location=unesc(v.LOCATION&&v.LOCATION.value).slice(0,200);
    const notes=unesc(v.DESCRIPTION&&v.DESCRIPTION.value).replace(/\n{3,}/g,'\n\n').slice(0,300);
    const start=allDay?'08:00':toTime(st.d.getHours()*60+st.d.getMinutes());
    const end=allDay?'08:05':toTime((st.d.getHours()*60+st.d.getMinutes()+Math.max(lenMin,0))%1440);
    const base={title,location,notes,start,end:end===start&&!allDay?toTime((toMin(start)+5)%1440):end,allDay,type:guessType(title+' '+location)};
    const ex=new Set();
    v.ex.forEach(p=>p.value.split(',').forEach(x=>{const r=icsDate(x,p.params);if(r)ex.add(dkey(r.d))}));
    if(v.UID&&moved[v.UID.value]&&!v['RECURRENCE-ID'])moved[v.UID.value].forEach(k=>ex.add(k));
    if(v.RRULE&&!v['RECURRENCE-ID']){
      const r=parseRule(v.RRULE.value);
      const open=!r.count&&(!r.until||r.until.d>winEnd);
      if(r.FREQ==='WEEKLY'&&r.interval===1&&open&&!allDay){
        // a weekly event with no end: becomes a weekly event here too
        const days=[...new Set(r.byday.length?r.byday.map(x=>x.d):[st.d.getDay()])].sort();
        const from=st.d>today?dkey(st.d):dkey(today);
        list.push({...base,weekly:true,days,from,skipDates:[...ex].filter(k=>k>=from)});
        continue;
      }
      let dates=expand(st.d,r,winEnd).filter(d=>d>=today&&!ex.has(dkey(d)));
      dates.slice(0,PER_SERIES).forEach(d=>list.push({...base,date:d}));
      continue;
    }
    if(st.d<today||st.d>winEnd){
      if(!(allDay&&enMs>today.getTime()&&st.d<today))continue;
      st.d=new Date(today);      // a multi-day event that already started: show it from today
    }
    if(ex.has(dkey(st.d)))continue;
    list.push({...base,date:new Date(st.d.getFullYear(),st.d.getMonth(),st.d.getDate())});
  }
  // order, mark what is already in the planner, keep it sane
  list.sort((a,b)=>(a.weekly?0:1)-(b.weekly?0:1)||(a.weekly?a.days[0]-b.days[0]:a.date-b.date)||toMin(a.start)-toMin(b.start));
  const seen=new Set();
  const out=[];
  for(const it of list){
    const key=(it.weekly?'w'+it.days.join(''):dkey(it.date))+'|'+it.start+'|'+it.title;
    if(seen.has(key))continue;seen.add(key);
    it.dup=it.weekly?state.recurring.some(r=>it.days.includes(r.day)&&r.start===it.start&&r.title===it.title)
      :itemsOn(it.date).some(e=>e.start===it.start&&(e.title||'')===it.title);
    it.on=!it.dup&&!it.allDay;
    it.id='i'+out.length;
    out.push(it);
    if(out.length>=MAX_ITEMS)break;
  }
  return out;
}

/* ---------- getting the calendar ---------- */
function normUrl(u){
  u=String(u||'').trim().replace(/^webcals?:\/\//i,'https://');
  if(!/^https?:\/\//i.test(u))u='https://'+u;
  u=u.replace(/^http:\/\//i,'https://');
  try{const x=new URL(u);if(!x.hostname.includes('.'))throw 0;return x.href}catch(e){return ''}
}
async function fetchLink(url){
  try{const r=await fetch(url,{cache:'no-store'});if(r.ok){const t=await r.text();if(/BEGIN:VCALENDAR/i.test(t))return t}}catch(e){}
  if(!sb)throw {msg:tr('צריך להיות מחובר כדי להעתיק מקישור.')};
  const {data,error}=await sb.functions.invoke('assistant',{body:{kind:'ical',url}});
  if(error){
    let d='';try{d=(await error.context.json()).error||''}catch(e){}
    const st=error.context&&error.context.status;
    throw {msg:st===404||/not found/i.test(d)?tr('הקישור לא נמצא. אולי היומן כבר לא ציבורי? כדאי לבדוק ולהעתיק שוב.'):
      /host/i.test(d)?tr('אפשר להעתיק רק מקישורים של אייפון (iCloud), גוגל, אאוטלוק, יאהו או פרוטון.'):
      /calendar/i.test(d)?tr('בקישור הזה אין יומן. צריך את הקישור שמתחיל ב-webcal או את "הכתובת בפורמט iCal".'):
      tr('לא הצלחתי לקרוא את הקישור. כדאי לבדוק שהוא מועתק במלואו ולנסות שוב.')};
  }
  if(!data||!data.ics)throw {msg:tr('לא הצלחתי לקרוא את היומן מהקישור.')};
  return data.ics;
}

/* ---------- the assistant sorts the titles into our types ---------- */
async function aiSort(list){
  if(typeof aiJson!=='function'||!sb)return;
  const titles=[...new Set(list.map(x=>x.title))].slice(0,150);
  if(!titles.length)return;
  const prompt=`Classify each calendar event title into one type for a personal planner app.
Types: "shift" = a work shift at a job (e.g. waiter, nurse, store), "business" = work on their own business, meetings, calls, work tasks, "workout" = sport or exercise, "partner" = time with partner, family or close friends (dates, family dinners, birthdays, weddings), "other" = anything else (doctor, errands, classes, bills).
What we know about the user: ${(state.profile||'').slice(0,800)||'(nothing yet)'}
Titles (index: title):
${titles.map((t,i)=>i+': '+t).join('\n')}
Answer with ONE JSON object only, mapping index to type, like {"0":"shift","1":"other"}.`;
  try{
    const r=await aiJson(prompt,{max_tokens:1500,kind:'chat',noRetry:true});
    if(!r||typeof r!=='object')return;
    const map={};titles.forEach((t,i)=>{const v=r[i]||r[String(i)];if(TYPES[v])map[t]=v});
    list.forEach(x=>{if(map[x.title])x.type=map[x.title]});
  }catch(e){console.warn('import sort',e)}
}

/* ---------- UI ---------- */
const HOWTO={
  iphone:`<ol><li>${tr(`פותחים את אפליקציית`)} <b>${tr(`לוח שנה`)}</b> ${tr(`← לוחצים`)} <b>${tr(`לוחות שנה`)}</b> ${tr(`למטה.`)}</li><li>${tr(`לוחצים על ⓘ ליד היומן.`)}</li><li>${tr(`מדליקים`)} <b>${tr(`לוח שנה ציבורי`)}</b> ${TL('←','→')} <b>${tr(`שתף קישור`)}</b> ${TL('←','→')} <b>${tr(`העתק`)}</b>.</li><li>${tr(`חוזרים לכאן ומדביקים.`)}</li></ol><div class="imp-warn">${tr(`אחרי ההעתקה כדאי לכבות שוב את "לוח שנה ציבורי".`)}</div>`,
  google:`<ol><li>${tr(`פותחים את`)} <b>calendar.google.com</b> ${tr(`בדפדפן (באייפון: ⋯ ←`)} <b>${tr(`אתר למחשב`)}</b>).</li><li>⚙️ <b>${tr(`הגדרות`)}</b> ${tr(`← בצד, בוחרים את היומן שלך.`)}</li><li>${tr(`יורדים ל`)}<b>${tr(`כתובת סודית בפורמט iCal`)}</b> ${tr(`← מעתיקים.`)}</li><li>${tr(`חוזרים לכאן ומדביקים.`)}</li></ol>`,
  outlook:`<ol><li>${tr(`נכנסים ל-`)}<b>outlook.com</b> ${tr(`← ⚙️ הגדרות ←`)} <b>${tr(`לוח שנה`)}</b>.</li><li><b>${tr(`לוחות שנה משותפים`)}</b> ${TL('←','→')} <b>${tr(`פרסם לוח שנה`)}</b>.</li><li>${tr(`מעתיקים את קישור ה-`)}<b>ICS</b> ${tr(`ומדביקים כאן.`)}</li></ol>`
};
function startView(){
  return `<div class="hint">${tr(`העוזר יעתיק לכאן את האירועים מהיומן הקודם שלך, ימיין אותם לפי סוג, ויראה לך הכול לפני שמשהו נכנס.`)}</div>
  <div class="imp-card"><b>${tr(`🔗 הדבקת קישור ליומן`)}</b>
    <div class="imp-row"><input id="impUrl" dir="ltr" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${tr(`webcal://… או https://…`)}"><button class="btn main" id="impGo">${tr(`המשך`)}</button></div>
    <div class="imp-how"><div class="chips" id="impTabs"><button class="chip on" data-how="iphone" style="--c:var(--accent)">${tr(`אייפון`)}</button><button class="chip" data-how="google" style="--c:var(--accent)">${tr(`גוגל`)}</button><button class="chip" data-how="outlook" style="--c:var(--accent)">${tr(`אאוטלוק`)}</button></div><div id="impHow">${HOWTO.iphone}</div></div>
  </div>
  <div class="imp-card"><b>${tr(`📄 או: קובץ יומן (‎.ics‎)`)}</b>
    <div class="hint" style="margin:4px 0 8px">${tr(`אם יש לך קובץ שהורדת מיומן אחר (למשל מגוגל במחשב).`)}</div>
    <label class="btn" style="display:block;text-align:center;cursor:pointer">${tr(`בחירת קובץ`)}<input type="file" id="impFile" accept=".ics,text/calendar" hidden></label>
  </div>`;
}
function setBody(h){$i('impBody').innerHTML=h}
function loading(msg){setBody(`<div class="imp-load"><span class="typing">${msg}</span></div>`)}
function err(msg){setBody(startView()+`<div class="imp-err">${esc(msg)}</div>`);wireStart()}
function fmtDate(d){return `${DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth()+1}`}
function rowHtml(it){
  const T=TYPES[it.type];
  const when=it.weekly?`${tr(`🔁 כל שבוע ·`)} ${it.days.map(x=>DAYS[x]).join(', ')}`:fmtDate(it.date);
  const time=it.allDay?tr('כל היום (ייכנס כתזכורת)'):trange(it.start,it.end);
  return `<label class="imp-it ${it.on?'':'off'}" data-id="${it.id}"><input type="checkbox" ${it.on?'checked':''} data-chk="${it.id}">
    <button type="button" class="imp-type" data-type="${it.id}" style="--c:${T.c}" title="${tr(`שינוי סוג`)}">${T.emoji}</button>
    <span class="imp-tx"><b>${esc(it.title)}</b><small>${when} · ${time}${it.dup?tr(' · <em>כבר ביומן</em>'):''}</small></span></label>`;
}
function previewView(){
  const L=IMP.list,on=L.filter(x=>x.on).length,wk=L.filter(x=>x.weekly).length;
  if(!L.length)return `<div class="imp-load">${tr(`לא מצאתי ביומן הזה אירועים מהיום והלאה.`)}</div><div class="btns"><button class="btn" id="impBack">${tr(`חזרה`)}</button></div>`;
  return `<div class="hint">${tr(`מצאתי`)} <b>${L.length}</b> ${tr(`אירועים מהיום ועד חצי שנה קדימה`)}${wk?`${tr(`, מתוכם`)} ${wk} ${tr(`קבועים כל שבוע`)}`:''}${tr(`. העוזר מיין אותם לפי סוג. לחיצה על האימוג׳י משנה את הסוג.`)}</div>
  <div class="imp-tools"><button class="pill" id="impAll">${tr(`סמן הכול`)}</button><button class="pill" id="impNone">${tr(`נקה הכול`)}</button></div>
  <div class="imp-list" id="impList">${L.map(rowHtml).join('')}</div>
  <div class="btns imp-foot"><button class="btn main" id="impDo" ${on?'':'disabled'}>${tr(`הכנס`)} ${on} ${tr(`ליומן`)}</button><button class="btn" id="impBack">${tr(`חזרה`)}</button></div>`;
}
function refreshCount(){const on=IMP.list.filter(x=>x.on).length;const b=$i('impDo');if(b){b.textContent=`${tr(`הכנס`)} ${on} ${tr(`ליומן`)}`;b.disabled=!on}}
function showPreview(){setBody(previewView());wirePreview()}
function wireStart(){
  const go=async()=>{
    const url=normUrl($i('impUrl').value);
    if(!url){$i('impUrl').focus();toast(tr('צריך להדביק קישור ליומן'));return}
    IMP.src=url;await run(()=>fetchLink(url));
  };
  $i('impGo').onclick=go;
  $i('impUrl').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go()}};
  $i('impTabs').onclick=e=>{const b=e.target.closest('[data-how]');if(!b)return;document.querySelectorAll('#impTabs .chip').forEach(c=>c.classList.toggle('on',c===b));$i('impHow').innerHTML=HOWTO[b.dataset.how]};
  $i('impFile').onchange=async e=>{
    const f=e.target.files&&e.target.files[0];if(!f)return;
    if(f.size>8*1024*1024){err(tr('הקובץ גדול מדי.'));return}
    IMP.src='file';await run(()=>f.text());
  };
}
async function run(getText){
  if(IMP.busy)return;IMP.busy=true;
  try{
    loading(tr('קורא את היומן…'));
    const text=await getText();
    let list;try{list=build(text)}catch(e){throw e&&e.msg?e:{msg:tr('לא הצלחתי לקרוא את היומן הזה.')}}
    if(list.length){loading(`${tr(`מצאתי`)} ${list.length} ${tr(`אירועים.`)} ${ME().asst==='f'?tr('העוזרת ממיינת'):tr('העוזר ממיין')} ${tr(`אותם לפי סוג…`)}`);await aiSort(list)}
    IMP.list=list;showPreview();
  }catch(e){err(e&&e.msg?e.msg:tr('משהו השתבש. אפשר לנסות שוב.'));console.warn('import',e)}
  finally{IMP.busy=false}
}
function wirePreview(){
  const back=$i('impBack');if(back)back.onclick=open;
  const box=$i('impList');if(!box)return;
  box.onclick=e=>{
    const t=e.target.closest('[data-type]');if(!t)return;
    e.preventDefault();
    const it=IMP.list.find(x=>x.id===t.dataset.type);const keys=Object.keys(TYPES);
    it.type=keys[(keys.indexOf(it.type)+1)%keys.length];
    t.textContent=TYPES[it.type].emoji;t.style.setProperty('--c',TYPES[it.type].c);
  };
  box.onchange=e=>{
    const c=e.target.closest('[data-chk]');if(!c)return;
    const it=IMP.list.find(x=>x.id===c.dataset.chk);it.on=c.checked;
    c.closest('.imp-it').classList.toggle('off',!it.on);refreshCount();
  };
  $i('impAll').onclick=()=>{IMP.list.forEach(x=>x.on=true);showPreview()};
  $i('impNone').onclick=()=>{IMP.list.forEach(x=>x.on=false);showPreview()};
  $i('impDo').onclick=doImport;
}
function doImport(){
  const pick=IMP.list.filter(x=>x.on);if(!pick.length)return;
  IMP.snap=JSON.stringify({...state,chat:undefined});
  let n=0;
  for(const it of pick){
    const data={type:it.type,title:it.title,start:it.start,end:it.end,...detailsOf({location:it.location,notes:it.notes}),...(it.allDay?{reminder:true}:{})};
    if(it.weekly){
      for(const day of it.days){
        const id='r-'+uid();state.recurring.push({id,...data,day,from:it.from});
        (it.skipDates||[]).forEach(k=>{const d=new Date(k+'T00:00');if(d.getDay()===day){const w=W(dkey(weekStart(d)));(w.skip||(w.skip={}))[id]=true}});
      }
      n++;
    }else{
      W(dkey(weekStart(it.date))).events.push({id:uid(),done:false,...data,day:it.date.getDay()});n++;
    }
  }
  save();render();
  const ical=/icloud\.com/i.test(IMP.src);
  setBody(`<div class="imp-done"><div class="imp-big">✅</div><b>${tr(`הכנסתי`)} ${n} ${tr(`אירועים ליומן.`)}</b>
    ${ical?tr('<div class="imp-warn" style="margin-top:12px">אל תשכח לכבות באייפון את "לוח שנה ציבורי" ביומן שהעתקת.</div>'):''}
    <div class="hint" style="margin-top:12px">${tr(`אם משהו לא נכנס כמו שצריך, אפשר לבקש מהעוזר לתקן, או לבטל הכול.`)}</div></div>
    <div class="btns"><button class="btn main" id="impClose">${tr(`מעולה`)}</button><button class="btn" id="impUndo">${tr(`↩️ בטל את ההעברה`)}</button></div>`);
  $i('impClose').onclick=close;
  $i('impUndo').onclick=()=>{
    if(!IMP.snap)return;const chat=state.chat;state=normalize(JSON.parse(IMP.snap));state.chat=chat;IMP.snap=null;
    save();render();toast(tr('ההעברה בוטלה, היומן חזר למה שהיה'));close();
  };
}
function open(){
  if(!sb){toast(tr('צריך להתחבר קודם'));return}
  IMP.list=[];setBody(startView());wireStart();
  $i('impOverlay').classList.add('open');
}
function close(){$i('impOverlay').classList.remove('open')}
window.openImport=open;
$i('impOverlay').addEventListener('click',e=>{if(e.target.id==='impOverlay')close()});
// for tests
window.__imp={parseIcs,build,expand,parseRule,icsDate};
})();
