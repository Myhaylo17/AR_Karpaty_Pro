// Точка входу. Спершу – лише легкий інтерфейс і камера; 3D та розпізнавання довантажуються паралельно,
// тому кнопки реагують одразу, а зображення з камери з’являється без очікування.
// Налаштування через адресу: ?quality=low|medium|high · ?atm=0..3 · ?debug=1 · ?nosw
import { UI, $ } from './ui.js';
import { openCamera, closeCamera, CameraError } from './camera.js';
import { vibrate, painted } from './util.js';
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

// скільки мс від відкриття сторінки зайняв кожен крок (видно з ?debug=1)
const timings = {};
const mark = name => { timings[name] ??= Math.round(performance.now()); };

const setScreen = s => { state.screen = s; body.dataset.screen = s; };
const sceneReady = () => !!exp?.S.ready;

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
  if (!stage) return;
  stage.resize(window.innerWidth, window.innerHeight);
  if (state.screen === 'ar' && tracker.ready && video.videoWidth) stage.arCamera(video, tracker.projection());
  else {
    stage.studioCamera();
    video.removeAttribute('style');
  }
  if (body.classList.contains('studio')) paintBackdrop($('backdrop'), state.screen === 'ar' ? video : null);
}

/* ───────── завантаження ───────── */
const progress = { code: 0, model: 0, lib: 0, scene: 0 };
function report() {
  ui.loading(Math.min(1, progress.code * 0.2 + progress.model * 0.4 + progress.lib * 0.25 + progress.scene * 0.15));
}

let trackerModule;      // проміс: бібліотека розпізнавання + мітка (не потрібні для режиму без камери)

// Сцена: three.js, модель, шейдери. Виконується один раз одразу після відкриття сторінки.
async function loadEngine() {
  const [{ Stage }, { Experience }, { Tracker }] = await Promise.all([
    import('./stage.js'), import('./experience.js'), import('./tracker.js'),
  ]);
  progress.code = 1; report(); mark('код');

  stage = new Stage($('gl'));
  exp = new Experience(stage, ui);
  tracker = new Tracker({
    video,
    onResize: () => layout(),
    onPose: matrix => {
      const was = exp.S.shown;
      stage.setPose(matrix);
      if (matrix && !was) { mark('мітка'); exp.targetFound(); }
      else if (!matrix && was) exp.targetLost();
    },
  });
  state.quality = initialQuality();
  stage.maxDpr = QUALITY[state.quality].dpr;
  tracker.trackSide = QUALITY[state.quality].track;
  layout();

  trackerModule = tracker.loadLibrary('assets/targets.mind').then(() => { progress.lib = 1; report(); mark('бібліотека'); });
  trackerModule.catch(() => {});      // помилку покаже запуск камери; режим без камери працює й так

  const [route] = await Promise.all([
    fetch('assets/data/route.json').then(r => r.json()),
    stage.loadModel('assets/model.glb', k => { progress.model = Math.min(k, 0.95); report(); }),
    stage.loadShadow('assets/shadow.png'),
  ]);
  progress.model = 1; report(); mark('модель');
  exp.init(route);
  exp.fx.setLite(QUALITY[state.quality].lite);
  await stage.precompile(exp.fx);
  progress.scene = 1; report(); mark('сцена');

  initGestures($('touch'), exp.gestureHandlers());
  requestAnimationFrame(t => { last = t; frame(t); });
}

/* ───────── запуск камери ───────── */
const CAMERA_HELP = {
  denied: 'Доступ до камери заборонено. Дозвольте камеру для цього сайту в налаштуваннях браузера й спробуйте знову.',
  nocamera: 'Камеру не знайдено. Відкрийте сторінку на телефоні або перегляньте діораму без камери.',
  busy: 'Камеру зараз використовує інший застосунок. Закрийте його й спробуйте знову.',
  nosignal: 'Камера не передає зображення. Закрийте інші застосунки з камерою та оновіть сторінку.',
  insecure: 'Камера працює лише через захищене з’єднання. Відкрийте адресу, що починається з https://.',
  unsupported: 'Цей браузер не дає доступу до камери. Відкрийте сторінку в Chrome або Safari.',
};
const explain = e => e instanceof CameraError ? CAMERA_HELP[e.kind]
  : 'Не вдалося запустити AR. Перевірте з’єднання й оновіть сторінку.';

let engine;             // проміс завантаження сцени

async function buildTracker() {
  await engine;
  await trackerModule;
  await tracker.rebuilding;
  if (!tracker.ready) {
    ui.preparing('Налаштовуємо розпізнавання…');
    await painted();
    await tracker.build();
  }
  mark('готово');
  stage.setMarkerWidth(tracker.markerWidth);
}

function setButtons(disabled, label = 'Увімкнути камеру') {
  $('btnStart').disabled = $('btnDemo').disabled = disabled;
  $('btnStart').querySelector('span').textContent = label;
}

async function startAR() {
  if (state.screen !== 'start') return;
  ui.startError('');
  setScreen('starting');
  setButtons(true, 'Дозвольте камеру…');
  const hint = setTimeout(() => ui.startError('Не бачите запиту на доступ до камери? Відкрийте це посилання в Safari або Chrome, а не всередині іншого застосунку.'), 8000);
  try {
    mark('дотик');
    await openCamera(video);              // першим і без очікування на інше – дозвіл запитується одразу
    mark('камера');
    clearTimeout(hint);
    ui.startError('');
    setScreen('ar');                      // камеру видно вже зараз, решта довантажується поверх
    layout();
    ui.status('', 'Готуємо AR…');
    ui.scanning(true);
    ui.preparing('Завантажуємо сцену…');
    keepAwake();
    await buildTracker();
    layout();
    ui.preparing(null);
    ui.status('', 'Наведіть камеру на обкладинку');
  } catch (e) {
    console.error(e);
    closeCamera(video);
    ui.preparing(null);
    ui.scanning(false);
    setScreen('start');
    ui.startError(explain(e));
  } finally {
    clearTimeout(hint);
    setButtons(false);
  }
}

async function startDemo() {
  if (state.screen !== 'start') return;
  ui.startError('');
  setScreen('starting');
  setButtons(true);
  $('btnDemo').querySelector('span').textContent = 'Завантажуємо сцену…';
  try {
    await engine;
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
    setButtons(false);
    $('btnDemo').querySelector('span').textContent = 'Переглянути без камери';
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
    ui.toast('Запускаємо камеру…', 8000);
    state.exitPending = -1;
    try {
      await openCamera(video);
      await buildTracker();
    } catch (e) {
      console.error(e);
      closeCamera(video);
      state.exitPending = 0;
      ui.toast(explain(e), 4500);
      return;
    }
    ui.preparing(null);
    ui.hideNow('toast');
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

let last = 0;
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
    openCamera(video).then(layout).catch(e => ui.toast(explain(e), 4500));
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
// кнопки сцени: поки вона довантажується, пояснюємо це замість «мовчання»
const sceneTap = (id, fn) => tap(id, e => {
  if (sceneReady()) fn(e);
  else ui.toast('Ще кілька секунд – готуємо сцену…', 1600);
});
const needScene = () => {
  if (exp.S.shown || exp.S.insp) return true;
  ui.toast('Спочатку наведіть камеру на обкладинку');
  vibrate(20);
  return false;
};

function bindUI() {
  tap('btnStart', startAR);
  tap('btnDemo', startDemo);

  sceneTap('btnHike', () => {
    ui.atmSheet(false);
    if (!needScene() || exp.S.trans) return;
    if (exp.hiking) exp.cancelHike();
    else exp.startHike();
  });
  sceneTap('btnInspect', () => {
    ui.atmSheet(false);
    if (exp.S.insp) closeInspect();
    else { exp.cancelHike(); openInspect(); }
  });
  sceneTap('btnTour', () => {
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

  sceneTap('btnAuto', () => {
    const S = exp.S;
    S.auto = !S.auto;
    S.last = performance.now();
    ui.pressed('btnAuto', S.auto);
    ui.toast(S.auto ? 'Автообертання увімкнено' : 'Автообертання вимкнено', 1500);
  });
  sceneTap('btnMode', () => {
    exp.S.mode = exp.S.mode === 'move' ? 'rotate' : 'move';
    ui.setMode(exp.S.mode);
  });
  sceneTap('btnReset', () => {
    exp.reset();
    ui.toast(exp.S.insp ? 'Вигляд скинуто' : 'Положення скинуто', 1400);
    vibrate(10);
  });
  tap('btnSound', () => {
    const on = Snd.toggle();
    ui.sound(on);
    Snd.mood(ATMOSPHERES[state.atm].night, ATMOSPHERES[state.atm].snow);
  });
  sceneTap('btnShot', async () => {
    if (!needScene()) return;
    ui.flash(); vibrate(12);
    try { await snapshot({ stage, video, ui, studio: exp.S.insp, demo: state.screen === 'demo', atm: state.atm }); }
    catch (e) { console.error(e); ui.toast('Не вдалося зробити знімок'); }
  });
  tap('btnHelp', () => { ui.atmSheet(false); $('help').showModal(); });

  sceneTap('cardClose', () => exp.interrupt());
  sceneTap('cardPrev', () => exp.step(-1));
  sceneTap('cardNext', () => exp.step(1));
  // свайп по картці
  let sx = null;
  $('card').addEventListener('pointerdown', e => { sx = e.target.closest('button') ? null : e.clientX; });
  $('card').addEventListener('pointerup', e => {
    if (sx !== null && Math.abs(e.clientX - sx) > 50 && sceneReady()) exp.step(e.clientX < sx ? 1 : -1);
    sx = null;
  });

  document.addEventListener('keydown', e => {
    if (!exp?.S.insp) return;
    if (e.key === 'ArrowRight') exp.step(1);
    else if (e.key === 'ArrowLeft') exp.step(-1);
    else if (e.key === 'Escape') exp.interrupt();
  });

  $('touch').addEventListener('pointerdown', () => ui.atmSheet(false));
}

/* ───────── налагодження ───────── */
function debugPanel() {
  if (!params.get('debug')) return;
  const el = $('debug');
  el.hidden = false;
  setInterval(() => {
    const steps = Object.entries(timings).map(([k, v]) => `${k} ${(v / 1000).toFixed(1)}с`).join(' · ');
    el.textContent = !tracker ? steps : `render ${meter.fps} fps · якість ${QUALITY[state.quality].id} (dpr ${stage.renderer.getPixelRatio()})
track ${tracker.running ? tracker.stats.fps + ' fps · ' + tracker.stats.ms + ' мс' : 'вимкнено'} · ${video.width || 0}×${video.height || 0}
камера ${video.videoWidth}×${video.videoHeight} · мітка ${exp.S.shown ? 'є' : '—'}
${steps.replace(/((?:[^·]+·){3}[^·]+)· /g, '$1\n')}`;
  }, 500);
}

/* ───────── офлайн-кеш ───────── */
// Лише після завантаження сцени, щоб кешування не відбирало мережу в першого запуску.
function registerWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext || params.has('nosw')) return;
  setTimeout(() => navigator.serviceWorker.register('sw.js').catch(() => {}), 4000);
}

/* ───────── старт ───────── */
bindUI();
ui.setAtmosphere(state.atm);
debugPanel();
engine = loadEngine();
engine.then(() => trackerModule).then(registerWorker, e => {
  console.error(e);
  if (!sceneReady()) ui.startError('Не вдалося завантажити сцену. Перевірте з’єднання й оновіть сторінку.');
});

window.__ar = { state, timings, get exp() { return exp; }, get tracker() { return tracker; }, get stage() { return stage; }, meter };
