'use strict';
/* Papi Trainer — offline workout + food tracker. Plain JS, no build step. All data lives in this phone's IndexedDB. */

/* ---------- tiny helpers ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const dow = s => (parseYmd(s).getDay() + 6) % 7; // Mon=0 .. Sun=6
const weekStart = s => addDays(s, -dow(s));
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDate = s => parseYmd(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const round = (n, p = 0) => { const k = 10 ** p; return Math.round(n * k) / k; };

/* ---------- constants ---------- */
const KINDS = {
  strengthA: { label: 'Strength A', type: 'strength', icon: '🏋️', dur: 40 },
  strengthB: { label: 'Strength B', type: 'strength', icon: '🏋️', dur: 40 },
  tennis: { label: 'Tennis', type: 'tennis', icon: '🎾', dur: 90 },
  walk: { label: 'Walk', type: 'walk', icon: '🚶', dur: 30 },
  walkmob: { label: 'Walk / mobility', type: 'walk', icon: '🚶', dur: 30 },
  run: { label: 'Run', type: 'run', icon: '🏃', dur: 30 },
  rowing: { label: 'Rowing', type: 'rowing', icon: '🚣', dur: 30 },
  hiking: { label: 'Hike', type: 'hiking', icon: '🥾', dur: 120 },
  mobility: { label: 'Rest / mobility', type: 'mobility', icon: '🧘', dur: 20 },
  other: { label: 'Other', type: 'other', icon: '⭐', dur: 45 },
  rest: { label: 'Rest', type: null, icon: '😴', dur: 0 },
};
const TYPES = {
  strength: { label: 'Strength', icon: '🏋️' }, tennis: { label: 'Tennis', icon: '🎾' }, walk: { label: 'Walk', icon: '🚶' },
  run: { label: 'Run', icon: '🏃' }, rowing: { label: 'Rowing', icon: '🚣' }, hiking: { label: 'Hiking', icon: '🥾' },
  mobility: { label: 'Mobility', icon: '🧘' }, other: { label: 'Other', icon: '⭐' },
};
const MEALS = { breakfast: '🍳 Breakfast', lunch: '🥪 Lunch', dinner: '🍝 Dinner', snack: '🍎 Snack' };
const GROK_PROMPT = 'Estimate the calories, protein, carbs and fat of this plate. Reply in the format: kcal=…, protein=…, carbs=…, fat=…';

const TEMPLATE_A = [
  { name: 'Goblet squat', sets: 3, reps: '8-10' }, { name: 'Dumbbell bench press / push-up', sets: 3, reps: '8-10' },
  { name: 'One-arm row', sets: 3, reps: '8-10' }, { name: 'Romanian deadlift', sets: 3, reps: '8' }, { name: 'Plank', sets: 3, reps: '30-40s' },
];
const TEMPLATE_B = [
  { name: 'Reverse lunge', sets: 3, reps: '8' }, { name: 'Overhead press', sets: 3, reps: '8' },
  { name: 'Glute bridge / hip thrust', sets: 3, reps: '10' }, { name: 'Pull-up / assisted / lat pulldown', sets: 3, reps: '6-10' },
  { name: 'Side plank', sets: 3, reps: '20-30s' },
];
const defTime = i => (i >= 5 ? '09:00' : '18:00');
const mkDays = kinds => kinds.map((k, i) => ({ kind: k, time: defTime(i), dur: KINDS[k].dur }));
const PLAN_PRESETS = {
  razo: { name: 'Razo plan', blurb: 'Strength A Mon · walk Tue · tennis Wed · Strength B Thu · mobility Fri · tennis Sat · mobility Sun', goal: 4,
    kinds: ['strengthA', 'walk', 'tennis', 'strengthB', 'mobility', 'tennis', 'mobility'] },
  hana: { name: 'Hana plan', blurb: 'Strength A Mon · rowing Tue · walk/mobility Wed · Strength B Thu · rowing Fri · hike Sat · rest/mobility Sun', goal: 5,
    kinds: ['strengthA', 'rowing', 'walkmob', 'strengthB', 'rowing', 'hiking', 'mobility'] },
  custom: { name: 'My plan', blurb: 'Start with a blank week and pick what you do each day.', goal: 3,
    kinds: ['rest', 'rest', 'rest', 'rest', 'rest', 'rest', 'rest'] },
};
function planFromPreset(id) {
  const p = PLAN_PRESETS[id];
  return { preset: id, name: p.name, days: mkDays(p.kinds) };
}

/* ---------- IndexedDB ---------- */
const DB_NAME = 'papi-trainer', DB_VER = 1;
let _db;
function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('workouts')) db.createObjectStore('workouts', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meals')) db.createObjectStore('meals', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    r.onsuccess = () => { _db = r.result; res(_db); };
    r.onerror = () => rej(r.error);
  });
}
async function dbDo(store, mode, fn) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode); const s = t.objectStore(store);
    const req = fn(s); let out;
    if (req) req.onsuccess = () => { out = req.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
const dbAll = store => dbDo(store, 'readonly', s => s.getAll());
const dbPut = (store, v) => dbDo(store, 'readwrite', s => s.put(v));
const dbDel = (store, k) => dbDo(store, 'readwrite', s => s.delete(k));
const dbClear = store => dbDo(store, 'readwrite', s => s.clear());

/* ---------- state ---------- */
const S = { settings: null, workouts: [], meals: [], tab: 'today', foodDate: today(), wkFilter: 'all' };
const urlCache = new Map();
function photoURL(m) {
  if (!m.photo) return null;
  if (!urlCache.has(m.id)) urlCache.set(m.id, URL.createObjectURL(m.photo));
  return urlCache.get(m.id);
}
function dropURL(id) { if (urlCache.has(id)) { URL.revokeObjectURL(urlCache.get(id)); urlCache.delete(id); } }
async function loadAll() {
  const [w, m, meta] = await Promise.all([dbAll('workouts'), dbAll('meals'), dbAll('meta')]);
  S.workouts = w; S.meals = m;
  const st = meta.find(x => x.key === 'settings');
  S.settings = st ? st.value : null;
}
const saveSettings = () => dbPut('meta', { key: 'settings', value: S.settings });

/* ---------- UI plumbing ---------- */
let toastT;
function toast(msg, ms = 2800) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
}
function openSheet(title, bodyHTML, footHTML, onMount) {
  closeSheet();
  const root = $('#sheet-root');
  root.innerHTML = `<div class="backdrop"><div class="sheet" role="dialog" aria-label="${esc(title)}">
    <div class="sheet-head"><h2>${esc(title)}</h2><button class="x" data-act="close-sheet" aria-label="Close">✕</button></div>
    <div class="sheet-body">${bodyHTML}</div>${footHTML ? `<div class="sheet-foot">${footHTML}</div>` : ''}</div></div>`;
  document.body.style.overflow = 'hidden';
  if (onMount) onMount($('.sheet', root));
}
function closeSheet() { $('#sheet-root').innerHTML = ''; document.body.style.overflow = ''; }
function confirmDlg(msg) { return Promise.resolve(window.confirm(msg)); }

/* ---------- parsing: durations, split, grok reply ---------- */
function parseDuration(v) { // "45" => 45 min; "32:30" => 32m30s; "1:05:00" => 1h05
  v = String(v ?? '').trim(); if (!v) return null;
  if (v.includes(':')) {
    const p = v.split(':').map(Number); if (p.some(x => !Number.isFinite(x))) return null;
    if (p.length === 2) return p[0] * 60 + p[1];
    if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
    return null;
  }
  const n = num(v); return n == null ? null : Math.round(n * 60);
}
function fmtDur(sec) {
  if (sec == null) return '';
  sec = Math.round(sec); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h) return `${h}:${pad(m)}:${pad(s)}`;
  return s ? `${m}:${pad(s)}` : `${m} min`;
}
function fmtSplit(sec) { if (!sec || !Number.isFinite(sec)) return ''; sec = Math.round(sec * 10) / 10; const m = Math.floor(sec / 60); const s = sec - m * 60; return `${m}:${s < 10 ? '0' : ''}${s.toFixed(s % 1 ? 1 : 0)}`; }
function calcSplit(durationSec, meters) { return durationSec && meters ? durationSec / (meters / 500) : null; }
function parseSplit(v) { // "2:18" or "2:18.5" or "138"
  v = String(v ?? '').trim(); if (!v) return null;
  if (v.includes(':')) { const [m, s] = v.split(':'); const r = Number(m) * 60 + Number(s); return Number.isFinite(r) ? r : null; }
  return num(v);
}

const MACRO_KEYS = {
  kcal: '(?:kcals?|calories|calorie|cals?|energy)',
  protein: '(?:protein|proteins|prot)',
  carbs: '(?:carbohydrates?|carbs?)',
  fat: '(?:fats?)',
};
function parseMacros(text) {
  const t = String(text || '').toLowerCase().replace(/,(?=\d{3}\b)/g, '').replace(/[\u2013\u2014]/g, '-').replace(/≈|~/g, ' ').replace(/[*_`]/g, '');
  const out = {}; const N = '(\\d+(?:[.,]\\d+)?)';
  for (const [k, kw] of Object.entries(MACRO_KEYS)) {
    // key then number:  kcal=500 | protein: ~30g | calories 450-550
    let m = t.match(new RegExp(`\\b${kw}\\b[\\s:=]*(?:about|around|approx\\.?|approximately|roughly|is|of)?[\\s:=]*${N}(?:\\s*(?:-|to)\\s*${N})?`));
    // number then key:  500 kcal | 30g of protein
    if (!m) m = t.match(new RegExp(`${N}(?:\\s*(?:-|to)\\s*${N})?\\s*(?:g|grams?|kcals?|cals?|calories)?\\s*(?:of\\s+)?\\b${kw}\\b`));
    if (m) {
      const a = num(m[1]), b = m[2] != null ? num(m[2]) : null;
      out[k] = round(b != null ? (a + b) / 2 : a, k === 'kcal' ? 0 : 1);
    }
  }
  return out;
}

/* ---------- plan helpers ---------- */
function planDay(dateStr) { const p = S.settings?.plan; return p ? p.days[dow(dateStr)] : null; }
function weekWorkouts(dateStr) {
  const a = weekStart(dateStr), b = addDays(a, 6);
  return S.workouts.filter(w => w.date >= a && w.date <= b);
}
function plannedCounts() {
  const c = {};
  (S.settings?.plan?.days || []).forEach(d => { const t = KINDS[d.kind]?.type; if (t && d.kind !== 'mobility') c[t] = (c[t] || 0) + 1; });
  return c;
}
function templateFor(kind) { return kind === 'strengthA' ? S.settings.templates.A : kind === 'strengthB' ? S.settings.templates.B : null; }
function volumeOf(w) { let v = 0; (w.exercises || []).forEach(e => e.sets.forEach(s => { const r = num(s.reps), kg = num(s.weight); if (r && kg) v += r * kg; })); return v; }
function setsOf(w) { return (w.exercises || []).reduce((a, e) => a + e.sets.filter(s => s.reps || s.weight).length, 0); }

function workoutSummary(w) {
  const bits = [];
  if (w.type === 'rowing') {
    if (w.durationSec) bits.push(fmtDur(w.durationSec));
    if (w.distance) bits.push(`${Math.round(w.distance).toLocaleString()} m`);
    const sp = w.splitSec || calcSplit(w.durationSec, w.distance);
    if (sp) bits.push(`${fmtSplit(sp)} /500m`);
    if (w.spm) bits.push(`${w.spm} spm`);
  } else {
    if (w.durationSec) bits.push(fmtDur(w.durationSec));
    if (w.distance) bits.push(`${w.distance} ${w.distUnit || ''}`.trim());
    if (w.type === 'strength' && w.exercises?.length) { bits.push(`${w.exercises.length} exercises · ${setsOf(w)} sets`); const v = volumeOf(w); if (v) bits.push(`${Math.round(v).toLocaleString()} ${S.settings.weightUnit} vol`); }
  }
  if (w.kcal) bits.push(`${w.kcal} kcal`);
  return bits.join(' · ');
}

/* ---------- ICS (calendar) ---------- */
function icsEscape(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsFold(line) {
  const enc = new TextEncoder(); if (enc.encode(line).length <= 75) return line;
  const out = []; let cur = '', bytes = 0, limit = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > limit) { out.push(cur); cur = ' '; bytes = 1; limit = 75; }
    cur += ch; bytes += b;
  }
  out.push(cur); return out.join('\r\n');
}
function icsLocal(d) { return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`; }
function icsUTC(d) { return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`; }
function nextDateForDow(i, from = new Date()) { const d = new Date(from.getFullYear(), from.getMonth(), from.getDate()); while ((d.getDay() + 6) % 7 !== i) d.setDate(d.getDate() + 1); return d; }
function alarmTrigger(min) { return min > 0 ? `-PT${min >= 60 && min % 60 === 0 ? (min / 60) + 'H' : min + 'M'}` : 'PT0S'; }
/* opts: { alarmMin, meals: {breakfast:{on,time}, ...}, mealAlarmMin, includeStrengthDetails } */
function buildICS(settings, templates, opts, now = new Date()) {
  const BY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Papi Trainer//Workout Plan//EN', 'CALSCALE:GREGORIAN'];
  const stamp = icsUTC(now); const seed = settings.uidSeed || 'papi'; const seq = settings.icsSeq || 0;
  const alarm = (desc, min) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(desc)}`, `TRIGGER:${alarmTrigger(min)}`, 'END:VALARM'];
  let count = 0;
  settings.plan.days.forEach((d, i) => {
    if (d.kind === 'rest' || !KINDS[d.kind] || !d.time) return;
    const [hh, mm] = d.time.split(':').map(Number); if (!Number.isFinite(hh)) return;
    const start = nextDateForDow(i, now); start.setHours(hh, mm, 0, 0); if (start <= now) start.setDate(start.getDate() + 7);
    const dur = Math.max(5, Number(d.dur) || KINDS[d.kind].dur || 30);
    const end = new Date(start.getTime() + dur * 60000);
    const tpl = d.kind === 'strengthA' ? templates.A : d.kind === 'strengthB' ? templates.B : null;
    const desc = tpl ? KINDS[d.kind].label + ':\n' + tpl.map(e => `• ${e.name} ${e.sets}x${e.reps}`).join('\n') : `${KINDS[d.kind].label} — log it in Papi Trainer.`;
    L.push('BEGIN:VEVENT', `UID:${seed}-wk-${i}@papitrainer`, `DTSTAMP:${stamp}`, `SEQUENCE:${seq}`,
      `DTSTART:${icsLocal(start)}`, `DTEND:${icsLocal(end)}`, `RRULE:FREQ=WEEKLY;BYDAY=${BY[i]}`,
      `SUMMARY:${icsEscape('Papi Trainer: ' + KINDS[d.kind].label)}`, `DESCRIPTION:${icsEscape(desc)}`, 'TRANSP:OPAQUE',
      ...alarm(`${KINDS[d.kind].label} ${opts.alarmMin > 0 ? 'in ' + opts.alarmMin + ' min' : 'now'}`, opts.alarmMin), 'END:VEVENT');
    count++;
  });
  Object.entries(opts.meals || {}).forEach(([k, v]) => {
    if (!v || !v.on || !v.time) return;
    const [hh, mm] = v.time.split(':').map(Number); if (!Number.isFinite(hh)) return;
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0);
    if (start < now) start.setDate(start.getDate() + 1);
    const end = new Date(start.getTime() + 10 * 60000);
    const name = MEALS[k].replace(/^\S+\s/, '');
    L.push('BEGIN:VEVENT', `UID:${seed}-meal-${k}@papitrainer`, `DTSTAMP:${stamp}`, `SEQUENCE:${seq}`,
      `DTSTART:${icsLocal(start)}`, `DTEND:${icsLocal(end)}`, 'RRULE:FREQ=DAILY',
      `SUMMARY:${icsEscape('Log your ' + name.toLowerCase() + ' (photo)')}`,
      `DESCRIPTION:${icsEscape('Snap a photo of your plate in Papi Trainer.')}`, 'TRANSP:TRANSPARENT',
      ...alarm(`Log your ${name.toLowerCase()}`, 0), 'END:VEVENT');
    count++;
  });
  L.push('END:VCALENDAR');
  return { text: L.map(icsFold).join('\r\n') + '\r\n', count };
}

/* ---------- settings defaults ---------- */
function defaultSettings(name, presetId, goals) {
  return {
    name, goalWorkouts: goals.goalWorkouts, calGoal: goals.calGoal, proteinGoal: goals.proteinGoal,
    weightUnit: goals.weightUnit, distUnit: goals.distUnit,
    plan: planFromPreset(presetId), templates: { A: structuredClone(TEMPLATE_A), B: structuredClone(TEMPLATE_B) },
    reminders: { alarmMin: 30, meals: { breakfast: { on: false, time: '08:00' }, lunch: { on: false, time: '12:30' }, dinner: { on: false, time: '19:00' } } },
    uidSeed: uid(), icsSeq: 0, lastBackup: null, created: Date.now(),
  };
}

/* ---------- views ---------- */
const SU = { preset: 'razo', goalTouched: false };
function renderSetup() {
  document.body.classList.add('setup'); $('#tabs').hidden = true; $('#title').textContent = 'Welcome';
  const opts = Object.entries(PLAN_PRESETS).map(([id, p]) => `<div class="radio ${SU.preset === id ? 'on' : ''}" data-act="su-preset" data-id="${id}">
      <b>${esc(p.name)}</b><div class="muted small">${esc(p.blurb)}</div></div>`).join('');
  $('#view').innerHTML = `<div class="welcome">
    <div class="hero">Let’s set you up 💪</div>
    <p class="muted">Everything stays on this phone. No account, works offline.</p>
    <label class="f" for="su-name">Your name</label><input id="su-name" autocomplete="given-name" placeholder="e.g. Razo" value="${esc(SU.name || '')}">
    <h2>Pick a starting plan</h2>${opts}
    <p class="muted small">You can edit every day of any plan later.</p>
    <h2>Goals</h2>
    <label class="f" for="su-goal">Workouts per week</label><input id="su-goal" inputmode="numeric" value="${SU.goal ?? PLAN_PRESETS[SU.preset].goal}">
    <div class="grid2"><div><label class="f" for="su-cal">Daily calories (optional)</label><input id="su-cal" inputmode="numeric" placeholder="e.g. 2200" value="${esc(SU.cal || '')}"></div>
    <div><label class="f" for="su-pro">Daily protein g (optional)</label><input id="su-pro" inputmode="numeric" placeholder="e.g. 140" value="${esc(SU.pro || '')}"></div></div>
    <div class="grid2"><div><label class="f" for="su-wu">Weight unit</label><select id="su-wu"><option value="lb">lb</option><option value="kg">kg</option></select></div>
    <div><label class="f" for="su-du">Distance unit</label><select id="su-du"><option value="mi">miles</option><option value="km">km</option></select></div></div>
    <div style="height:18px"></div><button class="btn primary" data-act="su-go">Start training</button></div>`;
  $('#su-wu').value = SU.wu || 'lb'; $('#su-du').value = SU.du || 'mi';
  $('#su-goal').addEventListener('input', () => { SU.goalTouched = true; });
}
function suRead() { SU.name = $('#su-name').value.trim(); SU.goal = $('#su-goal').value; SU.cal = $('#su-cal').value; SU.pro = $('#su-pro').value; SU.wu = $('#su-wu').value; SU.du = $('#su-du').value; }

function progress(val, goal) {
  if (!goal) return '';
  const pct = Math.min(100, Math.round(val / goal * 100));
  return `<div class="bar ${val > goal ? 'over' : ''}"><i style="width:${pct}%"></i></div>`;
}
function dayTotals(date) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, n: 0, est: 0 };
  S.meals.filter(m => m.date === date).forEach(m => { t.n++; if (m.kcal != null || m.protein != null) t.est++; ['kcal', 'protein', 'carbs', 'fat'].forEach(k => { t[k] += Number(m[k]) || 0; }); });
  Object.keys(t).forEach(k => { t[k] = round(t[k], 0); });
  return t;
}
function totalsCard(date) {
  const t = dayTotals(date), st = S.settings;
  return `<div class="card"><div class="grid4">
    <div class="stat"><b>${t.kcal}</b><span>kcal</span></div><div class="stat"><b>${t.protein}</b><span>protein</span></div>
    <div class="stat"><b>${t.carbs}</b><span>carbs</span></div><div class="stat"><b>${t.fat}</b><span>fat</span></div></div>
    ${st.calGoal ? `<div class="small muted" style="margin-top:12px">Calories ${t.kcal} / ${st.calGoal}</div>${progress(t.kcal, st.calGoal)}` : ''}
    ${st.proteinGoal ? `<div class="small muted" style="margin-top:10px">Protein ${t.protein} / ${st.proteinGoal} g</div>${progress(t.protein, st.proteinGoal)}` : ''}
    <div class="tiny muted" style="margin-top:10px">${t.n} ${t.n === 1 ? 'entry' : 'entries'}${t.n - t.est ? ` · ${t.n - t.est} still need an estimate` : ''}</div></div>`;
}
function weekCard(date) {
  const ws = weekWorkouts(date), st = S.settings, planned = plannedCounts();
  const done = ws.length, goal = Number(st.goalWorkouts) || 0;
  const chips = Object.entries(planned).map(([t, n]) => { const d = ws.filter(w => w.type === t).length; return `<span class="pill ${d >= n ? 'ok' : ''}">${TYPES[t].icon} ${TYPES[t].label} ${d}/${n}</span>`; }).join(' ');
  return `<div class="card"><div class="row between"><h3 style="margin:0">This week</h3><span class="muted small">${fmtDate(weekStart(date))} – ${fmtDate(addDays(weekStart(date), 6))}</span></div>
    <div style="font-size:30px;font-weight:800;margin-top:8px">${done}<span class="muted" style="font-size:18px;font-weight:600"> / ${goal || '–'} workouts</span></div>
    ${progress(done, goal)}<div class="chips" style="margin-top:12px">${chips}</div></div>`;
}
function viewToday() {
  const st = S.settings, d = today(), pd = planDay(d), k = pd ? KINDS[pd.kind] : null;
  const todays = S.workouts.filter(w => w.date === d);
  const hr = new Date().getHours(); const greet = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  let planCard = '';
  if (k) {
    planCard = `<div class="card"><div class="muted small">Today’s plan · ${fmtDate(d)}</div>
      <div class="row" style="margin-top:8px"><div class="icon">${k.icon}</div><div class="grow"><div style="font-size:22px;font-weight:800">${esc(k.label)}</div>
      <div class="muted small">${pd.kind === 'rest' ? 'Recovery is part of the plan.' : pd.time ? 'Planned for ' + esc(fmtTime(pd.time)) : ''}</div></div>
      ${todays.length ? '<span class="pill ok">✓ Logged</span>' : ''}</div>
      ${pd.kind !== 'rest' ? `<div style="height:12px"></div><button class="btn primary" data-act="log-plan">${todays.length ? 'Log another' : 'Log ' + esc(k.label)}</button>` : ''}</div>`;
  }
  return `<h2 style="margin-top:6px">${greet}${st.name ? ', ' + esc(st.name) : ''} 👋</h2>${planCard}${weekCard(d)}
    <div class="row between"><h2>Food today</h2><button class="btn sm primary" data-act="add-photo">📷 Add plate</button></div>${totalsCard(d)}
    ${S.settings.lastBackup ? '' : '<div class="card small muted">💾 Tip: Me → Export backup now and then, so your data is safe if you ever change phones.</div>'}`;
}
function fmtTime(hm) { const [h, m] = hm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }

function viewWorkouts() {
  const types = ['all', ...Object.keys(TYPES)];
  const list = S.workouts.filter(w => S.wkFilter === 'all' || w.type === S.wkFilter).sort((a, b) => (b.date + (b.createdAt || 0)).localeCompare(a.date + (a.createdAt || 0)) || b.createdAt - a.createdAt);
  const items = list.map(w => `<div class="card tap" data-act="edit-workout" data-id="${w.id}"><div class="row"><div class="icon">${TYPES[w.type]?.icon || '⭐'}</div>
    <div class="grow"><div style="font-weight:700">${esc(w.title || TYPES[w.type]?.label || w.type)}</div><div class="muted small">${fmtDate(w.date)} · ${esc(workoutSummary(w))}</div>
    ${w.notes ? `<div class="small" style="margin-top:4px;color:#c4cbd8">${esc(w.notes.slice(0, 90))}</div>` : ''}</div></div></div>`).join('');
  return `<button class="btn primary" data-act="new-workout">＋ Log a workout</button>${weekCard(today())}
    <h2>History</h2><div class="chips" style="margin:0 0 12px">${types.map(t => `<button class="chip ${S.wkFilter === t ? 'on' : ''}" data-act="wk-filter" data-t="${t}">${t === 'all' ? 'All' : TYPES[t].icon + ' ' + TYPES[t].label}</button>`).join('')}</div>
    ${items || '<div class="empty">No workouts yet. Tap “Log a workout” to add your first.</div>'}`;
}

function macroPills(m) {
  const has = m.kcal != null || m.protein != null || m.carbs != null || m.fat != null;
  if (!has) return '<span class="pill">No estimate yet</span>';
  return [['kcal', m.kcal, ''], ['P', m.protein, 'g'], ['C', m.carbs, 'g'], ['F', m.fat, 'g']].filter(x => x[1] != null).map(([l, v, u]) => `<span class="pill">${l === 'kcal' ? v + ' kcal' : l + ' ' + v + u}</span>`).join('');
}
function viewFood() {
  const d = S.foodDate, list = S.meals.filter(m => m.date === d).sort((a, b) => a.time.localeCompare(b.time));
  const isToday = d === today();
  const items = list.map(m => { const u = photoURL(m); return `<div class="card"><div class="row" data-act="edit-meal" data-id="${m.id}" style="cursor:pointer">
      ${u ? `<img class="thumb" src="${u}" alt="">` : '<div class="thumb">🍽️</div>'}
      <div class="grow"><div style="font-weight:700">${MEALS[m.meal] || m.meal} <span class="muted small">· ${esc(fmtTime(m.time))}</span></div>
      <div class="macros">${macroPills(m)}</div>${m.note ? `<div class="small muted" style="margin-top:4px">${esc(m.note.slice(0, 60))}</div>` : ''}</div></div>
      <div class="btns" style="margin-bottom:0"><button class="btn sm" data-act="send-grok" data-id="${m.id}">🤖 Send to Grok</button><button class="btn sm ghost" data-act="edit-meal" data-id="${m.id}">✏️ Edit</button></div></div>`; }).join('');
  return `<div class="btns"><button class="btn primary" data-act="add-photo">📷 Take photo</button><button class="btn" data-act="add-lib">🖼️ Choose photo</button></div>
    <button class="btn ghost" data-act="add-manual" style="min-height:44px;margin-bottom:10px">＋ Add without a photo</button>
    <div class="daynav"><button data-act="food-prev" aria-label="Previous day">‹</button><div>${isToday ? 'Today' : fmtDate(d)}<div class="muted small" style="font-weight:500">${fmtDate(d)}</div></div><button data-act="food-next" aria-label="Next day">›</button></div>
    ${totalsCard(d)}${items || '<div class="empty">No meals logged this day.<br>Take a photo of your plate to start.</div>'}`;
}

function viewMe() {
  const st = S.settings, p = st.plan;
  const rows = p.days.map((d, i) => `<div class="row" style="padding:7px 0;border-bottom:1px solid var(--line)"><b style="width:44px">${DAYS[i]}</b><span class="icon" style="width:34px;font-size:22px">${KINDS[d.kind].icon}</span><div class="grow">${esc(KINDS[d.kind].label)}</div><span class="muted small">${d.kind !== 'rest' && d.time ? esc(fmtTime(d.time)) : ''}</span></div>`).join('');
  return `<div class="card"><div class="row between"><div><div style="font-size:20px;font-weight:800">${esc(st.name || 'Me')}</div>
      <div class="muted small">${st.goalWorkouts || '–'} workouts/wk${st.calGoal ? ' · ' + st.calGoal + ' kcal' : ''}${st.proteinGoal ? ' · ' + st.proteinGoal + ' g protein' : ''}</div></div>
      <button class="btn sm" data-act="edit-profile">Edit</button></div></div>
    <h2>${esc(p.name)}</h2><div class="card">${rows}<div class="btns"><button class="btn" data-act="edit-plan">✏️ Edit plan</button><button class="btn" data-act="switch-plan">Switch template</button></div></div>
    <h2>Reminders</h2><div class="card"><div class="small muted">iPhone web apps can’t schedule alerts on their own, so Papi Trainer makes calendar events with alerts instead.</div>
      <div style="height:10px"></div><button class="btn primary" data-act="open-cal">📅 Add to my calendar</button></div>
    <h2>Backup</h2><div class="card"><div class="small muted">${st.lastBackup ? 'Last backup: ' + new Date(st.lastBackup).toLocaleString() : 'No backup yet.'} Your data lives only on this phone.</div>
      <div class="btns"><button class="btn" data-act="export">⬆️ Export</button><button class="btn" data-act="import">⬇️ Import</button></div></div>
    <h2>Install on iPhone</h2><div class="card small muted">In Safari: tap Share → <b>Add to Home Screen</b>. After that it opens full-screen and works offline.</div>
    <div style="height:12px"></div><button class="btn danger ghost" data-act="reset">Erase all data on this phone</button>
    <p class="tiny muted" style="text-align:center">Papi Trainer v1 · data stays on this device</p>`;
}

function render() {
  if (!S.settings) return renderSetup();
  document.body.classList.remove('setup'); $('#tabs').hidden = false;
  const titles = { today: 'Papi Trainer', workouts: 'Workouts', food: 'Food', me: 'Me' };
  $('#title').textContent = titles[S.tab];
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  const v = { today: viewToday, workouts: viewWorkouts, food: viewFood, me: viewMe }[S.tab]();
  const view = $('#view'); const sc = view.scrollTop; view.innerHTML = v; view.scrollTop = sc;
}

/* ---------- workout sheet ---------- */
let WD = null; // workout draft
function lastWeight(name) {
  const n = name.trim().toLowerCase();
  const ws = S.workouts.filter(w => w.type === 'strength').sort((a, b) => b.date.localeCompare(a.date));
  for (const w of ws) for (const e of w.exercises || []) if (e.name.trim().toLowerCase() === n) { const s = [...e.sets].reverse().find(x => x.weight); if (s) return s.weight; }
  return '';
}
function exercisesFromTemplate(tpl) {
  return tpl.map(e => ({ name: e.name, target: `${e.sets}×${e.reps}`, sets: Array.from({ length: Number(e.sets) || 3 }, () => ({ reps: '', weight: lastWeight(e.name) })) }));
}
function openWorkoutSheet(existing, preset) {
  const st = S.settings;
  if (existing) WD = structuredClone(existing), WD.isNew = false;
  else {
    const kind = preset?.kind;
    const type = kind ? KINDS[kind].type : 'strength';
    WD = { id: uid(), isNew: true, type, kind: kind || null, date: today(), durationSec: null, distance: null, distUnit: type === 'rowing' ? 'm' : st.distUnit, splitSec: null, spm: null, kcal: null, notes: '', exercises: [], createdAt: Date.now() };
    const tpl = kind ? templateFor(kind) : null;
    if (tpl) { WD.exercises = exercisesFromTemplate(tpl); WD.title = KINDS[kind].label; }
    const pd = planDay(WD.date); if (!existing && kind && pd?.dur) WD.planDurSec = pd.dur * 60;
  }
  openSheet(existing ? 'Edit workout' : 'Log workout', '<div id="wf"></div>',
    `${existing ? '<button class="btn danger" data-act="del-workout" style="flex:0 0 auto;width:auto">Delete</button>' : ''}<button class="btn primary" data-act="save-workout">Save workout</button>`, () => drawWorkoutForm());
}
function drawWorkoutForm() {
  const w = WD, st = S.settings, row = w.type === 'rowing';
  const showDist = ['walk', 'run', 'hiking', 'rowing', 'other'].includes(w.type);
  const du = row ? 'm' : st.distUnit;
  const tplChips = w.type === 'strength' ? `<label class="f">Start from</label><div class="chips">
      <button class="chip" data-act="wf-tpl" data-k="strengthA">Strength A</button><button class="chip" data-act="wf-tpl" data-k="strengthB">Strength B</button><button class="chip" data-act="wf-tpl" data-k="blank">Blank</button></div>` : '';
  const exHTML = w.type === 'strength' ? `${tplChips}<label class="f">Exercises</label>${w.exercises.map((e, i) => `<div class="ex">
      <div class="row"><input class="grow" data-ex-name="${i}" placeholder="Exercise name" value="${esc(e.name)}" style="margin:0"><button class="x" data-act="del-ex" data-i="${i}" aria-label="Remove exercise">🗑</button></div>
      ${e.target ? `<div class="tiny muted" style="margin-top:6px">Target ${esc(e.target)}</div>` : ''}
      <div class="setrow tiny muted"><span></span><span style="text-align:center">REPS</span><span style="text-align:center">WEIGHT (${st.weightUnit})</span><span></span></div>
      ${e.sets.map((s, j) => `<div class="setrow"><span class="n">${j + 1}</span><input inputmode="text" data-ex="${i}" data-set="${j}" data-f="reps" placeholder="reps" value="${esc(s.reps)}"><input inputmode="decimal" data-ex="${i}" data-set="${j}" data-f="weight" placeholder="${st.weightUnit}" value="${esc(s.weight)}"><button data-act="del-set" data-i="${i}" data-j="${j}" aria-label="Remove set">✕</button></div>`).join('')}
      <button class="btn sm" data-act="add-set" data-i="${i}" style="margin-top:10px;width:100%">＋ Add set</button></div>`).join('')}
    <button class="btn" data-act="add-ex" style="margin-top:12px">＋ Add exercise</button>` : '';
  const autoSplit = calcSplit(w.durationSec, w.distance);
  $('#wf').innerHTML = `<label class="f">Type</label><div class="chips">${Object.entries(TYPES).map(([k, v]) => `<button class="chip ${w.type === k ? 'on' : ''}" data-act="wf-type" data-t="${k}">${v.icon} ${v.label}</button>`).join('')}</div>
    <div class="grid2"><div><label class="f" for="wf-date">Date</label><input id="wf-date" type="date" value="${w.date}"></div>
    <div><label class="f" for="wf-dur">${row ? 'Time (mm:ss)' : 'Duration (min)'}</label><input id="wf-dur" placeholder="${row ? '30:00' : '40'}" value="${w.durationSec != null ? (row || w.durationSec % 60 ? fmtDurInput(w.durationSec) : w.durationSec / 60) : ''}"></div></div>
    ${showDist ? `<div class="grid2"><div><label class="f" for="wf-dist">Distance (${du})</label><input id="wf-dist" inputmode="decimal" placeholder="${row ? '6000' : '3.0'}" value="${w.distance ?? ''}"></div>
      ${row ? `<div><label class="f" for="wf-split">Avg split /500m</label><input id="wf-split" placeholder="${autoSplit ? fmtSplit(autoSplit) + ' (auto)' : 'auto'}" value="${w.splitSec && !w.splitAuto ? fmtSplit(w.splitSec) : ''}"></div>` : '<div></div>'}</div>` : ''}
    ${row ? `<div class="grid2"><div><label class="f" for="wf-spm">Stroke rate (spm)</label><input id="wf-spm" inputmode="numeric" placeholder="optional" value="${w.spm ?? ''}"></div>
      <div><label class="f" for="wf-kcal">Calories</label><input id="wf-kcal" inputmode="numeric" placeholder="optional" value="${w.kcal ?? ''}"></div></div>`
      : `<label class="f" for="wf-kcal">Calories burned (optional)</label><input id="wf-kcal" inputmode="numeric" placeholder="optional" value="${w.kcal ?? ''}">`}
    ${exHTML}
    <label class="f" for="wf-notes">Notes</label><textarea id="wf-notes" placeholder="How did it feel?">${esc(w.notes)}</textarea>`;
}
function fmtDurInput(sec) { const m = Math.floor(sec / 60), s = Math.round(sec % 60); return `${m}:${pad(s)}`; }
function readWorkoutForm() {
  const w = WD, g = id => $(id) ? $(id).value : null;
  w.date = g('#wf-date') || w.date;
  w.durationSec = parseDuration(g('#wf-dur'));
  if ($('#wf-dist')) w.distance = num(g('#wf-dist')); else w.distance = null;
  w.distUnit = w.type === 'rowing' ? 'm' : S.settings.distUnit;
  if ($('#wf-split')) { const sp = parseSplit(g('#wf-split')); w.splitSec = sp; } else w.splitSec = null;
  w.spm = $('#wf-spm') ? num(g('#wf-spm')) : null;
  w.kcal = num(g('#wf-kcal'));
  w.notes = g('#wf-notes') || '';
  if (w.type === 'strength') {
    $$('[data-ex-name]').forEach(inp => { w.exercises[+inp.dataset.exName].name = inp.value; });
    $$('input[data-ex]').forEach(inp => { w.exercises[+inp.dataset.ex].sets[+inp.dataset.set][inp.dataset.f] = inp.value; });
  }
}
function saveWorkout() {
  readWorkoutForm(); const w = WD;
  if (w.type === 'rowing' && !w.splitSec) { w.splitSec = calcSplit(w.durationSec, w.distance); w.splitAuto = !!w.splitSec; } else w.splitAuto = false;
  if (w.type === 'strength') {
    w.exercises.forEach(e => { e.sets = e.sets.filter(s => String(s.reps).trim() || String(s.weight).trim()); if (!e.name.trim()) e.name = 'Exercise'; });
    w.exercises = w.exercises.filter(e => e.sets.length); // skip template exercises with nothing logged
  } else w.exercises = [];
  if (!w.durationSec && !w.distance && !(w.exercises.length) && !w.notes && !w.kcal) { toast('Add a duration, distance or some details first'); return Promise.resolve(false); }
  const rec = { ...w }; delete rec.isNew; delete rec.planDurSec;
  if (!rec.title) delete rec.title;
  return dbPut('workouts', rec).then(async () => { await loadAll(); closeSheet(); render(); toast('Workout saved ✅'); return true; });
}

/* ---------- photo handling ---------- */
function compressImage(file, maxDim = 1024, quality = 0.8) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      let { naturalWidth: w, naturalHeight: h } = img; const sc = Math.min(1, maxDim / Math.max(w, h));
      w = Math.max(1, Math.round(w * sc)); h = Math.max(1, Math.round(h * sc));
      const c = document.createElement('canvas'); c.width = w; c.height = h; const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h); URL.revokeObjectURL(url);
      c.toBlob(b => b ? res(b) : rej(new Error('compress failed')), 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not read that image')); };
    img.src = url;
  });
}
function guessMeal() { const h = new Date().getHours() + new Date().getMinutes() / 60; return h < 10.5 ? 'breakfast' : h < 15 ? 'lunch' : h < 17 ? 'snack' : 'dinner'; }
async function addMealFromFile(file) {
  if (!file) return;
  try {
    toast('Processing photo…', 8000);
    const blob = await compressImage(file);
    const m = { id: uid(), date: S.tab === 'food' ? S.foodDate : today(), time: nowHM(), meal: guessMeal(), photo: blob, kcal: null, protein: null, carbs: null, fat: null, note: '', createdAt: Date.now() };
    await dbPut('meals', m); await loadAll(); render(); $('#toast').hidden = true; openMealSheet(m.id, true);
  } catch (e) { toast('Photo failed: ' + e.message); }
}
async function addManualMeal() {
  const m = { id: uid(), date: S.tab === 'food' ? S.foodDate : today(), time: nowHM(), meal: guessMeal(), photo: null, kcal: null, protein: null, carbs: null, fat: null, note: '', createdAt: Date.now() };
  await dbPut('meals', m); await loadAll(); render(); openMealSheet(m.id, true);
}

/* ---------- food sheet ---------- */
let MD = null;
function openMealSheet(id, isNew) {
  const m = S.meals.find(x => x.id === id); if (!m) return;
  MD = { ...m }; const u = photoURL(m);
  const f = (k, label, unit) => `<div><label class="f" for="md-${k}">${label}</label><input id="md-${k}" inputmode="decimal" placeholder="${unit}" value="${MD[k] ?? ''}"></div>`;
  openSheet(isNew ? 'New plate' : 'Edit entry', `
    ${u ? `<img class="photo" src="${u}" alt="Plate photo">` : ''}
    <label class="f">Meal</label><div class="chips" id="md-meals">${Object.entries(MEALS).map(([k, v]) => `<button class="chip ${MD.meal === k ? 'on' : ''}" data-act="md-meal" data-k="${k}">${v}</button>`).join('')}</div>
    <div class="grid2"><div><label class="f" for="md-date">Date</label><input id="md-date" type="date" value="${MD.date}"></div><div><label class="f" for="md-time">Time</label><input id="md-time" type="time" value="${MD.time}"></div></div>
    <h2>Nutrition</h2>
    <div class="grid2">${f('kcal', 'Calories', 'kcal')}${f('protein', 'Protein (g)', 'g')}${f('carbs', 'Carbs (g)', 'g')}${f('fat', 'Fat (g)', 'g')}</div>
    <div class="card" style="margin-top:16px"><h3>🤖 Estimate with Grok</h3>
      <div class="small muted">1) Send the photo to Grok. 2) Copy Grok’s reply. 3) Paste it below.</div>
      <div style="height:10px"></div><button class="btn primary" data-act="send-grok" data-id="${MD.id}">🤖 Send to Grok</button>
      <label class="f" for="md-paste">Paste Grok reply</label><textarea id="md-paste" placeholder="kcal=500, protein=30, carbs=40, fat=20"></textarea>
      <div class="btns"><button class="btn" data-act="paste-clip">📋 Paste</button><button class="btn" data-act="fill-grok">✨ Fill fields</button></div></div>
    <label class="f" for="md-note">Note</label><input id="md-note" placeholder="What was it?" value="${esc(MD.note)}">`,
    `<button class="btn danger" data-act="del-meal" style="flex:0 0 auto;width:auto">Delete</button><button class="btn primary" data-act="save-meal">Save</button>`, () => {
      $('#md-paste').addEventListener('paste', () => setTimeout(fillFromGrok, 50));
    });
}
function readMealForm() {
  const m = MD, g = id => $(id).value;
  m.date = g('#md-date') || m.date; m.time = g('#md-time') || m.time; m.note = g('#md-note').trim();
  ['kcal', 'protein', 'carbs', 'fat'].forEach(k => { m[k] = num(g('#md-' + k)); });
}
function fillFromGrok() {
  const r = parseMacros($('#md-paste').value); const keys = Object.keys(r);
  if (!keys.length) { toast('Couldn’t find numbers. Try “kcal=500, protein=30, carbs=40, fat=20”'); return r; }
  keys.forEach(k => { $('#md-' + k).value = r[k]; });
  toast('Filled: ' + keys.map(k => k + ' ' + r[k]).join(', ') + ' — tap Save'); return r;
}
async function saveMeal() {
  readMealForm(); const rec = { ...MD }; await dbPut('meals', rec); S.foodDate = rec.date; await loadAll(); closeSheet(); render(); toast('Saved ✅');
}

/* ---------- send to Grok ---------- */
function downloadBlob(blob, name) {
  const a = document.createElement('a'); const u = URL.createObjectURL(blob); a.href = u; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(u); }, 4000);
}
async function sendToGrok(id) {
  const m = S.meals.find(x => x.id === id); if (!m) return;
  try { navigator.clipboard && navigator.clipboard.writeText(GROK_PROMPT).catch(() => {}); } catch (e) { /* ignore */ }
  const file = m.photo ? new File([m.photo], `plate-${m.date}-${m.time.replace(':', '')}.jpg`, { type: 'image/jpeg' }) : null;
  try {
    if (file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], text: GROK_PROMPT, title: 'Plate for Grok' });
      toast('Shared. Paste Grok’s reply into the “Paste Grok reply” box.'); return 'shared';
    }
    if (!file && navigator.share) { await navigator.share({ text: GROK_PROMPT }); return 'shared-text'; }
  } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  if (file) { downloadBlob(m.photo, file.name); }
  toast('Photo saved to downloads and the question is copied. Send both to Grok, then paste its reply.', 6000); return 'fallback';
}

/* ---------- profile / plan sheets ---------- */
function openProfile() {
  const st = S.settings;
  openSheet('Profile & goals', `<label class="f" for="pf-name">Name</label><input id="pf-name" value="${esc(st.name)}">
    <label class="f" for="pf-goal">Workouts per week</label><input id="pf-goal" inputmode="numeric" value="${st.goalWorkouts ?? ''}">
    <div class="grid2"><div><label class="f" for="pf-cal">Daily calories</label><input id="pf-cal" inputmode="numeric" placeholder="optional" value="${st.calGoal ?? ''}"></div>
    <div><label class="f" for="pf-pro">Daily protein (g)</label><input id="pf-pro" inputmode="numeric" placeholder="optional" value="${st.proteinGoal ?? ''}"></div></div>
    <div class="grid2"><div><label class="f" for="pf-wu">Weight unit</label><select id="pf-wu"><option value="lb">lb</option><option value="kg">kg</option></select></div>
    <div><label class="f" for="pf-du">Distance unit</label><select id="pf-du"><option value="mi">miles</option><option value="km">km</option></select></div></div>`,
    '<button class="btn primary" data-act="save-profile">Save</button>', () => { $('#pf-wu').value = st.weightUnit; $('#pf-du').value = st.distUnit; });
}
async function saveProfile() {
  const st = S.settings;
  st.name = $('#pf-name').value.trim(); st.goalWorkouts = num($('#pf-goal').value); st.calGoal = num($('#pf-cal').value); st.proteinGoal = num($('#pf-pro').value);
  st.weightUnit = $('#pf-wu').value; st.distUnit = $('#pf-du').value; await saveSettings(); closeSheet(); render(); toast('Saved ✅');
}
const tplToText = t => t.map(e => `${e.name} ${e.sets}x${e.reps}`).join('\n');
function parseTemplate(text) {
  return text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const m = l.match(/^(.*?)[\s\-–:|]*(\d+)\s*[x×]\s*(\S.*)$/i);
    return m && m[1].trim() ? { name: m[1].trim(), sets: Number(m[2]), reps: m[3].trim() } : { name: l, sets: 3, reps: '10' };
  });
}
function openPlanEditor() {
  const st = S.settings, p = st.plan;
  const kindOpts = sel => Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${v.icon} ${v.label}</option>`).join('');
  openSheet('Edit plan', `<label class="f" for="pe-name">Plan name</label><input id="pe-name" value="${esc(p.name)}">
    <h2>Week</h2><div class="dayrow tiny muted"><span></span><span>Session</span><span>Time</span><span>Min</span></div>
    ${p.days.map((d, i) => `<div class="dayrow"><b>${DAYS[i]}</b><select data-pe-kind="${i}">${kindOpts(d.kind)}</select><input type="time" data-pe-time="${i}" value="${d.time || ''}"><input inputmode="numeric" data-pe-dur="${i}" value="${d.dur ?? ''}"></div>`).join('')}
    <div class="tiny muted" style="margin-top:8px">Times and minutes are used for calendar reminders.</div>
    <h2>Strength A exercises</h2><div class="tiny muted">One per line, e.g. “Goblet squat 3x8-10”</div><textarea id="pe-A" style="min-height:140px">${esc(tplToText(st.templates.A))}</textarea>
    <h2>Strength B exercises</h2><textarea id="pe-B" style="min-height:140px">${esc(tplToText(st.templates.B))}</textarea>`,
    '<button class="btn primary" data-act="save-plan">Save plan</button>', sheet => {
      $$('[data-pe-kind]', sheet).forEach(sel => sel.addEventListener('change', () => { const i = sel.dataset.peKind; const k = KINDS[sel.value]; const d = $(`[data-pe-dur="${i}"]`); d.value = k.dur || ''; if (!$(`[data-pe-time="${i}"]`).value) $(`[data-pe-time="${i}"]`).value = defTime(+i); }));
    });
}
async function savePlan() {
  const st = S.settings;
  st.plan.name = $('#pe-name').value.trim() || 'My plan';
  st.plan.days = st.plan.days.map((d, i) => ({ kind: $(`[data-pe-kind="${i}"]`).value, time: $(`[data-pe-time="${i}"]`).value || defTime(i), dur: num($(`[data-pe-dur="${i}"]`).value) ?? KINDS[$(`[data-pe-kind="${i}"]`).value].dur }));
  const A = parseTemplate($('#pe-A').value), B = parseTemplate($('#pe-B').value);
  if (A.length) st.templates.A = A; if (B.length) st.templates.B = B;
  await saveSettings(); closeSheet(); render(); toast('Plan saved ✅');
}
function openSwitchPlan() {
  openSheet('Switch template', `<p class="muted small">This replaces the days in your plan. Your workout history and strength exercises stay as they are. You can edit any day afterwards.</p>
    ${Object.entries(PLAN_PRESETS).map(([id, p]) => `<div class="radio" data-act="apply-preset" data-id="${id}"><b>${esc(p.name)}</b><div class="muted small">${esc(p.blurb)}</div></div>`).join('')}`, '');
}
async function applyPreset(id) {
  if (!(await confirmDlg(`Replace your current plan with “${PLAN_PRESETS[id].name}”?`))) return;
  S.settings.plan = planFromPreset(id); S.settings.goalWorkouts = PLAN_PRESETS[id].goal; await saveSettings(); closeSheet(); render(); toast('Plan switched — tap Edit plan to tweak it');
}

/* ---------- calendar reminders sheet ---------- */
function openCalendar() {
  const st = S.settings, r = st.reminders;
  const sched = st.plan.days.map((d, i) => d.kind === 'rest' ? '' : `<div class="row small" style="padding:4px 0"><b style="width:44px">${DAYS[i]}</b><div class="grow">${KINDS[d.kind].icon} ${esc(KINDS[d.kind].label)}</div><span class="muted">${esc(fmtTime(d.time || defTime(i)))}</span></div>`).join('');
  openSheet('Calendar reminders', `
    <p class="muted small">Creates repeating weekly events for your plan, each with an alert. iPhone Calendar handles the notifications, so they work offline and when the app is closed.</p>
    <div class="card"><h3>Workouts</h3>${sched || '<div class="muted small">No sessions in your plan yet.</div>'}
      <div class="tiny muted" style="margin-top:6px">Change days and times in Me → Edit plan.</div>
      <label class="f" for="cal-alarm">Alert</label><select id="cal-alarm">${[[0, 'At start time'], [10, '10 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [120, '2 hours before']].map(([v, l]) => `<option value="${v}" ${v === r.alarmMin ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="card"><h3>Meal logging reminders (optional)</h3><div class="tiny muted">Daily nudge to photograph your plate.</div>
      ${Object.entries(r.meals).map(([k, v]) => `<div class="row" style="margin-top:10px"><input type="checkbox" id="cal-${k}-on" ${v.on ? 'checked' : ''}><label for="cal-${k}-on" class="grow">${MEALS[k]}</label><input type="time" id="cal-${k}-t" value="${v.time}" style="width:150px;margin:0"></div>`).join('')}</div>
    <div class="small muted">Tapping <b>Add to my calendar</b> opens the iPhone share sheet. Choose <b>Calendar</b> (or Save to Files, then open the file), then tap <b>Add All</b>. Doing it again after you change the plan updates the same events.</div>`,
    `<button class="btn primary" data-act="ics-share">📅 Add to my calendar</button>`, sheet => {
      sheet.querySelector('.sheet-body').insertAdjacentHTML('beforeend', `<div class="btns"><button class="btn sm" data-act="ics-download">Download .ics</button><button class="btn sm" data-act="ics-open">Open file link</button></div>`);
    });
}
function readCalOpts() {
  const r = S.settings.reminders; r.alarmMin = Number($('#cal-alarm').value);
  Object.keys(r.meals).forEach(k => { r.meals[k] = { on: $(`#cal-${k}-on`).checked, time: $(`#cal-${k}-t`).value || r.meals[k].time }; });
  return { alarmMin: r.alarmMin, meals: r.meals };
}
function makeICS() {
  const opts = readCalOpts(); S.settings.icsSeq = (S.settings.icsSeq || 0) + 1;
  const res = buildICS(S.settings, S.settings.templates, opts);
  return res;
}
const icsPersist = async text => {
  saveSettings();
  try { const c = await caches.open('papi-user'); await c.put('papi-plan.ics', new Response(text, { headers: { 'Content-Type': 'text/calendar; charset=utf-8' } })); return true; } catch (e) { return false; }
};
async function icsShare() {
  const { text, count } = makeICS();
  if (!count) { toast('Nothing to add yet — pick some days in your plan first'); return; }
  const file = new File([text], 'papi-trainer-plan.ics', { type: 'text/calendar' });
  icsPersist(text);
  try {
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Papi Trainer plan' }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  downloadBlob(new Blob([text], { type: 'text/calendar' }), 'papi-trainer-plan.ics');
  toast('Saved papi-trainer-plan.ics — open it to add the events to Calendar', 6000);
}
function icsDownload() {
  const { text, count } = makeICS(); if (!count) { toast('Nothing to add yet'); return; }
  icsPersist(text); downloadBlob(new Blob([text], { type: 'text/calendar' }), 'papi-trainer-plan.ics'); toast('Saved papi-trainer-plan.ics', 4000);
}
async function icsOpen() {
  const { text, count } = makeICS(); if (!count) { toast('Nothing to add yet'); return; }
  const ok = await icsPersist(text); if (!ok) { icsDownload(); return; }
  window.open(new URL('papi-plan.ics', location.href).href, '_blank');
}

/* ---------- backup ---------- */
const blobToDataURL = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
const dataURLToBlob = async u => (await fetch(u)).blob();
async function buildBackup() {
  const meals = await Promise.all(S.meals.map(async m => ({ ...m, photo: m.photo ? await blobToDataURL(m.photo) : null })));
  return { app: 'papi-trainer', version: 1, exportedAt: new Date().toISOString(), settings: S.settings, workouts: S.workouts, meals };
}
async function exportBackup() {
  toast('Preparing backup…', 5000);
  const data = await buildBackup(); const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const name = `papi-trainer-backup-${today()}.json`; const file = new File([blob], name, { type: 'application/json' });
  S.settings.lastBackup = Date.now(); await saveSettings();
  try { if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Papi Trainer backup' }); render(); return; } } catch (e) { if (e && e.name === 'AbortError') { render(); return; } }
  downloadBlob(blob, name); render(); toast('Backup saved ✅');
}
async function importBackup(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'papi-trainer') throw new Error('Not a Papi Trainer backup');
    if (!(await confirmDlg(`Import ${data.workouts?.length || 0} workouts and ${data.meals?.length || 0} meals? Entries with the same ID are overwritten; nothing else is deleted.`))) return;
    for (const w of data.workouts || []) await dbPut('workouts', w);
    for (const m of data.meals || []) await dbPut('meals', { ...m, photo: m.photo ? await dataURLToBlob(m.photo) : null });
    if (data.settings && !S.settings) { S.settings = data.settings; await saveSettings(); }
    else if (data.settings && await confirmDlg('Also replace your profile, plan and goals with the ones in the backup?')) { S.settings = data.settings; await saveSettings(); }
    await loadAll(); render(); toast('Import complete ✅');
  } catch (e) { toast('Import failed: ' + e.message, 5000); }
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const tab = e.target.closest('#tabs [data-tab]'); if (tab) { S.tab = tab.dataset.tab; render(); $('#view').scrollTop = 0; return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, d = el.dataset;
  switch (a) {
    case 'close-sheet': closeSheet(); break;
    case 'su-preset': suRead(); SU.preset = d.id; if (!SU.goalTouched) SU.goal = PLAN_PRESETS[d.id].goal; renderSetup(); break;
    case 'su-go': {
      suRead(); if (!SU.name) { toast('Please enter your name'); $('#su-name').focus(); break; }
      S.settings = defaultSettings(SU.name, SU.preset, { goalWorkouts: num(SU.goal) ?? PLAN_PRESETS[SU.preset].goal, calGoal: num(SU.cal), proteinGoal: num(SU.pro), weightUnit: SU.wu, distUnit: SU.du });
      await saveSettings(); S.tab = 'today'; render(); break;
    }
    case 'log-plan': { const pd = planDay(today()); openWorkoutSheet(null, { kind: pd.kind }); break; }
    case 'new-workout': openWorkoutSheet(null); break;
    case 'edit-workout': openWorkoutSheet(S.workouts.find(w => w.id === d.id)); break;
    case 'wk-filter': S.wkFilter = d.t; render(); break;
    case 'wf-type': readWorkoutForm(); WD.type = d.t; WD.kind = null; if (d.t !== 'strength') { /* keep exercises in memory but unused */ } WD.distUnit = d.t === 'rowing' ? 'm' : S.settings.distUnit; drawWorkoutForm(); break;
    case 'wf-tpl': readWorkoutForm(); if (d.k === 'blank') WD.exercises = [{ name: '', sets: [{ reps: '', weight: '' }, { reps: '', weight: '' }, { reps: '', weight: '' }] }]; else { WD.exercises = exercisesFromTemplate(templateFor(d.k)); WD.title = KINDS[d.k].label; } drawWorkoutForm(); break;
    case 'add-ex': readWorkoutForm(); WD.exercises.push({ name: '', sets: [{ reps: '', weight: '' }, { reps: '', weight: '' }, { reps: '', weight: '' }] }); drawWorkoutForm(); break;
    case 'del-ex': readWorkoutForm(); WD.exercises.splice(+d.i, 1); drawWorkoutForm(); break;
    case 'add-set': { readWorkoutForm(); const ex = WD.exercises[+d.i]; const last = ex.sets[ex.sets.length - 1] || {}; ex.sets.push({ reps: '', weight: last.weight || '' }); drawWorkoutForm(); break; }
    case 'del-set': readWorkoutForm(); WD.exercises[+d.i].sets.splice(+d.j, 1); drawWorkoutForm(); break;
    case 'save-workout': await saveWorkout(); break;
    case 'del-workout': if (await confirmDlg('Delete this workout?')) { await dbDel('workouts', WD.id); await loadAll(); closeSheet(); render(); toast('Deleted'); } break;
    case 'add-photo': $('#cam-input').click(); break;
    case 'add-lib': $('#lib-input').click(); break;
    case 'add-manual': await addManualMeal(); break;
    case 'food-prev': S.foodDate = addDays(S.foodDate, -1); render(); break;
    case 'food-next': S.foodDate = addDays(S.foodDate, 1); render(); break;
    case 'edit-meal': openMealSheet(d.id); break;
    case 'md-meal': MD.meal = d.k; $$('#md-meals .chip').forEach(c => c.classList.toggle('on', c.dataset.k === d.k)); break;
    case 'send-grok': await sendToGrok(d.id); break;
    case 'fill-grok': fillFromGrok(); break;
    case 'paste-clip': try { const t = await navigator.clipboard.readText(); $('#md-paste').value = t; fillFromGrok(); } catch (err) { toast('Long-press the box and choose Paste instead'); $('#md-paste').focus(); } break;
    case 'save-meal': await saveMeal(); break;
    case 'del-meal': if (await confirmDlg('Delete this entry?')) { dropURL(MD.id); await dbDel('meals', MD.id); await loadAll(); closeSheet(); render(); toast('Deleted'); } break;
    case 'edit-profile': openProfile(); break;
    case 'save-profile': await saveProfile(); break;
    case 'edit-plan': openPlanEditor(); break;
    case 'save-plan': await savePlan(); break;
    case 'switch-plan': openSwitchPlan(); break;
    case 'apply-preset': await applyPreset(d.id); break;
    case 'open-cal': openCalendar(); break;
    case 'ics-share': await icsShare(); break;
    case 'ics-download': icsDownload(); break;
    case 'ics-open': await icsOpen(); break;
    case 'export': await exportBackup(); break;
    case 'import': $('#import-input').click(); break;
    case 'reset': if (await confirmDlg('Erase ALL workouts, meals and settings on this phone? This cannot be undone.') && await confirmDlg('Really erase everything?')) {
      await Promise.all(['workouts', 'meals', 'meta'].map(dbClear)); urlCache.forEach((u, k) => dropURL(k)); S.settings = null; S.workouts = []; S.meals = []; SU.name = ''; render(); } break;
  }
});
$('#cam-input').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; addMealFromFile(f); });
$('#lib-input').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; addMealFromFile(f); });
$('#import-input').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; importBackup(f); });
document.addEventListener('input', e => {
  if (!WD || !['wf-dur', 'wf-dist'].includes(e.target.id) || WD.type !== 'rowing') return;
  const sp = $('#wf-split'); const s = calcSplit(parseDuration($('#wf-dur').value), num($('#wf-dist') && $('#wf-dist').value));
  if (sp) sp.placeholder = s ? fmtSplit(s) + ' (auto)' : 'auto';
});
function netState() { $('#offline-pill').hidden = navigator.onLine; }
window.addEventListener('online', netState); window.addEventListener('offline', netState);

/* ---------- boot ---------- */
async function boot() {
  netState();
  try { await loadAll(); } catch (e) { $('#view').innerHTML = '<div class="empty">Storage is unavailable (private browsing?). Papi Trainer needs IndexedDB.</div>'; return; }
  render();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(r => { window.__swReg = r; }).catch(err => console.warn('SW failed', err));
}
window.PapiTest = { parseMacros, parseDuration, calcSplit, fmtSplit, buildICS, parseTemplate, S, KINDS, defaultSettings, compressImage };
boot();
