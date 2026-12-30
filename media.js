import { addChunk } from './store.js';

const TYPES = ['video/mp4;codecs=avc1.64001F,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
export const supported = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
const pickType = () => TYPES.find(t => MediaRecorder.isTypeSupported(t)) || '';

export const cam = { stream: null, ctx: null, analyser: null, buf: null, ids: {} };

export async function openCam(ids = cam.ids) {
  closeCam();
  const make = i => ({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, ...(i.cam ? { deviceId: { exact: i.cam } } : {}) },
    audio: { echoCancellation: true, noiseSuppression: true, ...(i.mic ? { deviceId: { exact: i.mic } } : {}) },
  });
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia(make(ids)); }
  catch (e) {
    if (e.name !== 'OverconstrainedError' || !(ids.cam || ids.mic)) throw e;
    ids = {}; stream = await navigator.mediaDevices.getUserMedia(make(ids)); // remembered device is gone
  }
  cam.stream = stream; cam.ids = ids;
  try {
    cam.ctx = new AudioContext(); cam.ctx.resume();
    cam.analyser = cam.ctx.createAnalyser(); cam.analyser.fftSize = 1024;
    cam.ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(cam.analyser);
    cam.buf = new Float32Array(1024);
  } catch { cam.analyser = null; }
  return stream;
}
export function closeCam() {
  cam.stream?.getTracks().forEach(t => t.stop());
  cam.ctx?.close().catch(() => {});
  cam.stream = cam.ctx = cam.analyser = null;
}
export const camLive = () => !!cam.stream && cam.stream.getTracks().length > 1 && cam.stream.getTracks().every(t => t.readyState === 'live');

// Loudness 0 to 1, or null when the browser can't measure it.
export function level() {
  if (!cam.analyser || cam.ctx.state !== 'running') return null;
  cam.analyser.getFloatTimeDomainData(cam.buf);
  let s = 0; for (const v of cam.buf) s += v * v;
  return Math.min(1, Math.sqrt(s / cam.buf.length) * 5);
}

export function camError(e) {
  const n = e?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return ['Camera and microphone are blocked', 'Click the icon at the left of the address bar, allow both, then try again. On a Mac, also check System Settings, Privacy & Security.'];
  if (n === 'NotFoundError') return ['No camera or microphone found', 'Plug one in or turn it on, then try again.'];
  if (n === 'NotReadableError' || n === 'AbortError') return ['Your camera is busy', 'Close other apps that might be using it, such as Zoom or FaceTime, then try again.'];
  return ['The camera could not start', 'Try again. If that fails, restart Chrome.'];
}

// Records one answer. onLost fires if the camera or mic drops out part way.
export function record(takeId, { onLost, save = true } = {}) {
  const mime = pickType(), chunks = [];
  const mr = new MediaRecorder(cam.stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 1_800_000, audioBitsPerSecond: 128_000, videoKeyFrameIntervalDuration: 2000 });
  let seq = 0, t0 = 0, peak = null, lost = false, chunkFail = false, stopping;
  const writes = [];
  const lose = () => { if (!lost && !stopping) { lost = true; onLost?.(); } };
  const tracks = cam.stream.getTracks();
  tracks.forEach(t => t.addEventListener('ended', lose));
  mr.onerror = lose;
  const stopped = new Promise(r => mr.addEventListener('stop', r, { once: true }));
  mr.addEventListener('stop', lose);
  mr.ondataavailable = e => {
    if (!e.data.size) return;
    chunks.push(e.data);
    if (save) writes.push(addChunk(takeId, seq++, e.data).catch(() => { chunkFail = true; }));
  };
  const started = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new DOMException('No start', 'AbortError')), 6000);
    mr.addEventListener('start', () => { clearTimeout(t); t0 = performance.now(); res(); }, { once: true });
  });
  mr.start(1000);
  return {
    started, mime: mr.mimeType || mime,
    sample() { const l = level(); if (l !== null) peak = Math.max(peak ?? 0, l); return l; },
    stop() {
      return stopping ??= (async () => {
        const duration = t0 ? (performance.now() - t0) / 1000 : 0;
        if (mr.state !== 'inactive') mr.stop();
        await Promise.race([stopped, new Promise(r => setTimeout(r, 5000))]);
        await Promise.all(writes);
        tracks.forEach(t => t.removeEventListener('ended', lose));
        const type = mr.mimeType || mime;
        return { blob: new Blob(chunks, { type }), mime: type, duration, peak, chunkFail };
      })();
    },
  };
}

// Worker timer: browsers slow normal timers when he switches tabs, but not this one.
let worker; const subs = new Set();
export function every(fn) {
  if (!subs.size) {
    try {
      worker = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),100)'])));
      worker.onmessage = () => [...subs].forEach(f => f());
    } catch { const i = setInterval(() => [...subs].forEach(f => f()), 100); worker = { terminate: () => clearInterval(i) }; }
  }
  subs.add(fn);
  return () => { subs.delete(fn); if (!subs.size) { worker?.terminate(); worker = null; } };
}
export function countdown(seconds, onTick, onDone) {
  const end = performance.now() + seconds * 1000; let off = () => {}, over = false;
  const step = () => {
    if (over) return;
    const left = Math.max(0, (end - performance.now()) / 1000);
    onTick(left);
    if (left <= 0) { over = true; off(); onDone(); }
  };
  off = every(step); step();
  return () => { over = true; off(); };
}
