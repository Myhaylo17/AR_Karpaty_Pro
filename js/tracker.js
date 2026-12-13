// Камера + відстеження мітки (MindAR Controller) з власним циклом.
//  • камера показується в HD, а розпізнавання працює на зменшеному кадрі (trackSide);
//  • обробляється лише кожен НОВИЙ кадр камери – без повторної роботи над тим самим кадром;
//  • під час огляду 360° та у фоні трекер повністю зупиняється.
//
// Використовує внутрішні методи Controller із зафіксованої версії mind-ar 1.2.5 (vendor/mindar).
import * as THREE from '../vendor/three/three.module.min.js';

const WARMUP = 2;   // стільки вдалих кадрів поспіль, перш ніж показати сцену
const MISS = 10;    // стільки невдалих кадрів, перш ніж вважати мітку втраченою

export class CameraError extends Error {
  constructor(kind, cause) { super(kind); this.kind = kind; this.cause = cause; }
}

export class Tracker {
  constructor({ video, onPose, onResize }) {
    this.video = video;
    this.onPose = onPose;          // (Matrix4 | null) – поза мітки у світі камери; 1 од. = ширина обкладинки
    this.onResize = onResize;      // змінився розмір/орієнтація відео
    this.trackSide = 640;
    this.running = false;
    this.ready = false;
    this.gen = 0;
    this.stats = { fps: 0, ms: 0 };
    this.markerWidth = 1080;
    this.postMatrix = new THREE.Matrix4();
    this.pose = new THREE.Matrix4();
    this.stream = null;
    this.controller = null;
    this.Controller = null;
    this.targets = null;
  }

  async startCamera() {
    if (!window.isSecureContext) throw new CameraError('insecure');
    if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('unsupported');
    if (this.stream && this.stream.getVideoTracks().some(t => t.readyState === 'live')) {
      await this.video.play().catch(() => {});
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
    } catch (e) {
      const kind = e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'denied'
        : e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'nocamera' : 'busy';
      throw new CameraError(kind, e);
    }
    this.stream = stream;
    const v = this.video;
    v.srcObject = stream;
    await new Promise(res => (v.readyState >= 1 && v.videoWidth ? res() : v.addEventListener('loadedmetadata', res, { once: true })));
    await v.play().catch(() => {});
    if (!this.resizeBound) {
      this.resizeBound = () => this.handleVideoResize();
      v.addEventListener('resize', this.resizeBound);
    }
  }

  async loadLibrary(targetsUrl) {
    const [lib, buffer] = await Promise.all([
      this.Controller ? { Controller: this.Controller } : import('../vendor/mindar/mindar-image.prod.js'),
      this.targets || fetch(targetsUrl).then(r => {
        if (!r.ok) throw new Error('targets ' + r.status);
        return r.arrayBuffer();
      }),
    ]);
    this.Controller = lib.Controller;
    this.targets = buffer;
  }

  inputSize() {
    const vw = this.video.videoWidth, vh = this.video.videoHeight;
    const k = Math.min(1, this.trackSide / Math.max(vw, vh));
    return [Math.round(vw * k), Math.round(vh * k)];
  }

  async build() {
    this.disposeController();
    const [w, h] = this.inputSize();
    // Controller малює кадр у розмірі video.width × video.height – так зменшуємо без зайвої копії.
    this.video.width = w;
    this.video.height = h;
    this.builtFor = `${this.video.videoWidth}x${this.video.videoHeight}@${this.trackSide}`;
    const c = new this.Controller({ inputWidth: w, inputHeight: h, maxTrack: 1 });
    const { dimensions } = c.addImageTargetsFromBuffer(this.targets.slice(0));
    const [mw, mh] = dimensions[0];
    this.markerWidth = mw;
    this.postMatrix.compose(new THREE.Vector3(mw / 2, mh / 2, 0), new THREE.Quaternion(), new THREE.Vector3(mw, mw, mw));
    this.controller = c;
    await c.dummyRun(this.video);   // прогрів шейдерів, щоб перше розпізнавання не «фризило»
    this.ready = true;
  }

  disposeController() {
    this.ready = false;
    if (this.controller) {
      try { this.controller.dispose(); } catch (_) { /* вже звільнено */ }
      this.controller = null;
    }
  }

  async handleVideoResize() {
    this.onResize?.();
    const key = `${this.video.videoWidth}x${this.video.videoHeight}@${this.trackSide}`;
    if (!this.ready || key === this.builtFor || !this.video.videoWidth) return;
    await this.rebuild();
  }

  // Після перебудови трекер знову запускає головний цикл (syncTracker), щойно ready стане true.
  rebuild() {
    if (this.rebuilding) return this.rebuilding;
    this.ready = false;
    this.stop();
    this.rebuilding = Promise.resolve(this.loopDone)
      .then(() => this.build())
      .finally(() => { this.rebuilding = null; });
    return this.rebuilding;
  }

  projection() { return this.controller.getProjectionMatrix(); }

  get trackWidth() { return this.video.width; }
  get trackHeight() { return this.video.height; }

  start() {
    if (this.running || !this.ready) return;
    this.running = true;
    this.loopDone = this.loop(++this.gen).catch(e => {
      console.error('tracker', e);
      this.running = false;
    });
  }

  stop() {
    this.running = false;
    this.gen++;
    this.wake?.();
  }

  nextFrame() {
    return new Promise(res => {
      let done = false;
      const fin = () => { if (!done) { done = true; clearTimeout(t); this.wake = null; res(); } };
      const t = setTimeout(fin, 120);              // запобіжник, якщо кадр не прийшов
      this.wake = fin;
      if (this.video.requestVideoFrameCallback) this.video.requestVideoFrameCallback(fin);
      else requestAnimationFrame(fin);
    });
  }

  async loop(gen) {
    const c = this.controller;
    let tracking = false, showing = false, hits = 0, miss = 0, mvt = null, last = performance.now(), n = 0, busy = 0;
    const alive = () => this.running && gen === this.gen;
    try {
      while (alive()) {
        await this.nextFrame();
        if (!alive()) break;
        if (this.video.readyState < 2) continue;
        const t0 = performance.now();
        const input = c.inputLoader.loadInput(this.video);
        try {
          if (!tracking) {
            const m = await c._detectAndMatch(input, [0]);
            if (!alive()) break;
            if (m.targetIndex === 0) { tracking = true; mvt = m.modelViewTransform; }
          }
          if (tracking) {
            const next = await c._trackAndUpdate(input, mvt, 0);
            if (!alive()) break;
            if (next === null) tracking = false; else mvt = next;
          }
        } finally {
          input.dispose();
        }
        if (tracking) {
          miss = 0;
          if (!showing && ++hits >= WARMUP) showing = true;
          if (showing) {
            this.pose.fromArray(c.getWorldMatrix(mvt, 0)).multiply(this.postMatrix);
            this.onPose(this.pose);
          }
        } else {
          hits = 0;
          if (showing && ++miss > MISS) { showing = false; this.onPose(null); }
        }
        const now = performance.now();
        busy += now - t0; n++;
        if (now - last > 1000) {
          this.stats.fps = Math.round(n * 1000 / (now - last));
          this.stats.ms = Math.round(busy / n);
          last = now; n = 0; busy = 0;
        }
      }
    } finally {
      // зупинка трекера = мітку більше не бачимо
      if (showing) this.onPose(null);
    }
  }
}
