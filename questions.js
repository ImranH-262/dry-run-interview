import { SHEET_URL } from './config.js';

export function parseCSV(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// "90", "90s", "90 seconds", "2 min", "1.5 minutes", "1:30", "1m 30s"
export function parseSeconds(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  let m;
  if ((m = s.match(/^(\d+):([0-5]\d)$/))) return +m[1] * 60 + +m[2];
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)?$/))) return Math.round(+m[1]);
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)(?:\s*(\d+)\s*(?:s|sec|secs|second|seconds)?)?$/))) return Math.round(+m[1] * 60 + +(m[2] || 0));
  return NaN;
}

const ALIASES = {
  school: ['school', 'university', 'college', 'institution'],
  program: ['program', 'programme', 'course', 'faculty', 'degree'],
  question: ['question', 'questions', 'prompt', 'question text'],
  type: ['type', 'format', 'question type', 'response type'],
  prep: ['prep_seconds', 'prep', 'prep time', 'preparation time', 'prep seconds', 'time to prepare', 'preparation'],
  response: ['response_seconds', 'response', 'response time', 'response seconds', 'time to respond', 'answer time', 'time to answer'],
  category: ['category', 'theme', 'topic'],
};
const norm = s => String(s ?? '').trim().toLowerCase().replace(/[_\s]+/g, ' ').replace(/\s*\(.*\)$/, '');
export const keyOf = q => [q.school, q.program, q.text].map(norm).join('|');

// One question per slot, in order, or null if the sheet can't fill them all.
// `pool` should already be in the order you'd like questions used.
export function fillFormat(format, pool) {
  const plain = s => norm(s).replace(/[^a-z0-9]+/g, ' '), used = new Set(), out = [];
  for (const slot of format?.slots || []) {
    const free = pool.filter(q => !used.has(q.key) && q.type === slot.type);
    const fits = slot.category ? free.filter(q => plain(q.category) === plain(slot.category)) : free;
    const q = fits.find(q => !slot.response || q.response === slot.response) || fits[0];
    if (!q) return null;
    used.add(q.key); out.push(q);
  }
  return out.length ? out : null;
}

export function readQuestions(csv) {
  const rows = parseCSV(csv);
  const issues = [], questions = [], seen = new Set();
  const isHead = r => r.some(c => ALIASES.question.includes(norm(c)));
  const h = rows.findIndex(isHead);
  if (h < 0) return { questions, issues: [{ row: 1, problem: 'No column called "question" was found.' }] };
  const col = {};
  for (const [name, list] of Object.entries(ALIASES)) col[name] = rows[h].findIndex(c => list.map(norm).includes(norm(c)));
  const get = (r, name) => col[name] < 0 ? '' : String(r[col[name]] ?? '').trim();
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i], n = i + 1;
    if (r.every(c => !c.trim())) continue;
    const text = get(r, 'question').replace(/\s+/g, ' ');
    if (!text) { issues.push({ row: n, problem: 'Skipped: the question is blank.' }); continue; }
    const rawType = norm(get(r, 'type'));
    const type = /^(written|text|typed|essay|writing)/.test(rawType) ? 'written' : 'video';
    if (rawType && type === 'video' && !/^video/.test(rawType)) issues.push({ row: n, problem: `"${get(r, 'type')}" is not video or written. Treated as video.` });
    const time = (name, label, fallback, min, max) => {
      const v = parseSeconds(get(r, name));
      if (v !== null && v >= min && v <= max) return v;
      issues.push({ row: n, problem: v === null ? `No ${label}. Used ${fallback} seconds.` : `${label[0].toUpperCase() + label.slice(1)} "${get(r, name)}" can't be used. Used ${fallback} seconds.` });
      return fallback;
    };
    const q = { school: get(r, 'school') || 'General', program: get(r, 'program'), category: get(r, 'category'), text, type,
      prep: type === 'written' ? 0 : time('prep', 'prep time', 30, 0, 900),
      response: time('response', 'response time', type === 'written' ? 300 : 90, 5, 3600) };
    q.key = keyOf(q);
    if (seen.has(q.key)) { issues.push({ row: n, problem: 'Skipped: this question is already in the sheet.' }); continue; }
    seen.add(q.key); questions.push(q);
  }
  if (!questions.length && !issues.length) issues.push({ row: h + 1, problem: 'There are no questions under the headings.' });
  return { questions, issues };
}

export function sheetCsvUrl(url) {
  url = url.trim();
  let m;
  if ((m = url.match(/\/spreadsheets\/d\/e\/([\w-]+)/))) {
    const gid = url.match(/[?#&]gid=(\d+)/);
    return `https://docs.google.com/spreadsheets/d/e/${m[1]}/pub?output=csv${gid ? `&gid=${gid[1]}&single=true` : ''}`;
  }
  if ((m = url.match(/\/spreadsheets\/d\/([\w-]+)/))) {
    const gid = url.match(/[?#&]gid=(\d+)/);
    return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? `&gid=${gid[1]}` : ''}`;
  }
  return url;
}

async function getText(url) {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const t = await r.text();
  if (/^\s*<(!doctype|html)/i.test(t)) throw new Error('Not a CSV file');
  return t;
}

// Live sheet, then the last copy that worked on this computer, then the built-in file.
export async function loadQuestions(sheet = SHEET_URL) {
  const cacheKey = 'dryrun.sheet:' + sheet;
  if (sheet) {
    try {
      const text = await getText(sheetCsvUrl(sheet));
      const out = readQuestions(text);
      if (!out.questions.length) throw new Error('No questions');
      try { localStorage.setItem(cacheKey, text); } catch {}
      return { ...out, source: 'sheet' };
    } catch (e) { console.warn('Question sheet did not load:', e.message); }
    let saved = null; try { saved = localStorage.getItem(cacheKey); } catch {}
    if (saved) return { ...readQuestions(saved), source: 'saved' };
  }
  return { ...readQuestions(await getText('questions.csv')), source: sheet ? 'backup' : 'file' };
}
