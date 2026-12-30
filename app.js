import { loadQuestions, fillFormat } from './questions.js';
import { FORMATS } from './config.js';
import * as db from './store.js';
import * as media from './media.js';
import { icon } from './icons.js';

const root = document.getElementById('app'), liveEl = document.getElementById('live'), dlg = document.getElementById('dialog');
const $ = (s, el = root) => el.querySelector(s), $$ = (s, el = root) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const clock = s => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const span = s => s < 60 ? plural(s, 'second') : s % 60 ? `${Math.floor(s / 60)} min ${s % 60} sec` : plural(s / 60, 'minute');
const about = s => s < 60 ? 'under a minute' : `about ${plural(Math.round(s / 60), 'minute')}`;
const when = t => new Date(t).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const size = b => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB';
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const say = t => { liveEl.textContent = ''; requestAnimationFrame(() => { liveEl.textContent = t; }); };
const prefs = { get(k, d) { try { return JSON.parse(localStorage.getItem('dryrun.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('dryrun.' + k, JSON.stringify(v)); } catch {} } };

const RATINGS = [
  ['Poor', 'Missed the question, or ran out of things to say.'],
  ['Fair', 'Answered it, but the example was vague or hard to follow.'],
  ['Good', 'Clear answer with one real example and how it turned out.'],
  ['Great', 'Specific and well structured, and it showed what you learned.'],
  ['Exceptional', 'Natural and memorable. You would be happy to submit this one.'],
];

let bank = { questions: [], issues: [], source: 'file' }, cleanup = null, live = null, routing = 0;
const guard = () => { const me = routing; return () => me !== routing || !!live; };

function view(html, { title, wide, bare } = {}) {
  cleanup?.(); cleanup = null;
  const at = location.hash.split('/')[1] || '';
  const nav = [['interview', 'Interview'], ['practice', 'Practice'], ['sessions', 'Recordings']]
    .map(([h, l]) => `<a href="#/${h}" ${at === h || (h === 'sessions' && at === 'review') ? 'aria-current="page"' : ''}>${l}</a>`).join('');
  root.innerHTML = bare ? html : `<header class="top"><a class="brand" href="#/"><span class="mark"></span>Dry Run</a><nav aria-label="Main">${nav}</nav></header><main class="${wide ? 'wide' : ''}">${html}</main>`;
  document.title = title ? `${title} | Dry Run` : 'Dry Run';
  scrollTo(0, 0);
  const h = $('h1'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
}

async function ask({ title, body, yes, no = 'Cancel', danger, tag = '' }) {
  if (dlg.open) await new Promise(r => dlg.addEventListener('close', r, { once: true }));
  return new Promise(res => {
    dlg.dataset.tag = tag;
    dlg.innerHTML = `<h2 id="dlg-title">${esc(title)}</h2><p>${esc(body)}</p><div class="row end"><button class="btn quiet" value="no">${esc(no)}</button>${yes ? `<button class="btn ${danger ? 'danger' : ''}" value="yes">${esc(yes)}</button>` : ''}</div>`;
    dlg.onclick = e => { const b = e.target.closest('button'); if (b) dlg.close(b.value); };
    dlg.onclose = () => res(dlg.returnValue === 'yes');
    dlg.returnValue = 'no';
    dlg.showModal();
  });
}
const tell = (title, body) => ask({ title, body, no: 'OK' });
const go = h => { if (location.hash === h) route(); else location.hash = h; };
const timing = q => q.type === 'written' ? `${span(q.response)} to write` : `${q.prep ? span(q.prep) + ' to prepare, ' : 'No prep time, '}${span(q.response)} to answer`;
const kind = q => `<span class="kind">${icon(q.type === 'written' ? 'pencil-simple' : 'video-camera')}${q.type === 'written' ? 'Written' : 'Video'}</span>`;
const lengthOf = qs => qs.reduce((s, q) => s + q.prep + q.response, 0);

async function history() {
  const seen = new Map();
  for (const k of await db.listTakes()) { const h = seen.get(k.key) || { n: 0, last: 0 }; h.n++; h.last = Math.max(h.last, k.createdAt); seen.set(k.key, h); }
  return seen;
}

/* ---------- Home ---------- */
async function home() {
  const stale = guard();
  const [sessions, takes] = await Promise.all([db.listSessions(), db.listTakes()]);
  if (stale()) return;
  const paused = sessions.find(s => s.status === 'interrupted');
  const recent = sessions.filter(s => s !== paused).slice(0, 4);
  const deck = shuffle(bank.questions); let at = 0;
  const notes = [];
  if (bank.source === 'saved') notes.push('The question sheet could not be reached, so these are the questions from your last visit.');
  if (bank.source === 'backup') notes.push('The question sheet could not be reached, so these are the built-in questions.');
  if (bank.questions.length && bank.questions.every(q => q.school.startsWith('Sample '))) notes.push('These are sample questions, so you can try things out. The real ones are not loaded yet.');
  view(`
    <section class="hero">
      <div class="hero-in">
        <div>
          <h1>Practise your interview on camera</h1>
          <p>Timed questions, one take each, then watch yourself back.</p>
          <div class="row"><a class="btn light" href="#/interview">Start an interview</a><a class="btn ghost" href="#/practice">Practise questions</a></div>
        </div>
        ${deck.length ? `<div class="deal"><div class="deal-top"><span id="deal-meta"></span><button class="icon-btn" id="another" aria-label="Show another question">${icon('shuffle')}</button></div>
          <p class="deal-q" id="deal-q"></p>
          <div class="deal-foot"><span id="deal-time"></span><button class="btn" id="answer">Answer this</button></div></div>` : ''}
      </div>
    </section>
    <div class="page">
      ${notes.map(n => `<p class="note">${icon('info')}<span>${n}</span></p>`).join('')}
      ${bank.issues.length ? `<details class="note">
        <summary>${icon('warning')}<span>${plural(bank.issues.length, 'row')} in the question sheet need${bank.issues.length === 1 ? 's' : ''} a look</span></summary>
        <ul>${bank.issues.map(i => `<li>Row ${i.row}: ${esc(i.problem)}</li>`).join('')}</ul></details>` : ''}
      ${paused ? `<section class="resume"><div><h2>Your interview was interrupted</h2><p>${esc(paused.school)}. You have ${plural(paused.questions.length - paused.next, 'question')} left.</p></div>
        <div class="row"><button class="btn quiet" id="finish">Finish here</button><button class="btn" id="resume">Continue interview</button></div></section>` : ''}
      <section><h2>Recent recordings</h2>
        ${recent.length ? sessionList(recent, takes) : `<p class="empty">Nothing recorded yet. Your answers will appear here after your first interview or practice.</p>`}
        <p class="fine">Recordings are saved only in this browser on this computer. Clearing your browser data deletes them, so download any you want to keep.</p></section>
    </div>`, { wide: true });
  const deal = () => { const q = deck[at % deck.length]; $('#deal-meta').textContent = [q.school, q.program].filter(Boolean).join(', '); $('#deal-q').textContent = q.text; $('#deal-time').textContent = timing(q); };
  if (deck.length) { deal(); $('#another').onclick = () => { at++; deal(); }; $('#answer').onclick = () => begin('practice', [deck[at % deck.length]]); }
  if (paused) {
    $('#resume').onclick = async () => { paused.status = 'active'; await db.hold(paused.id); await db.saveSession(paused); run(paused, paused.next); };
    $('#finish').onclick = async () => { await db.saveSession({ ...paused, status: 'complete' }); go('#/review/' + paused.id); };
  }
  bindDelete();
}

function sessionList(sessions, takes) {
  return `<ul class="sessions">${sessions.map(s => {
    const mine = takes.filter(k => k.sessionId === s.id), rated = mine.filter(k => k.rating);
    const answered = new Set(mine.map(k => k.qi)).size;
    const name = s.mode === 'practice' && s.questions.length === 1 ? s.questions[0].text : [s.school, s.program].filter(Boolean).join(', ');
    return `<li><a href="#/review/${s.id}"><strong>${esc(name)}</strong><span>${s.mode === 'practice' ? 'Practice' : 'Interview'}, ${when(s.createdAt)}</span></a>
      <span class="count">${s.mode === 'interview' ? `${answered} of ${s.questions.length} answered` : plural(mine.length, 'take')}</span>
      <span class="count">${rated.length ? 'Best: ' + RATINGS[Math.max(...rated.map(k => k.rating)) - 1][0] : 'Not rated'}</span>
      <button class="icon-btn" data-del="${s.id}" aria-label="Delete ${esc(name)}, ${when(s.createdAt)}">${icon('trash')}</button></li>`;
  }).join('')}</ul>`;
}
function bindDelete() {
  $$('[data-del]').forEach(b => b.onclick = async () => {
    if (!await ask({ title: 'Delete this session?', body: 'Its recordings, notes and ratings will be gone for good.', yes: 'Delete', danger: true })) return;
    await db.deleteSession(b.dataset.del); route();
  });
}
async function sessionsPage() {
  const stale = guard();
  const [sessions, takes, sp] = await Promise.all([db.listSessions(), db.listTakes(), db.space()]);
  if (stale()) return;
  view(`<h1>Recordings</h1>${sessions.length ? `<p class="lede">${plural(takes.length, 'answer')} saved in this browser, using about ${size(sp.used)}.</p>${sessionList(sessions, takes)}`
    : `<div class="empty"><p>Nothing recorded yet.</p><a class="btn" href="#/interview">Start an interview</a></div>`}`, { title: 'Recordings' });
  bindDelete();
}

/* ---------- Interview setup ---------- */
function interviewSetup() {
  const schools = [...new Set(bank.questions.map(q => q.school))];
  if (!schools.length) return noQuestions();
  const pick = { school: '', program: '', format: 'real', kind: 'all', n: 5, ...prefs.get('setup', {}) };
  if (!schools.includes(pick.school)) pick.school = schools[0];
  const inSchool = () => bank.questions.filter(q => q.school === pick.school);
  // A question with no program applies to every program at that school.
  const inProgram = () => inSchool().filter(q => !pick.program || !q.program || q.program === pick.program);
  const pool = () => inProgram().filter(q => pick.kind === 'all' || q.type === pick.kind);
  const format = () => FORMATS[pick.school], canReal = () => !!fillFormat(format(), inProgram()), isReal = () => pick.format === 'real' && canReal();
  view(`<h1>Set up your interview</h1>
    <div class="setup"><form id="setup">
      <fieldset><legend>School</legend><div class="tiles">${schools.map(s => `<label class="tile"><input type="radio" name="school" value="${esc(s)}"><span><strong>${esc(s)}</strong><small>${plural(bank.questions.filter(q => q.school === s).length, 'question')}</small></span></label>`).join('')}</div></fieldset>
      <fieldset id="programs"></fieldset>
      <fieldset id="formats"></fieldset>
      <fieldset id="kinds"></fieldset>
      <fieldset id="count"><legend>Number of questions</legend><div class="stepper"><button type="button" class="icon-btn" id="less" aria-label="One fewer question">${icon('minus')}</button><output id="n" aria-live="polite"></output><button type="button" class="icon-btn" id="more" aria-label="One more question">${icon('plus')}</button><span id="avail"></span></div></fieldset>
    </form>
    <aside class="summary"><h2 id="sum-title"></h2><p id="sum-time"></p>
      <ul><li>${icon('timer')}Prep time runs first, then recording starts by itself.</li><li>${icon('video-camera')}You get one take per question. No replays until the end.</li><li>${icon('check')}Submit early, or let the time run out.</li></ul>
      <button class="btn big" id="start">Continue</button></aside></div>`, { title: 'Interview' });
  const chips = (name, list) => `<div class="chips">${list.map(([v, l]) => `<label class="chip"><input type="radio" name="${name}" value="${esc(v)}" ${pick[name] === v ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
  const update = part => {
    $$('[name=school]').forEach(r => r.checked = r.value === pick.school);
    if (part !== 'n') {
      const programs = [...new Set(inSchool().map(q => q.program).filter(Boolean))];
      if (!programs.includes(pick.program)) pick.program = '';
      if (part !== 'program' && part !== 'kind') { $('#programs').hidden = !programs.length; $('#programs').innerHTML = `<legend>Program</legend>${chips('program', [['', 'All programs'], ...programs.map(p => [p, p])])}`; }
      $('#formats').hidden = !canReal();
      if (part !== 'format') $('#formats').innerHTML = canReal() ? `<legend>Format</legend>${chips('format', [['real', 'Real format'], ['own', 'Choose your own']])}<p class="fine" id="format-note"></p>` : '';
      const both = new Set(inProgram().map(q => q.type)).size > 1;
      if (!both) pick.kind = 'all';
      if (part !== 'kind') { $('#kinds').hidden = !both || isReal(); $('#kinds').innerHTML = `<legend>Question type</legend>${chips('kind', [['all', 'Video and written'], ['video', 'Video only'], ['written', 'Written only']])}`; }
    }
    const real = isReal(); $('#count').hidden = real;
    if ($('#format-note')) $('#format-note').textContent = real ? format().about : `Pick the ${$('#kinds').hidden ? '' : 'type and '}number of questions.`;
    const p = pool(); pick.n = Math.min(Math.max(1, pick.n), p.length);
    $('#n').textContent = pick.n; $('#avail').textContent = `${p.length} available`;
    $('#less').disabled = pick.n <= 1; $('#more').disabled = pick.n >= p.length;
    const mix = real && fillFormat(format(), inProgram());
    $('#sum-title').textContent = plural(real ? mix.length : pick.n, 'question');
    $('#sum-time').textContent = `${[pick.school, pick.program].filter(Boolean).join(', ')}. Allow ${about(real ? lengthOf(mix) : lengthOf(p) / p.length * pick.n)}.`;
    prefs.set('setup', pick);
  };
  $('#setup').onsubmit = e => e.preventDefault();
  $('#setup').onchange = e => { pick[e.target.name] = e.target.value; update(e.target.name); };
  $('#less').onclick = () => { pick.n--; update('n'); };
  $('#more').onclick = () => { pick.n++; update('n'); };
  $('#start').onclick = async () => {
    const seen = await history();
    // Least recently answered first, in random order among ties.
    const fresh = list => shuffle(list).sort((a, b) => (seen.get(a.key)?.last || 0) - (seen.get(b.key)?.last || 0));
    begin('interview', isReal() ? fillFormat(format(), fresh(inProgram())) : shuffle(fresh(pool()).slice(0, pick.n)), pick);
  };
  update();
}
const noQuestions = () => view(`<h1>No questions yet</h1><p class="lede">The question sheet is empty or could not be read. Check it, then reload this page.</p>`, { title: 'No questions' });

/* ---------- Practice picker ---------- */
async function practiceSetup() {
  if (!bank.questions.length) return noQuestions();
  const stale = guard(), seen = await history();
  if (stale()) return;
  const chosen = new Set(), schools = [...new Set(bank.questions.map(q => q.school))];
  const f = { school: '', kind: '', text: '' };
  view(`<h1>Practise questions</h1><p class="lede">Choose your questions. After each answer you can watch it, record it again, or move on.</p>
    <div class="filters">
      <label class="field"><span>School</span><select id="f-school"><option value="">All schools</option>${schools.map(s => `<option>${esc(s)}</option>`).join('')}</select></label>
      <label class="field"><span>Type</span><select id="f-kind"><option value="">Video and written</option><option value="video">Video</option><option value="written">Written</option></select></label>
      <label class="field grow"><span>Search</span><input id="f-text" type="search" autocomplete="off"></label>
      <button class="btn quiet" id="random">${icon('shuffle')}Pick 5 for me</button>
    </div>
    <div id="qlist"></div>
    <div class="tray"><div><strong id="tray-n" aria-live="polite"></strong><button class="link" id="clear">Clear</button></div>
      <label class="field inline"><span>Prep time</span><select id="pace"><option value="sheet">Set by each question</option><option value="rapid">Rapid fire: 5 seconds</option></select></label>
      <button class="btn" id="start">Start practice</button></div>`, { title: 'Practice' });
  $('#pace').value = prefs.get('pace', 'sheet');
  const match = q => (!f.school || q.school === f.school) && (!f.kind || q.type === f.kind) && (!f.text || (q.text + ' ' + q.program).toLowerCase().includes(f.text));
  const tray = () => {
    const qs = bank.questions.filter(q => chosen.has(q.key));
    $('#tray-n').textContent = qs.length ? `${plural(qs.length, 'question')} chosen, ${about(lengthOf(qs))}` : 'No questions chosen';
    $('#start').disabled = !qs.length; $('#clear').hidden = !qs.length;
  };
  const list = () => {
    const qs = bank.questions.filter(match), groups = new Map();
    for (const q of qs) { const g = [q.school, q.program].filter(Boolean).join(', '); groups.set(g, [...(groups.get(g) || []), q]); }
    $('#qlist').innerHTML = qs.length ? [...groups].map(([g, items]) => `<fieldset class="group"><legend>${esc(g)}</legend>${items.map(q => {
      const n = seen.get(q.key)?.n;
      return `<label class="pick"><input type="checkbox" value="${esc(q.key)}" ${chosen.has(q.key) ? 'checked' : ''}><span class="pick-t">${esc(q.text)}<small>${timing(q)}${n ? `. Answered ${n === 1 ? 'once' : n + ' times'}` : ''}</small></span>${kind(q)}</label>`;
    }).join('')}</fieldset>`).join('') : `<p class="empty">No questions match. Try a different search or filter.</p>`;
  };
  $('#qlist').onchange = e => { e.target.checked ? chosen.add(e.target.value) : chosen.delete(e.target.value); tray(); };
  $('#f-school').onchange = e => { f.school = e.target.value; list(); };
  $('#f-kind').onchange = e => { f.kind = e.target.value; list(); };
  $('#f-text').oninput = e => { f.text = e.target.value.trim().toLowerCase(); list(); };
  $('#pace').onchange = e => prefs.set('pace', e.target.value);
  $('#clear').onclick = () => { chosen.clear(); list(); tray(); };
  $('#random').onclick = () => {
    chosen.clear();
    shuffle(bank.questions.filter(match)).sort((a, b) => (seen.get(a.key)?.last || 0) - (seen.get(b.key)?.last || 0)).slice(0, 5).forEach(q => chosen.add(q.key));
    list(); tray();
  };
  $('#start').onclick = () => {
    const rapid = $('#pace').value === 'rapid';
    begin('practice', bank.questions.filter(q => chosen.has(q.key)).map(q => ({ ...q, prep: rapid && q.type === 'video' ? Math.min(5, q.prep) : q.prep })));
  };
  list(); tray();
}

/* ---------- Camera check ---------- */
function cameraCheck({ cta, onReady, onBack }) {
  return new Promise(() => {
    view(`<main class="check"><button class="link back" id="back">${icon('arrow-left')}Back</button>
      <h1>Check your camera and microphone</h1>
      <div class="check-grid"><div class="screen"><video id="pv" autoplay muted playsinline class="mirror"></video><div class="screen-msg" id="msg"><p>Choose "Allow" if your browser asks to use your camera.</p></div></div>
      <div class="check-side">
        <label class="field"><span>Camera</span><select id="cam"></select></label>
        <label class="field"><span>Microphone</span><select id="mic"></select></label>
        <div class="meter-box"><span id="heard">Say something to test your microphone.</span><div class="meter" aria-hidden="true">${'<i></i>'.repeat(16)}</div></div>
        <button class="btn quiet" id="sample" disabled>${icon('record')}Record a 5-second sample</button>
        <button class="btn big" id="ready" disabled>${esc(cta)}</button>
        <p class="fine">Sit facing a light, with your eyes near the top of the frame. Look at the camera, not the screen.</p>
      </div></div></main>`, { title: 'Camera check', bare: true });
    const pv = $('#pv'), msg = $('#msg'), ready = $('#ready'), sample = $('#sample'), bars = $$('.meter i');
    let heard = false, dead = false, sampling = null, url = null, attempt = 0;
    const off = media.every(() => {
      const l = media.level() ?? 0; const on = Math.round(Math.sqrt(l) * bars.length);
      bars.forEach((b, i) => b.classList.toggle('on', i < on));
      if (l > .06 && !heard) { heard = true; $('#heard').textContent = 'Your microphone is working.'; }
    });
    const showLive = () => { if (url) { URL.revokeObjectURL(url); url = null; } pv.controls = false; pv.removeAttribute('src'); pv.srcObject = media.cam.stream; pv.muted = true; pv.classList.add('mirror'); pv.play().catch(() => {}); };
    const fail = e => {
      const [t, b] = media.camError(e);
      ready.disabled = sample.disabled = true; msg.hidden = false;
      msg.innerHTML = `<div role="alert"><h2>${t}</h2><p>${b}</p><button class="btn" id="retry">Try again</button></div>`;
      $('#retry').onclick = () => connect();
    };
    const connect = async ids => {
      const me = ++attempt; heard = false;
      if (!media.supported()) return fail({ name: 'x' });
      ready.disabled = sample.disabled = true;
      msg.hidden = false; msg.innerHTML = '<p>Choose "Allow" if your browser asks to use your camera.</p>';
      // Chrome or macOS can leave the request unanswered. Explain it, but keep waiting in case he is still choosing.
      const slow = setTimeout(() => {
        if (dead || me !== attempt) return;
        msg.innerHTML = `<div role="alert"><h2>Your camera is not answering</h2><p>Look for a pop-up asking to use the camera or microphone, and allow it. If there isn't one, quit Chrome completely, open it again and come back to this page.</p><p>On a Mac, also check that Chrome is on under Camera and Microphone in System Settings, Privacy &amp; Security.</p><button class="btn" id="reload">Reload page</button></div>`;
        $('#reload').onclick = () => location.reload();
      }, 8000);
      try { await media.openCam(ids ?? prefs.get('devices', {})); } catch (e) { if (!dead && me === attempt) fail(e); return; } finally { clearTimeout(slow); }
      if (dead) return media.closeCam();
      if (me !== attempt) return;
      msg.hidden = true; showLive();
      const devs = await navigator.mediaDevices.enumerateDevices(), cur = k => media.cam.stream?.getTracks().find(t => t.kind === k)?.getSettings().deviceId;
      if (dead || me !== attempt) return;
      for (const [sel, dk, tk] of [['#cam', 'videoinput', 'video'], ['#mic', 'audioinput', 'audio']]) {
        const want = (tk === 'video' ? media.cam.ids.cam : media.cam.ids.mic) || cur(tk);
        $(sel).innerHTML = devs.filter(d => d.kind === dk).map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === want ? 'selected' : ''}>${esc(d.label || `${tk === 'video' ? 'Camera' : 'Microphone'} ${i + 1}`)}</option>`).join('');
      }
      $('#heard').textContent = 'Say something to test your microphone.';
      media.cam.stream.getTracks().forEach(t => t.addEventListener('ended', () => { if (!dead && media.cam.stream?.getTracks().includes(t)) { media.closeCam(); fail({ name: 'NotFoundError' }); } }));
      ready.disabled = sample.disabled = false;
    };
    const change = () => { const ids = { cam: $('#cam').value, mic: $('#mic').value }; prefs.set('devices', ids); connect(ids); };
    $('#cam').onchange = $('#mic').onchange = change;
    sample.onclick = async () => {
      if (url) { showLive(); sample.innerHTML = icon('record') + 'Record a 5-second sample'; return; }
      if (sampling) return;
      sample.disabled = ready.disabled = $('#cam').disabled = $('#mic').disabled = true;
      try {
        sampling = media.record('sample', { save: false }); await sampling.started;
        await new Promise(r => media.countdown(5, t => { sample.textContent = `Recording, ${clock(t)}`; }, r));
        const { blob } = await sampling.stop();
        if (dead) return;
        url = URL.createObjectURL(blob); pv.srcObject = null; pv.src = url; pv.muted = false; pv.controls = true; pv.classList.remove('mirror'); pv.play().catch(() => {});
        sample.innerHTML = icon('arrow-counter-clockwise') + 'Back to live view';
      } catch (e) { if (!dead) fail(e); }
      sampling = null;
      if (!dead) { $('#cam').disabled = $('#mic').disabled = false; sample.disabled = ready.disabled = !media.camLive(); }
    };
    ready.onclick = () => { dead = true; onReady(); };
    $('#back').onclick = () => { dead = true; media.closeCam(); onBack(); };
    cleanup = () => { dead = true; off(); sampling?.stop(); if (url) URL.revokeObjectURL(url); };
    connect();
  });
}

/* ---------- Running a session ---------- */
async function begin(mode, questions, meta) {
  if (live) return;
  const schools = [...new Set(questions.map(q => q.school))];
  const session = { id: db.uid(), mode, school: meta?.school || (schools.length === 1 ? schools[0] : 'Mixed questions'), program: meta?.program || '', createdAt: Date.now(), status: 'active', next: 0, questions };
  const need = questions.filter(q => q.type === 'video').reduce((s, q) => s + q.response, 0) * 260_000 + 50e6;
  const sp = await db.space();
  if (sp.free < need && !await ask({ title: 'This computer is low on space', body: `This session could need ${size(need)}, and the browser has ${size(sp.free)} left. Delete old recordings first, or carry on and risk losing an answer.`, yes: 'Carry on', no: 'Go back' })) return;
  db.persist();
  await db.hold(session.id); await db.saveSession(session);
  run(session, 0);
}

function run(session, start, { only = false } = {}) {
  const Q = session.questions, interview = session.mode === 'interview', last = only ? start : Q.length - 1;
  let over = false, stopTimer = null, active = null, qi = start;
  const me = live = { busy: false, exit: askExit };
  if (location.hash !== '#/run') location.hash = '#/run';
  const usesCam = Q.slice(start, last + 1).some(q => q.type === 'video');
  const back = () => quit(true);

  async function quit(home) {
    if (over) return; over = true; stopTimer?.(); media.closeCam();
    const takes = await db.listTakes(session.id);
    if (!takes.length) await db.deleteSession(session.id);
    else if (home && interview && session.next < Q.length) await db.saveSession({ ...session, status: 'interrupted' });
    else await db.saveSession({ ...session, status: 'complete' });
    db.release(session.id); if (live === me) live = null;
    go(takes.length && !home ? `#/review/${session.id}/${only ? start : interview ? 0 : Math.min(qi, last)}` : '#/');
  }
  async function askExit() {
    if (dlg.open) return;
    const yes = await ask(interview ? { title: 'End this interview?', body: 'Your answers so far are kept, including the one you are on. You will not be able to answer the remaining questions.', yes: 'End interview', no: 'Keep going', danger: true }
      : { title: 'Finish practising?', body: 'Your recordings so far are kept.', yes: 'Finish', no: 'Keep going' });
    if (!yes || over) return;
    if (active) await active('exit'); else await quit(false);
  }
  const frame = (q, i, body, bar = true) => {
    view(`<div class="run"><header class="run-top"><span class="brand"><span class="mark"></span>${interview ? 'Interview' : 'Practice'}</span>
      <span class="where">${only ? 'New take' : `Question ${i + 1} of ${Q.length}`}</span><button class="btn quiet small" id="exit">${interview ? 'End interview' : 'Finish'}</button>
      ${bar ? '<div class="bar" aria-hidden="true"><i id="bar"></i></div>' : ''}</header>${body}</div>`, { title: `Question ${i + 1}`, bare: true });
    $('#exit').onclick = askExit;
  };
  const timer = (total, warnAt = 10) => {
    const t = $('#time'), bar = $('#bar'); let shown = '', warned = total <= warnAt + 5;
    return left => {
      const c = clock(left); if (c !== shown) { t.textContent = shown = c; }
      bar.style.transform = `scaleX(${left / total})`;
      if (left <= warnAt) { t.classList.add('soon'); if (!warned) { warned = true; say(`${warnAt} seconds left`); } }
    };
  };

  function ready(i) {
    qi = i; const q = Q[i];
    frame(q, i, `<main class="ready"><h1>${i === start && i === 0 ? 'Ready for your first question?' : i === last ? 'Ready for your last question?' : 'Ready for the next question?'}</h1>
      <p class="lede">This is a ${q.type} question. You get ${q.type === 'video' && q.prep ? `${span(q.prep)} to prepare and ${span(q.response)} to answer` : `${span(q.response)} to ${q.type === 'video' ? 'answer, with no prep time' : 'write your answer'}`}.</p>
      <button class="btn big" id="go">Show question</button><p class="fine">The clock starts as soon as you do.</p></main>`, false);
    $('#go').onclick = () => question(i); $('#go').focus();
  }

  function camLost(i, saved) {
    media.closeCam();
    frame(Q[i], i, `<main class="ready"><h1>Your camera or microphone disconnected</h1><p class="lede">${saved ? 'Your answer up to that point is saved.' : 'Reconnect it to carry on.'}</p>
      <div class="row"><button class="btn big" id="fix">Reconnect</button></div></main>`, false);
    $('#fix').onclick = () => cameraCheck({ cta: 'Carry on', onBack: back, onReady: () => saved ? after(i) : question(i) });
  }

  function question(i) {
    if (over) return; qi = i; const q = Q[i];
    if (q.type === 'written') return write(i);
    if (!media.camLive()) return camLost(i, false);
    frame(q, i, `<main class="stage"><div class="stage-q"><p class="phase" id="phase">Prepare your answer</p><h1>${esc(q.text)}</h1>
      <div class="clock"><span id="time" role="timer"></span><span id="clock-l">until recording starts</span></div>
      <button class="btn big" id="act">Start recording now</button><p class="fine" id="hint">Recording starts by itself when prep time runs out.</p></div>
      <div class="screen" id="screen"><video id="pv" autoplay muted playsinline class="mirror"></video><span class="rec" id="rec" hidden>${icon('record')}Recording</span></div></main>`);
    const pv = $('#pv'); pv.srcObject = media.cam.stream; pv.play().catch(() => {});
    let moved = false;
    const next = () => { if (moved || over) return; moved = true; stopTimer?.(); answer(i); };
    if (!q.prep) return next();
    $('#act').onclick = next; $('#act').focus();
    say(`You have ${span(q.prep)} to prepare.`);
    stopTimer = media.countdown(q.prep, timer(q.prep, 5), next);
  }

  const newTake = (q, i) => ({ id: db.uid(), sessionId: session.id, qi: i, key: q.key, type: q.type, status: 'recording', createdAt: Date.now(), mime: '', duration: 0, size: 0, peak: null, answer: '', rating: 0, notes: '' });
  async function consume(i) { session.next = Math.max(session.next, i + 1); await db.saveSession(session); }

  async function answer(i) {
    const q = Q[i], take = newTake(q, i), act = $('#act');
    act.disabled = true; me.busy = true;
    let rec, done = null, lost = false;
    const finish = why => done ??= (async () => {
      stopTimer?.(); offMeter();
      if (act.isConnected) { act.disabled = true; act.textContent = 'Saving...'; }
      const r = await rec.stop();
      Object.assign(take, { status: why === 'lost' ? 'partial' : 'saved', mime: r.mime, duration: r.duration, size: r.blob.size, peak: r.peak });
      let ok = r.blob.size > 0;
      if (ok) { try { await db.finishTake(take, r.blob); } catch { ok = false; await db.deleteTake(take.id).catch(() => {}); await rescue(r.blob, q); } }
      else await db.deleteTake(take.id).catch(() => {});
      active = null; me.busy = false;
      if (why === 'exit') return quit(false);
      if (why === 'lost') return camLost(i, ok);
      if (!r.blob.size) return camLost(i, false);
      after(i, ok);
    })();
    let offMeter = () => {};
    try {
      rec = media.record(take.id, { onLost: () => { lost = true; if (active) finish('lost'); } });
      take.mime = rec.mime;
      await Promise.all([rec.started, db.saveTake(take).then(() => consume(i))]);
    } catch (e) {
      console.warn('Recording did not start', e); me.busy = false; rec?.stop(); await db.deleteTake(take.id).catch(() => {});
      return over ? undefined : camLost(i, false);
    }
    if (over) { await rec.stop(); await db.deleteTake(take.id); return; }
    active = finish;
    if (lost) return finish('lost');
    offMeter = media.every(() => rec.sample());
    $('#screen').classList.add('on'); $('#rec').hidden = false; $('#phase').textContent = 'Answer now'; $('#phase').classList.add('hot');
    $('#bar').classList.add('hot'); $('#clock-l').textContent = 'left to answer'; $('#hint').textContent = 'Your answer submits by itself when time runs out.';
    $('#time').classList.remove('soon'); act.textContent = 'Submit answer'; act.onclick = () => finish('submit');
    setTimeout(() => { if (act.isConnected && !done) { act.disabled = false; act.focus(); } }, 1000); // stops a double-click from submitting
    say(`Recording. You have ${span(q.response)}.`);
    stopTimer = media.countdown(q.response, timer(q.response), () => finish('time'));
  }

  async function rescue(blob, q) {
    if (await ask({ title: 'That answer could not be saved here', body: 'The browser is probably out of space. Download the recording now, or it will be lost.', yes: 'Download it', no: 'Lose it' })) download(blob, q);
  }

  async function write(i) {
    const q = Q[i], take = newTake(q, i);
    frame(q, i, `<main class="stage"><div class="stage-q"><p class="phase hot">Write your answer</p><h1>${esc(q.text)}</h1><div class="clock"><span id="time" role="timer"></span><span>left to write</span></div>
      <button class="btn big" id="act">Submit answer</button><p class="fine">Your answer submits by itself when time runs out.</p></div>
      <div class="paper"><label for="text">Your answer</label><textarea id="text" spellcheck="false"></textarea><span id="words">0 words</span></div></main>`);
    $('#bar').classList.add('hot');
    const box = $('#text'), t0 = performance.now(); let saveT, done = null; box.focus();
    me.busy = true;
    await db.saveTake(take); await consume(i);
    const finish = why => done ??= (async () => {
      stopTimer?.(); clearTimeout(saveT); box.readOnly = true;
      if (dlg.open && dlg.dataset.tag === 'blank') dlg.close('no');
      Object.assign(take, { status: 'saved', answer: box.value, duration: (performance.now() - t0) / 1000 });
      try { await db.finishTake(take); } catch { await tell('Your answer could not be saved', 'The browser is probably out of space. Copy your text before you continue.'); }
      active = null; me.busy = false;
      why === 'exit' ? quit(false) : after(i, true);
    })();
    active = finish;
    box.oninput = () => { $('#words').textContent = plural(box.value.trim() ? box.value.trim().split(/\s+/).length : 0, 'word'); take.answer = box.value; clearTimeout(saveT); saveT = setTimeout(() => { if (!done) db.saveTake(take).catch(() => {}); }, 400); };
    $('#act').onclick = async () => { if (!box.value.trim() && !await ask({ title: 'Submit a blank answer?', body: 'You still have time left to write.', yes: 'Submit blank', no: 'Keep writing', tag: 'blank' })) return; finish('submit'); };
    say(`You have ${span(q.response)} to write.`);
    stopTimer = media.countdown(q.response, timer(q.response, 30), () => finish('time'));
  }

  function after(i, ok = true) {
    if (over) return;
    if (!interview) return ok ? watch(i) : i < last ? question(i + 1) : quit(false);
    if (i < last) return ready(i + 1);
    media.closeCam();
    finished();
  }
  async function finished() {
    over = true; await db.saveSession({ ...session, status: 'complete' }); db.release(session.id); live = null;
    view(`<main class="ready"><span class="done">${icon('check')}</span><h1>Interview complete</h1><p class="lede">You got through ${plural(Q.length, 'question')}. Now watch your answers back and rate each one.</p>
      <div class="row"><a class="btn big" href="#/review/${session.id}">Review answers</a><a class="btn quiet big" href="#/">Later</a></div></main>`, { title: 'Complete', bare: true });
  }
  async function watch(i) {
    qi = i; const q = Q[i];
    frame(q, i, `<main class="watch"><div id="pane"></div><div class="tray"><button class="btn quiet" id="again">${icon('arrow-counter-clockwise')}${q.type === 'written' ? 'Write it again' : 'Record again'}</button>
      <button class="btn" id="next">${i < last ? 'Next question' : 'Finish practice'}</button></div></main>`, false);
    $('#again').onclick = () => question(i);
    $('#next').onclick = () => i < last ? question(i + 1) : quit(false);
    const pane = $('#pane'), done = await answerPane(pane, session, i);
    if (pane.isConnected) cleanup = done; else done();
  }

  // Must stay last: everything above has to exist before the first question shows.
  const first = () => interview ? ready(start) : question(start);
  if (usesCam && !media.camLive()) cameraCheck({ cta: interview ? 'Continue to interview' : 'Start practice', onReady: first, onBack: back }); else first();
}

/* ---------- Watching an answer ---------- */
function download(blob, q) {
  const a = document.createElement('a'), u = URL.createObjectURL(blob);
  a.href = u; a.download = `${[q.school, q.text.slice(0, 50)].join(' ').replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '-')}.${blob.type.includes('mp4') ? 'mp4' : blob.type.includes('webm') ? 'webm' : 'txt'}`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60_000);
}

async function answerPane(el, session, qi, takeId) {
  const q = session.questions[qi];
  let takes = (await db.listTakes(session.id)).filter(k => k.qi === qi && k.status !== 'recording');
  let take = takes.find(k => k.id === takeId) || takes.at(-1), url = null, noteT = null, gen = 0, pending = null;
  const flush = () => { clearTimeout(noteT); if (pending) { const [id, notes] = pending; pending = null; db.patchTake(id, { notes }).catch(() => {}); } };
  const draw = async () => {
    const me = ++gen; flush();
    const blob = take?.type === 'video' ? await db.getBlob(take.id) : null;
    if (me !== gen || !el.isConnected) return;
    if (url) URL.revokeObjectURL(url); url = blob ? URL.createObjectURL(blob) : null;
    const n = takes.indexOf(take);
    const warn = !take ? '' : take.status === 'partial' ? 'This answer was cut off before you finished.' : take.type === 'video' && take.peak !== null && take.peak < .04 ? 'We barely heard anything. Check that the right microphone is chosen before your next answer.' : '';
    el.innerHTML = `<div class="pane"><article class="answer"><h1 tabindex="-1">${esc(q.text)}</h1>
      ${takes.length > 1 ? `<div class="chips takes" role="group" aria-label="Takes">${takes.map((k, i) => `<button class="chip-b" aria-pressed="${k === take}" data-take="${i}">Take ${i + 1}</button>`).join('')}</div>` : ''}
      ${!take ? '<p class="empty">You did not answer this question.</p>' : take.type === 'written' ? `<div class="written">${take.answer.trim() ? esc(take.answer) : '<em>Left blank.</em>'}</div>`
        : url ? `<video id="play" class="play" src="${url}" controls playsinline preload="auto"></video>` : '<p class="empty">This recording is missing from the browser.</p>'}
      ${warn ? `<p class="note">${icon('warning')}<span>${warn}</span></p>` : ''}
      ${take ? `<div class="answer-meta"><span>${take.duration ? `${clock(Math.min(take.duration, q.response))} of ${clock(q.response)} used` : `${clock(q.response)} allowed`}</span>
        <span class="row">${url || take.answer ? `<button class="link" id="dl">${icon('download-simple')}Download</button>` : ''}<button class="link" id="rm">${icon('trash')}Delete take</button></span></div>
      <label class="field"><span>Notes</span><textarea id="notes" rows="3">${esc(take.notes)}</textarea></label>` : ''}</article>
      ${take ? `<fieldset class="rate"><legend>How did it go?</legend>${RATINGS.map(([l, d], i) => `<label class="score"><input type="radio" name="rating" value="${i + 1}" ${take.rating === i + 1 ? 'checked' : ''}><span><strong>${l}</strong>${d}</span></label>`).join('')}</fieldset>` : ''}</div>`;
    $$('[data-take]', el).forEach(b => b.onclick = () => { take = takes[+b.dataset.take]; draw(); });
    const v = $('#play', el);
    // Some browsers save recordings without a length. Seeking past the end makes them work it out.
    if (v) v.onloadedmetadata = () => { if (v.duration === Infinity) { v.currentTime = 1e7; v.ondurationchange = () => { if (v.duration !== Infinity) { v.currentTime = 0; v.ondurationchange = null; } }; } };
    if (!take) return;
    const t = take;
    $('#notes', el).oninput = e => { t.notes = e.target.value; pending = [t.id, t.notes]; clearTimeout(noteT); noteT = setTimeout(flush, 400); };
    $$('[name=rating]', el).forEach(r => r.onchange = () => { t.rating = +r.value; db.patchTake(t.id, { rating: t.rating }); });
    const dl = $('#dl', el); if (dl) dl.onclick = () => download(blob || new Blob([q.text + '\n\n' + t.answer], { type: 'text/plain' }), q);
    $('#rm', el).onclick = async () => {
      if (!await ask({ title: 'Delete this take?', body: 'The recording, notes and rating will be gone for good.', yes: 'Delete', danger: true })) return;
      pending = null; await db.deleteTake(t.id); takes = takes.filter(k => k !== t); take = takes[Math.min(n, takes.length - 1)]; draw();
    };
  };
  await draw();
  return () => { gen++; flush(); if (url) URL.revokeObjectURL(url); };
}

async function review(id, n) {
  const stale = guard(), session = await db.getSession(id);
  if (stale()) return;
  if (!session) return view(`<h1>That session is gone</h1><p class="lede">It may have been deleted, or recorded in a different browser.</p><a class="btn" href="#/sessions">See recordings</a>`, { title: 'Not found' });
  const total = session.questions.length, i = Math.min(Math.max(0, n || 0), total - 1), q = session.questions[i];
  view(`<div class="rev-top"><div><strong>${esc([session.school, session.program].filter(Boolean).join(', '))}</strong><span>${session.mode === 'practice' ? 'Practice' : 'Interview'}, ${when(session.createdAt)}</span></div>
    <nav class="pager" aria-label="Answers"><a class="icon-btn" ${i ? `href="#/review/${id}/${i - 1}"` : 'role="link" aria-disabled="true"'} aria-label="Previous answer">${icon('arrow-left')}</a><span>${i + 1} of ${total}</span><a class="icon-btn" ${i < total - 1 ? `href="#/review/${id}/${i + 1}"` : 'role="link" aria-disabled="true"'} aria-label="Next answer">${icon('arrow-right')}</a></nav></div>
    <div id="pane"></div>
    <div class="rev-foot"><button class="btn quiet" id="redo">${icon('arrow-counter-clockwise')}${session.mode === 'practice' ? (q.type === 'written' ? 'Write it again' : 'Record again') : 'Practise this question'}</button>
    ${i < total - 1 ? `<a class="btn" href="#/review/${id}/${i + 1}">Next answer</a>` : '<a class="btn" href="#/sessions">All recordings</a>'}</div>`, { title: 'Review' });
  $('#redo').onclick = async () => {
    if (session.mode !== 'practice') return begin('practice', [q]);
    session.status = 'active'; await db.hold(session.id); await db.saveSession(session); run(session, i, { only: true });
  };
  const done = await answerPane($('#pane'), session, i);
  if (stale()) done(); else cleanup = done;
}

/* ---------- Routing ---------- */
async function route() {
  if (live) { if (location.hash !== '#/run') { location.hash = '#/run'; live.exit(); } return; }
  const [, page, id, n] = location.hash.split('/'), me = ++routing;
  try {
    if (page === 'interview') interviewSetup();
    else if (page === 'practice') await practiceSetup();
    else if (page === 'sessions') await sessionsPage();
    else if (page === 'review') await review(id, +n);
    else await home();
  } catch (e) {
    if (me !== routing) return;
    console.error(e);
    view(`<h1>This page could not load</h1><p class="lede">Reload and try again. If you are in a private window, open this link in a normal one, because recordings can't be saved there.</p>`, { title: 'Problem' });
  }
}
addEventListener('hashchange', route);
addEventListener('beforeunload', e => { if (live?.busy) e.preventDefault(); });

try { bank = await loadQuestions(); } catch (e) { console.error(e); bank.issues = [{ row: 1, problem: 'The question file could not be loaded.' }]; }
try { await db.recover(); } catch (e) { console.warn('Recovery skipped', e); }
if (location.hash === '#/run') window.history.replaceState(null, '', '#/');
route();
