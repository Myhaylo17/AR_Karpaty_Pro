// Точка входу: завантаження, запуск камери, головний цикл, кнопки.
// Налаштування через адресу: ?quality=low|medium|high · ?atm=0..3 · ?debug=1 · ?nosw
import { Stage } from './stage.js';
import { Experience, vibrate } from './experience.js';
import { Tracker, CameraError } from './tracker.js';
import { UI, $ } from './ui.js';
import { Snd } from './audio.js';
import { initGestures } from './gestures.js';
import { snapshot, paintBackdrop } from './snapshot.js';
import { ATMOSPHERES, QUALITY } from './config.js';

const params = new URLSearchParams(location.search);
const body = document.body;
const video = $('cam');
const ui = new UI();

const state = {
  screen: 'start',          // start → starting → ar | demo
  atm: Math.min(Math.max(parseInt(params.get('atm'), 10) || 0, 0), ATMOSPHERES.length - 1),
  exitPending: 0,
  quality: 2,
  autoQuality: true,
  rendering: false,
};

let stage, exp, tracker, wakeLock;

const setScreen = s => { state.screen = s; body.dataset.screen = s; };

/* ───────── якість ───────── */
function initialQuality() {
  const forced = QUALITY.findIndex(q => q.id === params.get('quality'));
  if (forced >= 0) { state.autoQuality = false; return forced; }
  const weak = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 3;
  return weak ? 1 : 2;
}

function applyQuality(i) {
  state.quality = i;
  const q = QUALITY[i];
  stage.setMaxDpr(q.dpr);
  exp.fx?.setLite(q.lite);
  if (tracker.trackSide !== q.track) {
    tracker.trackSide = q.track;
    if (tracker.ready) tracker.rebuild().catch(e => console.error(e));
  }
}

const meter = { time: 0, frames: 0, settle: 0, fps: 0 };
function watchPerformance(dt) {
  if (dt > 250 || exp.fx.scanning) return;
  meter.time += dt; meter.frames++;
  if (meter.time < 2500) return;
  meter.fps = Math.round(meter.frames * 1000 / meter.time);
  meter.time = 0; meter.frames = 0;
  if (++meter.settle > 1 && state.autoQuality && meter.fps < 38 && state.quality > 0) {
    meter.settle = 0;
    applyQuality(state.quality - 1);
  }
}

/* ───────── компонування ───────── */
function layout() {
  stage.resize(window.innerWidth, window.innerHeight);
  if (state.screen === 'ar' && tracker.ready && video.videoWidth) stage.arCamera(video, tracker.projection());
  else {
    stage.studioCamera();
    video.removeAttribute('style');
  }
  if (body.classList.contains('studio')) paintBackdrop($('backdrop'), state.screen === 'ar' ? video : null);
}

/* ───────── завантаження ───────── */
const progress = { model: 0, lib: 0, rest: 0 };
const report = () => ui.loading(Math.min(1, progress.model * 0.55 + progress.lib * 0.3 + progress.rest * 0.15));

async function load() {
  stage = new Stage($('gl'));
  exp = new Experience(stage, ui);
  tracker = new Tracker({
    video,
    onResize: () => layout(),
    onPose: matrix => {
      const was = exp.S.shown;
      stage.setPose(matrix);
      if (matrix && !was) exp.targetFound();
      else if (!matrix && was) exp.targetLost();
    },
  });
  applyEarlyQuality();
  layout();

  const lib = tracker.loadLibrary('assets/targets.mind').then(() => { progress.lib = 1; report(); });
  // Помилка бібліотеки трекера не має блокувати режим «без камери» – її обробить startAR().
  lib.catch(() => {});
  const [route] = await Promise.all([
    fetch('assets/data/route.json').then(r => r.json()),
    stage.loadModel('assets/model.glb', k => { progress.model = k * 0.95; report(); }),
    stage.loadShadow('assets/shadow.png'),
  ]);
  progress.model = 1; report();
  exp.init(route);
  exp.fx.setLite(QUALITY[state.quality].lite);
  stage.precompile(exp.fx);
  progress.rest = 1; report();
  lib.then(() => ui.loading(1), () => ui.loading(1));
  return lib;
}

function applyEarlyQuality() {
  state.quality = initialQuality();
  stage.maxDpr = QUALITY[state.quality].dpr;
  tracker.trackSide = QUALITY[state.quality].track;
}

/* ───────── запуск камери ───────── */
const CAMERA_HELP = {
  denied: 'Доступ до камери заборонено. Дозвольте камеру для цього сайту в налаштуваннях браузера й спробуйте знову.',
  nocamera: 'Камеру не знайдено. Відкрийте сторінку на телефоні або перегляньте діораму без камери.',
  busy: 'Камеру зараз використовує інший застосунок. Закрийте його й спробуйте знову.',
  insecure: 'Камера працює лише через захищене з’єднання. Відкрийте адресу, що починається з https://.',
  unsupported: 'Цей браузер не дає доступу до камери. Відкрийте сторінку в Chrome або Safari.',
};
let ready;            // проміс завантаження ресурсів

async function prepareCamera() {
  await tracker.startCamera();           // першим – щоб запит дозволу йшов одразу за дотиком
  await ready;
  await tracker.loadLibrary('assets/targets.mind');
  await tracker.rebuilding;
  if (!tracker.ready) await tracker.build();
  stage.setMarkerWidth(tracker.markerWidth);
}

const explain = e => e instanceof CameraError ? CAMERA_HELP[e.kind]
  : 'Не вдалося запустити AR. Перевірте з’єднання й оновіть сторінку.';

async function startAR() {
  if (state.screen !== 'start') return;
  ui.startError('');
  setScreen('starting');
  $('btnStart').disabled = $('btnDemo').disabled = true;
  $('btnStart').querySelector('span').textContent = 'Запускаємо камеру…';
  try {
    await prepareCamera();
    setScreen('ar');
    layout();
    ui.status('', 'Наведіть камеру на обкладинку');
    ui.scanning(true);
    keepAwake();
  } catch (e) {
    console.error(e);
    setScreen('start');
    ui.startError(explain(e));
  } finally {
    $('btnStart').disabled = $('btnDemo').disabled = false;
    $('btnStart').querySelector('span').textContent = 'Увімкнути камеру';
  }
}

async function startDemo() {
  if (state.screen !== 'start') return;
  ui.startError('');
  setScreen('starting');
  $('btnStart').disabled = $('btnDemo').disabled = true;
  try {
    await ready.catch(e => { if (!exp.S.ready) throw e; });
    setScreen('demo');
    layout();
    ui.scanning(false);
    paintBackdrop($('backdrop'), null);
    exp.enterInspect(true);
    keepAwake();
  } catch (e) {
    console.error(e);
    setScreen('start');
    ui.startError('Не вдалося завантажити сцену. Перевірте з’єднання й оновіть сторінку.');
  } finally {
    $('btnStart').disabled = $('btnDemo').disabled = false;
  }
}

/* ───────── огляд 360° <-> камера ───────── */
function openInspect() {
  if (state.screen === 'ar' && video.videoWidth) paintBackdrop($('backdrop'), video);
  return exp.enterInspect();
}

async function closeInspect() {
  if (exp.S.trans || state.exitPending) return;
  if (state.screen === 'demo') {
    ui.toast('Запускаємо камеру…');
    state.exitPending = -1;
    try {
      await prepareCamera();
    } catch (e) {
      console.error(e);
      state.exitPending = 0;
      ui.toast(explain(e), 4500);
      return;
    }
    setScreen('ar');
    layout();
    exp.S.studioOnly = false;
  }
  // Спершу даємо трекеру знайти мітку – тоді діорама «прилетить» назад на обкладинку.
  body.classList.remove('studio');
  exp.interrupt();
  ui.status('', 'Шукаємо обкладинку…');
  state.exitPending = performance.now();
}

function finishExitWhenReady(now) {
  if (state.exitPending <= 0) return;
  if (exp.S.shown || now - state.exitPending > 1200) {
    if (exp.exitInspect()) state.exitPending = 0;
  }
}

/* ───────── головний цикл ───────── */
// Трекер працює лише тоді, коли потрібен: не в огляді 360° і не у фоновій вкладці.
function syncTracker() {
  if (!tracker.ready) return;
  const want = state.screen === 'ar' && !document.hidden && (!exp.S.insp || exp.S.exiting || state.exitPending > 0);
  if (want && !tracker.running) tracker.start();
  else if (!want && tracker.running) tracker.stop();
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  // На екранах 120–240 Гц малюємо через кадр (60–80 разів/с): GPU лишається для розпізнавання.
  if (now - last < 10) return;
  const raw = Math.max(now - last, 0);
  const dt = Math.min(raw, 80);
  last = now;
  syncTracker();
  finishExitWhenReady(performance.now());
  exp.update(now, dt, state.atm);
  if (exp.S.ready && exp.active && state.screen !== 'start') {
    stage.render();
    state.rendering = true;
    watchPerformance(raw);
  } else if (state.rendering) {
    stage.clear();          // коли мітки не видно, GPU повністю віддано розпізнаванню
    state.rendering = false;
  }
}

/* ───────── системні події ───────── */
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (_) { /* не критично */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    Snd.suspend();
    tracker?.stop();
    return;
  }
  Snd.resume();
  last = performance.now();
  if (state.screen === 'ar') {
    tracker.startCamera().then(layout).catch(e => ui.toast(explain(e), 4500));
    keepAwake();
  } else if (state.screen === 'demo') keepAwake();
});

let resizeT = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(layout, 80);
});

/* ───────── кнопки ───────── */
const tap = (id, fn) => $(id).addEventListener('click', fn);
const needScene = () => {
  if (exp.S.shown || exp.S.insp) return true;
  ui.toast('Спочатку наведіть камеру на обкладинку');
  vibrate(20);
  return false;
};

function bindUI() {
  tap('btnStart', startAR);
  tap('btnDemo', startDemo);

  tap('btnHike', () => {
    ui.atmSheet(false);
    if (!needScene() || exp.S.trans) return;
    if (exp.hiking) exp.cancelHike();
    else exp.startHike();
  });
  tap('btnInspect', () => {
    ui.atmSheet(false);
    if (exp.S.insp) closeInspect();
    else { exp.cancelHike(); openInspect(); }
  });
  tap('btnTour', () => {
    ui.atmSheet(false);
    if (exp.S.tour) { exp.stopTour(); ui.toast('Тур зупинено', 1200); return; }
    if (state.exitPending || exp.S.exiting) return;
    exp.cancelHike();
    if (!exp.S.insp) openInspect();
    exp.startTour();
  });
  tap('btnAtm', () => ui.atmSheet(!ui.atmOpen));
  document.querySelectorAll('[data-atm]').forEach(b => b.addEventListener('click', () => {
    state.atm = +b.dataset.atm;
    ui.setAtmosphere(state.atm);
    ui.atmSheet(false);
    vibrate(8);
  }));

  tap('btnAuto', () => {
    const S = exp.S;
    S.auto = !S.auto;
    S.last = performance.now();
    ui.pressed('btnAuto', S.auto);
    ui.toast(S.auto ? 'Автообертання увімкнено' : 'Автообертання вимкнено', 1500);
  });
  tap('btnMode', () => {
    exp.S.mode = exp.S.mode === 'move' ? 'rotate' : 'move';
    ui.setMode(exp.S.mode);
  });
  tap('btnReset', () => {
    exp.reset();
    ui.toast(exp.S.insp ? 'Вигляд скинуто' : 'Положення скинуто', 1400);
    vibrate(10);
  });
  tap('btnSound', () => {
    const on = Snd.toggle();
    ui.sound(on);
    Snd.mood(ATMOSPHERES[state.atm].night, ATMOSPHERES[state.atm].snow);
  });
  tap('btnShot', async () => {
    if (!needScene()) return;
    ui.flash(); vibrate(12);
    try { await snapshot({ stage, video, ui, studio: exp.S.insp, demo: state.screen === 'demo', atm: state.atm }); }
    catch (e) { console.error(e); ui.toast('Не вдалося зробити знімок'); }
  });
  tap('btnHelp', () => { ui.atmSheet(false); $('help').showModal(); });

  tap('cardClose', () => exp.interrupt());
  tap('cardPrev', () => exp.step(-1));
  tap('cardNext', () => exp.step(1));
  // свайп по картці
  let sx = null;
  $('card').addEventListener('pointerdown', e => { sx = e.target.closest('button') ? null : e.clientX; });
  $('card').addEventListener('pointerup', e => {
    if (sx !== null && Math.abs(e.clientX - sx) > 50) exp.step(e.clientX < sx ? 1 : -1);
    sx = null;
  });

  document.addEventListener('keydown', e => {
    if (!exp.S.insp) return;
    if (e.key === 'ArrowRight') exp.step(1);
    else if (e.key === 'ArrowLeft') exp.step(-1);
    else if (e.key === 'Escape') exp.interrupt();
  });

  initGestures($('touch'), exp.gestureHandlers());
  $('touch').addEventListener('pointerdown', () => ui.atmSheet(false));
}

/* ───────── налагодження ───────── */
function debugPanel() {
  if (!params.get('debug')) return;
  const el = $('debug');
  el.hidden = false;
  setInterval(() => {
    el.textContent = `render ${meter.fps} fps · якість ${QUALITY[state.quality].id} (dpr ${stage.renderer.getPixelRatio()})
track ${tracker.running ? tracker.stats.fps + ' fps · ' + tracker.stats.ms + ' мс' : 'вимкнено'} · ${video.width || 0}×${video.height || 0}
камера ${video.videoWidth}×${video.videoHeight} · мітка ${exp.S.shown ? 'є' : '—'}`;
  }, 500);
}

/* ───────── старт ───────── */
ready = load();
if (exp) bindUI();         // без WebGL сцена не створюється – показуємо лише повідомлення
ui.setAtmosphere(state.atm);
debugPanel();
if (exp) requestAnimationFrame(t => { last = t; frame(t); });
ready.catch(e => {
  console.error(e);
  if (!exp?.S.ready) ui.startError('Не вдалося завантажити сцену. Перевірте з’єднання й оновіть сторінку.');
});

window.__ar = { state, get exp() { return exp; }, get tracker() { return tracker; }, get stage() { return stage; }, meter };

if ('serviceWorker' in navigator && window.isSecureContext && !params.has('nosw')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
