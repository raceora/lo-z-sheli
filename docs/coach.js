/* Copyright (c) 2026 RACEORA. All rights reserved. Proprietary and confidential: no license is granted to copy, modify, distribute or create derivative works from this code, in whole or in part, without written permission.
   © 2026 RACEORA. כל הזכויות שמורות. אין להעתיק, לשכפל, לשנות, להפיץ או לעשות שימוש בקוד זה או בחלק ממנו ללא אישור בכתב. */
if(!window.tr){window.tr=function(s){return s};window.TL=function(h){return h}}  /* works even with a page that has no i18n.js */
/* הלו״ז שלי · coach.js
   The time-management "coach" built from the research doc:
   weekly plan, evening summary, protected time, time-estimate learning, weekly score + progress screen,
   usage events for the owner dashboard. Uses the globals of index.html (state, items, W, save, render…). */

/* ---------- small helpers ---------- */
const CS = () => {                                   // coach state lives inside the synced planner state
  if (!state.weekPlans || typeof state.weekPlans !== 'object') state.weekPlans = {};
  if (!state.scores || typeof state.scores !== 'object') state.scores = {};
  if (!Array.isArray(state.est)) state.est = [];
  return state;
};
const TASK_TYPES = ['business', 'workout', 'other'];
const isTask = e => e && TASK_TYPES.includes(e.type) && !isReminder(e);
const isProtected = e => !!(e && (e.protected || e.type === 'partner'));
const endAbs = (dayDate, e) => { const [s, en] = span(e); const d = new Date(dayDate); d.setHours(0, 0, 0, 0); return +d + en * 60000; };
const nowWeekKey = () => dkey(weekStart(new Date()));
const AREAS = [
  { k: 'business', emo: '💼', label: tr('עסק ועבודה'), ph: tr('למשל: לשלוח 3 הצעות מחיר') },
  { k: 'couple', emo: '❤️', label: tr('זוגיות'), ph: tr('למשל: ערב בלי טלפונים ביום שלישי') },
  { k: 'family', emo: '👨‍👩‍👧', label: tr('משפחה וילדים'), ph: tr('למשל: שעה עם הילדים בגינה') },
  { k: 'self', emo: '💪', label: tr('אני (בריאות, שינה, למידה)'), ph: tr('למשל: 3 אימונים, לישון עד 23:30') }
];

/* ---------- usage events (only action names, never content) ---------- */
function logEvent(name, props) {
  try { if (typeof sb !== 'undefined' && sb && userId) sb.from('app_events').insert({ user_id: userId, name, props: props || {} }).then(() => {}, () => {}); } catch (e) {}
}
function logOpenOnce() {
  const k = 'sched-open:' + new Date().toDateString();
  try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch (e) {}
  logEvent('app_open', { phone: isPhone(), app: typeof isStandalone === 'function' && isStandalone() });
}

/* ---------- open tasks of a day ---------- */
function openTasksOn(date) {
  const k = dkey(weekStart(date)), day = date.getDay(), now = Date.now();
  return items(day, k).filter(e => isTask(e) && !e.done && endAbs(date, e) <= now);
}

/* ---------- weekly score (0–100) ---------- */
function weekScore(k) {
  CS();
  const ws = new Date(k + 'T00:00'), today = new Date(); today.setHours(0, 0, 0, 0);
  const now = Date.now();
  let goalN = 0, goalD = 0, taskN = 0, taskD = 0, protN = 0, protKept = 0, wDone = 0, total = 0;
  let recovN = 0, recovOk = 0;
  const w = state.weeks[k] || { skip: {} };
  let daysElapsed = 0;
  for (let d = 0; d < 7; d++) {
    const date = addDays(ws, d); if (date > today) break;
    daysElapsed++;
    const list = items(d, k);
    // protected recurring that was skipped this week counts as not kept
    state.recurring.filter(r => r.day === d && isProtected(r) && (w.skip || {})[r.id] && (!r.from || dkey(date) >= r.from)).forEach(() => protN++);
    let open = 0;
    list.forEach(e => {
      total++;
      const ended = endAbs(date, e) <= now;
      if (!ended) return;
      if (isProtected(e)) { protN++; protKept++; }
      if (e.type === 'workout' && e.done) wDone++;
      if (isTask(e)) { taskN++; if (e.done) taskD++; else open++; }
      if (e.goal) { goalN++; if (e.done) goalD++; }
    });
    if (open && d < 6) {
      const next = addDays(ws, d + 1);
      if (next <= today) { recovN++; if (items(d + 1, k).some(e => isTask(e) && e.done)) recovOk++; }
    }
  }
  if (total < 3) return null;
  const parts = [];
  const plan = state.weekPlans[k];
  if (goalN) parts.push(['goals', 35, goalD / goalN]);
  else if (taskN) parts.push(['goals', 35, (taskD / taskN) * (plan ? 1 : 0.85)]);
  if (protN) parts.push(['protected', 20, protKept / protN]);
  const goal = state.settings.goal || 3, expected = goal * Math.min(1, daysElapsed / 7);
  if (expected >= 0.5) parts.push(['habits', 20, Math.min(1, wDone / expected)]);
  const est = state.est.filter(x => x.w === k);
  if (est.length) parts.push(['accuracy', 15, est.filter(x => x.r <= 1.15).length / est.length]);
  if (recovN) parts.push(['recovery', 10, recovOk / recovN]);
  if (!parts.length) return null;
  const sw = parts.reduce((a, p) => a + p[1], 0);
  const score = Math.round(parts.reduce((a, p) => a + p[1] * p[2], 0) / sw * 100);
  return { score, parts: Object.fromEntries(parts.map(p => [p[0], Math.round(p[2] * 100)])) };
}
// keep the last weeks' scores in the synced state (the owner dashboard reads only these numbers)
function updateScores() {
  CS();
  const cur = nowWeekKey(); let changed = false;
  for (let i = 0; i <= 8; i++) {
    const k = dkey(addDays(new Date(cur + 'T00:00'), -7 * i));
    if (k < dkey(weekStart(new Date(state.created + 'T00:00')))) break;
    if (i > 0 && typeof state.scores[k] === 'number') continue;
    const r = weekScore(k);
    if (r && state.scores[k] !== r.score) { state.scores[k] = r.score; changed = true; }
  }
  const keys = Object.keys(state.scores).sort(); while (keys.length > 26) { delete state.scores[keys.shift()]; changed = true; }
  return changed;
}

/* ---------- planning factor: how much longer things really take ---------- */
function estFactor(type) {
  const xs = CS().est.filter(x => !type || x.t === type).map(x => x.r).sort((a, b) => a - b);
  if (xs.length < 3) return null;
  return Math.round(xs[Math.floor(xs.length / 2)] * 10) / 10;
}
function askActual(e, date) {
  const [s, en] = span(e); if (en - s < 20 || !isTask(e)) return;
  const bar = $('estBar');
  bar.innerHTML = `<span>${tr(`⏱️ כמה זמן`)} <b>${esc(e.title)}</b> ${tr(`לקח בפועל?`)}</span>
    <div><button data-r="0.75">${tr(`פחות`)}</button><button data-r="1">${tr(`כמו שתכננתי`)}</button><button data-r="1.5">${tr(`פי 1.5`)}</button><button data-r="2">${tr(`פי 2+`)}</button><button data-r="x" aria-label="${tr(`סגור`)}">✕</button></div>`;
  bar.classList.add('show');
  clearTimeout(bar._t); bar._t = setTimeout(() => bar.classList.remove('show'), 12000);
  bar.onclick = ev => {
    const b = ev.target.closest('[data-r]'); if (!b) return;
    bar.classList.remove('show');
    if (b.dataset.r === 'x') return;
    CS().est.push({ t: e.type, r: +b.dataset.r, w: dkey(weekStart(date)), d: dkey(new Date()) });
    if (state.est.length > 80) state.est.splice(0, state.est.length - 80);
    save(); logEvent('estimate', { r: +b.dataset.r });
    const f = estFactor(e.type);
    toast(f && f > 1.2 ? `${tr(`רשמתי. בממוצע`)} ${TYPES[e.type].label} ${tr(`לוקח לך פי`)} ${f}${tr(`, אז אתכנן לזה יותר זמן`)}` : tr('רשמתי, תודה 👍'));
  };
}
// called by index.html after a task is ticked
function onTaskToggled(item, done, date) {
  if (!done) return;
  logEvent('task_done', { type: item.type });
  askActual(item, date || new Date());
}

/* ---------- coach card (top of the week view) ---------- */
function renderCoach() {
  const box = $('coach'); if (!box) return;
  if (!userId || view !== 'w' || wk() !== nowWeekKey()) { box.innerHTML = ''; return; }
  CS(); if (updateScores()) save();
  const now = new Date(), h = now.getHours(), dow = now.getDay();
  const open = openTasksOn(now);
  const planned = !!state.weekPlans[nowWeekKey()];
  const sc = weekScore(nowWeekKey());
  const prev = state.scores[dkey(addDays(weekStart(now), -7))];
  let html = '';
  if (h >= 19 && open.length) {
    html = `<button class="coachcard" data-coach="evening"><em>🌙</em><span><b>${tr(`סיכום היום`)}</b><s>${open.length === 1 ? tr('משימה אחת פתוחה') : open.length + tr(' משימות פתוחות')}${tr(`. דקה לסדר אותן`)}</s></span><i>›</i></button>`;
  } else if (!planned && (dow <= 2 || (dow === 6 && h >= 18))) {
    html = `<button class="coachcard plan" data-coach="plan"><em>📅</em><span><b>${tr(`לתכנן את השבוע (10 דק׳)`)}</b><s>${tr(`הדבר האחד החשוב בכל תחום, ומתי בדיוק`)}</s></span><i>›</i></button>`;
  }
  const delta = sc && typeof prev === 'number' ? sc.score - prev : null;
  html += `<button class="coachscore" data-coach="progress"><span>${tr(`📊 ההתקדמות שלי`)}</span><b>${sc ? tr('ציון השבוע ') + sc.score : tr('הציון יופיע אחרי כמה ימים')}${delta ? ` <small class="${delta > 0 ? 'up' : 'down'}">${delta > 0 ? '▲' : '▼'}${Math.abs(delta)}</small>` : ''}</b></button>`;
  box.innerHTML = html;
}
document.addEventListener('click', e => {
  const c = e.target.closest('[data-coach]'); if (!c) return;
  const k = c.dataset.coach;
  if (k === 'plan') openWeekPlan();
  else if (k === 'evening') openEvening();
  else if (k === 'progress') openProgress();
});

/* ---------- generic sheet ---------- */
function coachSheet(id, html) {
  let ov = $(id);
  if (!ov) {
    ov = document.createElement('div'); ov.className = 'overlay'; ov.id = id;
    ov.innerHTML = `<div class="sheet coachsheet"><button class="xclose" aria-label="${tr(`סגור`)}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button><div class="cbody"></div></div>`;
    document.body.appendChild(ov);
    ov.addEventListener('click', ev => { if (ev.target === ov || ev.target.closest('.xclose')) ov.classList.remove('open'); });
  }
  ov.querySelector('.cbody').innerHTML = html;
  ov.classList.add('open');
  return ov;
}

/* ---------- weekly plan ---------- */
function openWeekPlan() {
  const k = nowWeekKey(), p = CS().weekPlans[k] || { goals: {} };
  const last = state.scores[dkey(addDays(new Date(k + 'T00:00'), -7))];
  const fresh = typeof last === 'number' && last < 55;
  coachSheet('planOverlay', `<h2>${tr(`📅 השבוע שלי`)}</h2>
    <p class="chint">${fresh ? tr('שבוע חדש, דף חדש. בלי להסתכל אחורה: ') : ''}${tr(`לכל תחום,`)} <b>${tr(`הדבר האחד`)}</b> ${tr(`שהכי חשוב השבוע.`)} ${ga(tr('העוזר ימצא'), tr('העוזרת תמצא'))} ${tr(`לכל אחד זמן ביומן.`)}</p>
    ${AREAS.map(a => `<div class="field"><label>${a.emo} ${a.label}</label><input data-goal="${a.k}" maxlength="120" value="${esc(p.goals[a.k] || '')}" placeholder="${a.ph}"></div>`).join('')}
    <div class="field"><label>${tr(`🧹 מה`)} ${g(tr('אתה משחרר'), tr('את משחררת'))} ${tr(`השבוע? (לא חובה)`)}</label><input id="planDrop" maxlength="120" value="${esc(p.drop || '')}" placeholder="${tr(`למשל: לא לקבל פגישות חדשות ביום חמישי`)}"></div>
    <div class="btns" style="flex-direction:column">
      <button class="btn main" id="planGo">✨ ${ga(tr('שהעוזר ישבץ'), tr('שהעוזרת תשבץ'))} ${tr(`לי את השבוע`)}</button>
      <button class="btn" id="planSave">${tr(`רק לשמור`)}</button>
    </div>`);
  const collect = () => {
    const goals = {}; document.querySelectorAll('#planOverlay [data-goal]').forEach(i => { if (i.value.trim()) goals[i.dataset.goal] = i.value.trim(); });
    return { goals, drop: $('planDrop').value.trim(), at: Date.now() };
  };
  $('planSave').onclick = () => { CS().weekPlans[k] = collect(); save(); $('planOverlay').classList.remove('open'); render(); toast(tr('📅 התכנון נשמר')); logEvent('week_plan', { ai: false }); };
  $('planGo').onclick = () => {
    const pl = collect(); if (!Object.keys(pl.goals).length) { toast(tr('כדאי למלא לפחות תחום אחד')); return; }
    CS().weekPlans[k] = pl; save(); $('planOverlay').classList.remove('open'); render();
    logEvent('week_plan', { ai: true, areas: Object.keys(pl.goals).length });
    const lines = AREAS.filter(a => pl.goals[a.k]).map(a => `${a.label}: ${pl.goals[a.k]}`);
    $('chatOverlay').classList.add('open'); renderChat();
    $('chatIn').value = `${tr(`התכנון השבועי שלי:\n`)}${lines.join('\n')}${pl.drop ? `${tr(`\nמשחרר השבוע:`)} ${pl.drop}` : ''}\n${ga(tr('תשבץ'), tr('תשבצי'))} ${tr(`כל מטרה ביום ובשעה ספציפיים השבוע (מטרות שבועיות, goal:true),`)} ${ga(tr('תגיד'), tr('תגידי'))} ${tr(`לי מתי כל דבר.`)}`;
    setTimeout(() => send(), 300);
  };
}

/* ---------- evening summary ---------- */
function openEvening() {
  const today = new Date(), open = openTasksOn(today);
  const all = items(today.getDay(), nowWeekKey()).filter(isTask);
  const done = all.filter(e => e.done).length;
  logEvent('evening_summary', { open: open.length });
  coachSheet('eveOverlay', `<h2>${tr(`🌙 סיכום היום`)}</h2>
    <p class="chint">${done ? `${tr(`סגרת היום`)} <b>${done} ${tr(`מתוך`)} ${all.length}</b>. ` : ''}${open.length ? tr('מה עושים עם מה שנשאר? בלי אשמה, רק להחליט.') : tr('הכול סגור להיום. 🎉')}</p>
    <div class="eve">${open.map(e => `<div class="everow" data-id="${esc(e.id)}"><div><b>${TYPES[e.type].emoji} ${esc(e.title)}</b><small>${trange(e.start, e.end)}</small></div>
      <div class="evebtn"><button data-a="done">${tr(`✅ בוצע`)}</button><button data-a="tomorrow">${tr(`למחר`)}</button>${e.recurring ? '' : tr('<button data-a="next">שבוע הבא</button>')}<button data-a="drop">${e.recurring ? tr('דלג') : tr('מחק')}</button></div></div>`).join('')}</div>
    <div class="btns"><button class="btn main" id="eveClose">${tr(`סיימתי`)}</button></div>`);
  $('eveClose').onclick = () => { $('eveOverlay').classList.remove('open'); render(); };
  $('eveOverlay').querySelector('.eve').onclick = ev => {
    const b = ev.target.closest('[data-a]'); if (!b) return;
    const row = b.closest('.everow'), id = row.dataset.id, a = b.dataset.a, ds = dkey(today);
    const r = state.recurring.find(x => x.id === id);
    try {
      if (a === 'done') { actLog = []; TOOLMAP.mark_done({ id, date: ds, done: true }); }
      else if (a === 'drop') { actLog = []; TOOLMAP.delete_event({ id, date: ds, apply_to_all_weeks: false }); }
      else {
        const nd = dkey(addDays(today, a === 'tomorrow' ? 1 : 7));
        if (r) { W(nowWeekKey()).skip[id] = true; }
        else { const f = findEventWeek(id); if (f) { f.e.moved = (f.e.moved || 0) + 1; } }
        if (!r) { actLog = []; TOOLMAP.update_event({ id, date: ds, new_date: nd }); }
        else { const c = { ...r }; delete c.id; delete c.from; W(dkey(weekStart(new Date(nd + 'T00:00')))).events.push({ ...c, id: uid(), done: false, day: new Date(nd + 'T00:00').getDay(), moved: 1 }); save(); }
      }
      logEvent('evening_action', { a });
      row.remove(); render();
      if (!$('eveOverlay').querySelector('.everow')) $('eveOverlay').querySelector('.chint').textContent = tr('הכול מסודר. לילה טוב 🌙');
    } catch (e) { console.warn(e); toast(tr('לא הצלחתי, נסה שוב')); }
  };
}

/* ---------- progress screen ---------- */
function openProgress() {
  CS(); updateScores(); logEvent('progress_open');
  const k = nowWeekKey(), cur = weekScore(k);
  const weeks = [...Array(8)].map((_, i) => dkey(addDays(new Date(k + 'T00:00'), -7 * (7 - i))));
  const vals = weeks.map(w => w === k ? (cur ? cur.score : null) : (typeof state.scores[w] === 'number' ? state.scores[w] : null));
  const prevVals = vals.slice(3, 7).filter(v => v !== null);
  const avg4 = prevVals.length ? Math.round(prevVals.reduce((a, b) => a + b, 0) / prevVals.length) : null;
  const PART = { goals: [tr('🎯 הדברים החשובים'), 35], protected: [tr('🛡️ זמן מוגן שנשמר'), 20], habits: [tr('💪 עקביות באימונים'), 20], accuracy: [tr('⏱️ דיוק בתכנון'), 15], recovery: [tr('🔄 חזרה מהירה למסלול'), 10] };
  // balance: hours by type this week
  const hoursBy = {}; for (let d = 0; d < 7; d++) items(d, k).forEach(e => { const [s, en] = span(e); hoursBy[e.type] = (hoursBy[e.type] || 0) + (en - s) / 60; });
  const maxH = Math.max(1, ...Object.values(hoursBy));
  // month vs last month
  const mStats = (y, m) => { let wo = 0, td = 0, pr = 0; const n = new Date(y, m + 1, 0).getDate(), lim = new Date(); for (let d = 1; d <= n; d++) { const dt = new Date(y, m, d); if (dt > lim) break; itemsOn(dt).forEach(e => { if (e.type === 'workout' && e.done) wo++; if (isTask(e) && e.done) td++; if (isProtected(e) && endAbs(dt, e) <= Date.now()) pr++; }); } return { wo, td, pr }; };
  const nm = new Date(), tm = mStats(nm.getFullYear(), nm.getMonth()), lm = mStats(nm.getFullYear(), nm.getMonth() - 1);
  const cmp = (a, b) => b ? `<small class="${a >= b ? 'up' : 'down'}">${a >= b ? '▲' : '▼'} ${tr(`לעומת`)} ${b}</small>` : '';
  const facts = TASK_TYPES.map(t => [t, estFactor(t)]).filter(x => x[1]);
  let streak = 0; for (let i = 0; i < 26; i++) { const w = dkey(addDays(new Date(k + 'T00:00'), -7 * i)); if (state.weekPlans[w]) streak++; else if (i) break; }
  coachSheet('progOverlay', `<h2>${tr(`📊 ההתקדמות שלי`)}</h2>
    <div class="pbig"><b>${cur ? cur.score : '–'}</b><span>${tr(`ציון השבוע`)}${avg4 !== null && cur ? ` · ${cur.score >= avg4 ? '▲' : '▼'} ${tr(`לעומת ממוצע`)} ${avg4} ${tr(`בחודש האחרון`)}` : ''}</span></div>
    <p class="chint">${tr(`הציון משווה אותך רק לעצמך. הוא בודק אם עשית את מה שחשוב לך, לא כמה דברים הספקת.`)}</p>
    <div class="pbars">${weeks.map((w, i) => `<div><i style="height:${vals[i] === null ? 4 : Math.max(6, vals[i])}%" class="${w === k ? 'cur' : ''} ${vals[i] === null ? 'none' : ''}"></i><small>${new Date(w + 'T00:00').getDate()}.${new Date(w + 'T00:00').getMonth() + 1}</small></div>`).join('')}</div>
    ${cur ? `<h3>${tr(`ממה הציון בנוי השבוע`)}</h3><div class="pparts">${Object.entries(cur.parts).map(([p, v]) => `<div><span>${PART[p][0]}</span><em><i style="width:${v}%"></i></em><b>${v}</b></div>`).join('')}</div>` : tr('<p class="chint">אחרי כמה ימים עם אירועים ביומן יופיע כאן הציון.</p>')}
    <h3>${tr(`⚖️ איפה הזמן הלך השבוע`)}</h3>
    <div class="pparts">${Object.keys(TYPES).map(t => `<div><span>${TYPES[t].emoji} ${TYPES[t].label}</span><em><i style="width:${(hoursBy[t] || 0) / maxH * 100}%;background:${TYPES[t].c}"></i></em><b>${hrs((hoursBy[t] || 0) * 60)}${tr(`ש׳`)}</b></div>`).join('')}</div>
    <h3>${tr(`📆 החודש`)}</h3>
    <div class="pmonth"><div><b>${tm.wo}</b><span>${tr(`אימונים`)}</span>${cmp(tm.wo, lm.wo)}</div><div><b>${tm.td}</b><span>${tr(`משימות שבוצעו`)}</span>${cmp(tm.td, lm.td)}</div><div><b>${tm.pr}</b><span>${tr(`זמן מוגן שנשמר`)}</span>${cmp(tm.pr, lm.pr)}</div></div>
    ${facts.length ? `<h3>${tr(`⏱️ מה למדתי עליך`)}</h3>${facts.map(([t, f]) => `<p class="chint">${tr(`משימות`)} <b>${TYPES[t].label}</b> ${tr(`לוקחות לך בערך`)} <b>${tr(`פי`)} ${f}</b> ${tr(`ממה שתכננת`)}${f > 1.2 ? tr(', אז אני משבץ להן יותר זמן') : ''}.</p>`).join('')}` : ''}
    ${streak > 1 ? `<p class="chint">🔥 ${streak} ${tr(`שבועות ברצף עם תכנון שבועי.`)}</p>` : ''}
    <div class="btns"><button class="btn main" id="progPlan">${state.weekPlans[k] ? tr('לעדכן את התכנון השבועי') : tr('📅 לתכנן את השבוע')}</button></div>`);
  $('progPlan').onclick = () => { $('progOverlay').classList.remove('open'); openWeekPlan(); };
}

/* ---------- signals for the assistant and the tips ---------- */
function coachSignals() {
  CS();
  const k = nowWeekKey(), L = [];
  const p = state.weekPlans[k];
  if (p) L.push('This week\'s plan (the user\'s ONE important thing per area): ' + AREAS.filter(a => p.goals[a.k]).map(a => `${a.label}: ${p.goals[a.k]}`).join(' | ') + (p.drop ? ` | letting go of: ${p.drop}` : ''));
  else L.push('The user has not planned this week yet.');
  const f = TASK_TYPES.map(t => [t, estFactor(t)]).filter(x => x[1]);
  if (f.length) L.push('Real duration vs planned (planning factor): ' + f.map(([t, x]) => `${t} tasks take ${x}x the planned time`).join(', ') + '. Plan longer blocks accordingly.');
  const moved = []; Object.values(state.weeks).forEach(w => (w.events || []).forEach(e => { if ((e.moved || 0) >= 2 && !e.done) moved.push(`"${e.title}" postponed ${e.moved}x`); }));
  if (moved.length) L.push('Tasks that keep getting postponed: ' + moved.slice(0, 5).join(', ') + '.');
  const hoursBy = {}; for (let d = 0; d < 7; d++) items(d, k).forEach(e => { const [s, en] = span(e); hoursBy[e.type] = (hoursBy[e.type] || 0) + (en - s) / 60; });
  const empty = ['partner', 'workout', 'business'].filter(t => !hoursBy[t]); if (empty.length) L.push('Areas with 0 hours this week: ' + empty.join(', ') + '.');
  const heavy = []; for (let d = 0; d < 7; d++) { const m = items(d, k).reduce((a, e) => { const [s, en] = span(e); return a + (isReminder(e) ? 0 : en - s); }, 0); if (m > 600) heavy.push(DAYS[d]); }
  if (heavy.length) L.push('Overloaded days (over 10 hours): ' + heavy.join(', ') + '.');
  const prevK = dkey(addDays(new Date(k + 'T00:00'), -7)); const last = state.scores[prevK];
  if (typeof last === 'number') L.push(`Last week's score: ${last}/100.` + (last < 55 ? ' It was a hard week: offer a fresh start, no blame.' : ''));
  return L.join('\n');
}

/* ---------- links from notifications: ?plan=1 / ?evening=1 ---------- */
function handleCoachLink() {
  const q = new URLSearchParams(location.search);
  if (q.get('plan')) { history.replaceState(null, '', location.pathname); setTimeout(openWeekPlan, 600); }
  else if (q.get('evening')) { history.replaceState(null, '', location.pathname); setTimeout(openEvening, 600); }
}

/* draw the coach card now that this file is loaded */
try { render(); } catch (e) { console.warn(e); }
