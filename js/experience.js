// Поведінка 3D-сцени: поява, переміщення/поворот/масштаб, огляд 360°, тур, похід маршрутом, точки інтересу.
// Інтерфейс не чіпає напряму – повідомляє про події через ui-об’єкт, переданий у конструктор.
import * as THREE from '../vendor/three/three.module.min.js';
import { FX } from './fx.js';
import { Snd } from './audio.js';
import { HOME, LIMITS, PIVOT_Y, HIKE_MS, TOUR_STEP_MS, IDLE_AUTOROTATE_MS, ROUTE_INFO, buildPOI } from './config.js';

const { clamp, lerp } = THREE.MathUtils;
const AMBER = 0xE9B44C;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const out3 = x => 1 - Math.pow(1 - x, 3);
const inOut = x => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
const spring = x => (x <= 0 ? 0 : x >= 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * (2 * Math.PI / 3)) + 1);
const AX = new THREE.Vector3(1, 0, 0), AZ = new THREE.Vector3(0, 0, 1);
const Q_VIEW = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.42, 0, 0));    // ракурс огляду: трохи зверху
const Q_FOCUS = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.55, 0, 0));

export const vibrate = p => {
  try {
    if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(p);
  } catch (_) { /* не підтримується */ }
};

export class Experience {
  constructor(stage, ui) {
    this.stage = stage;
    this.ui = ui;
    this.S = {
      x: HOME.x, y: HOME.y, scale: HOME.scale, yaw: HOME.yaw, tilt: HOME.tilt,
      auto: true, mode: 'move', shown: false, vel: 0, velP: 0, last: 0, dragging: false, intro: -1, tween: null,
      insp: false, studioOnly: false, kt: 0, k: 0, trans: false, exiting: false, ex: 0, iz: 1, px: 0, py: 0,
      q: Q_VIEW.clone(), focus: -1, tour: null, ready: false,
    };
    this.hike = { t: -1 };
    this.pulse = -1;
    this.bob = 0;
    this.ringT = -1;
    this.lastScan = -1e9;
    this.found = 0;
    this.lostAt = -1e9;
    this.occ = [];
    this.occT = 0;
    this.occI = 0;
    this.v = {
      a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), o: new THREE.Vector3(), d: new THREE.Vector3(),
      q: new THREE.Quaternion(), e: new THREE.Euler(), m: new THREE.Matrix4(), ray: new THREE.Raycaster(), n: new THREE.Vector2(),
    };
    this.from = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: 1 };
  }

  init(route) {
    const st = this.stage;
    this.route = route;
    const fx = this.fx = FX.create(st.model, route, {});
    const ext = fx.ext, curve = fx.curve;

    // пройдена частина стежки
    const tube = this.tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 240, 0.0017, 6, false), new THREE.MeshBasicMaterial({ color: AMBER }));
    tube.geometry.setDrawRange(0, 0); tube.frustumCulled = false; ext.add(tube);

    // мандрівник
    const pin = this.pin = new THREE.Group();
    const m = new THREE.MeshStandardMaterial({ color: AMBER, emissive: 0x6b4a10, roughness: 0.4, metalness: 0.1 });
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 20, 14), m); head.position.y = 0.0165;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.0042, 0.012, 16), m); tip.rotation.x = Math.PI; tip.position.y = 0.0065;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.002, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff })); dot.position.set(0, 0.0165, 0.0035);
    pin.add(head, tip, dot); pin.visible = false; ext.add(pin);

    this.trail = [];
    for (let i = 0; i < 9; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: FX.glowTex, color: AMBER, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
      s.scale.setScalar(0.011 - i * 0.0009); ext.add(s); this.trail.push(s);
    }

    // «хвилі» на вершині
    const ring = this.summitRing = new THREE.Mesh(new THREE.RingGeometry(0.004, 0.0056, 40), new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(route.summit[0], route.summit[1] + 0.0025, route.summit[2]); ext.add(ring);

    // хмаринки
    this.clouds = [[0, 0.085, 0.165, 0.00018, 0.085], [2.2, 0.07, 0.185, -0.00013, 0.07], [4.1, 0.095, 0.150, 0.00011, 0.095]].map(([a, r, y, sp, w]) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: FX.glowTex, transparent: true, opacity: 0.2, depthWrite: false }));
      s.scale.set(w, w * 0.5, 1); s.userData = { a, r, y, sp }; ext.add(s); return s;
    });

    // кільце, що розходиться від мітки під час розпізнавання
    const wave = this.wave = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.5, 72), new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
    wave.position.z = 0.003; wave.visible = false; st.anchor.add(wave);

    this.POI = buildPOI(route);
    this.ui.buildPOI(this.POI, i => this.focus(i, true));
    this.S.ready = true;
  }

  // чи є взагалі що малювати
  get active() { return this.S.shown || this.S.insp || this.S.exiting; }

  /* ───────── мітка ───────── */
  targetFound() {
    const S = this.S, st = this.stage;
    S.shown = true;
    if (S.insp) { st.rig.scale.setScalar(1); S.intro = -1; return; }
    const now = performance.now();
    S.last = now;
    if (now - this.lostAt < 1500) {          // коротка втрата – без повторної «появи»
      this.ui.onFound(this.found, this.hiking);
      return;
    }
    S.intro = 0;
    st.rig.scale.setScalar(0.0001);
    this.found++;
    if (now - this.lastScan > 9000) { this.fx.scan(); this.fx.burst(); }
    this.lastScan = now;
    this.ringT = 0; this.wave.visible = true;
    vibrate(15); Snd.chime(1);
    this.ui.onFound(this.found, this.hiking);
  }

  targetLost() {
    const S = this.S;
    S.shown = false; S.dragging = false;
    if (S.insp) return;
    this.lostAt = performance.now();
    this.ui.onLost();
  }

  /* ───────── огляд 360° ───────── */
  enterInspect(studioOnly = false) {
    const S = this.S, st = this.stage;
    if (S.insp || S.trans || !S.ready) return false;
    this.interrupt();
    S.insp = true; S.studioOnly = studioOnly; S.trans = true; S.kt = 0; S.exiting = false;
    S.q.copy(Q_VIEW); S.iz = 1; S.px = 0; S.py = 0; S.vel = 0; S.velP = 0;
    if (S.shown) {
      st.scene.updateMatrixWorld(true);
      st.inspRig.attach(st.dio);
      this.from.p.copy(st.dio.position); this.from.q.copy(st.dio.quaternion); this.from.s = st.dio.scale.x;
    } else {
      st.inspRig.add(st.dio);
      this.from.p.set(0, -0.3 * st.markerWidth, -2.35 * st.markerWidth); this.from.q.copy(S.q); this.from.s = 0.001;
    }
    this.ui.onInspect(true, studioOnly);
    vibrate(12); Snd.chime(1);
    return true;
  }

  exitInspect() {
    const S = this.S, st = this.stage;
    if (!S.insp || S.trans) return false;
    this.interrupt();
    S.trans = true; S.exiting = true; S.ex = 0; S.kt = 1;
    if (S.shown) {
      st.scene.updateMatrixWorld(true);
      st.mover.attach(st.dio);
    } else {
      st.mover.add(st.dio);
      st.dio.position.set(0, 0, 0.004); st.dio.scale.setScalar(1); st.dio.rotation.set(Math.PI / 2 + S.tilt, 0, 0);
    }
    this.from.p.copy(st.dio.position); this.from.q.copy(st.dio.quaternion); this.from.s = st.dio.scale.x;
    st.rig.scale.setScalar(1);
    this.ui.onInspect(false);
    vibrate(10);
    return true;
  }

  /* ───────── точки та тур ───────── */
  interrupt() {
    const S = this.S;
    if (S.tour) { S.tour = null; this.ui.onTour(false); }
    if (S.focus >= 0) { S.focus = -1; this.ui.hideCard(); }
  }

  focus(i, manual) {
    const S = this.S;
    if (!S.insp || (S.trans && manual)) return;
    if (manual && S.tour) { S.tour = null; this.ui.onTour(false); }
    S.focus = i;
    this.ui.showCard(this.POI[i], i, this.POI.length, !!S.tour);
    vibrate(8); Snd.chime(0);
  }

  step(dir) {
    const n = this.POI.length, cur = this.S.focus < 0 ? (dir > 0 ? -1 : 0) : this.S.focus;
    this.focus((cur + dir + n) % n, true);
  }

  startTour() {
    const S = this.S;
    if (!S.ready) return;
    this.cancelHike();
    this.interrupt();
    if (!S.insp) this.enterInspect();
    S.tour = { i: -1, t: TOUR_STEP_MS };    // перша точка відкриється, щойно закінчиться перехід
    this.ui.onTour(true);
  }

  stopTour() { this.interrupt(); }

  resetView() {
    const S = this.S;
    this.interrupt();
    S.iz = 1; S.px = 0; S.py = 0; S.vel = 0; S.velP = 0; S.q.copy(Q_VIEW); S.yaw = 0;
  }

  reset() {
    const S = this.S;
    if (S.insp) this.resetView();
    else {
      S.last = performance.now(); S.vel = 0; S.velP = 0;
      S.tween = { t: 0, f: { x: S.x, y: S.y, scale: S.scale, yaw: S.yaw, tilt: S.tilt }, d: 450 };
    }
    this.cancelHike();
    this.tube.geometry.setDrawRange(0, 0); this.pin.visible = false;
  }

  /* ───────── похід маршрутом ───────── */
  get hiking() { return this.hike.t >= 0; }

  startHike() {
    this.interrupt();
    this.tube.geometry.setDrawRange(0, 0);
    this.hike.t = 0;
    this.ui.onHike(true);
    vibrate(10);
  }

  cancelHike() {
    if (!this.fx) return;
    this.pulse = -1; this.summitRing.material.opacity = 0;
    if (this.hike.t < 0) return;
    this.hike.t = -1; this.fx.hikeBoost = 0;
    this.trail.forEach(s => { s.material.opacity = 0; });
    this.ui.onHike(false);
  }

  /* ───────── жести ───────── */
  gestureHandlers() {
    const S = this.S;
    const spinVel = v => clamp(v, -0.004, 0.004);
    return {
      enabled: () => S.ready && (S.shown || (S.insp && !S.trans)) && !S.exiting,
      onStart: () => {
        S.vel = 0; S.velP = 0; S.dragging = true; S.last = performance.now();
        if (S.insp && (S.focus >= 0 || S.tour)) this.interrupt();
        this.ui.onGesture();
      },
      onEnd: () => { S.dragging = false; S.last = performance.now(); },
      onDrag1: d => {
        S.last = performance.now();
        if (S.insp) {   // горизонталь – обертання навколо осі моделі, вертикаль – нахил (повний оберт)
          const dy = d.dy * 0.0085;
          S.yaw += d.dx * 0.0105;
          S.q.premultiply(this.v.q.setFromAxisAngle(AX, dy)).normalize();
          S.vel = spinVel(d.dx * 0.0105 / d.dt); S.velP = spinVel(dy / d.dt);
        } else if (S.mode === 'move') {
          this.pan(d.px, d.py, d.x, d.y);
        } else {
          S.yaw += d.dx * 0.011;
          S.tilt = clamp(S.tilt + d.dy * 0.009, ...LIMITS.tilt);
          S.vel = spinVel(d.dx * 0.011 / d.dt);
        }
      },
      onPinch: g => {
        S.last = performance.now();
        if (S.insp) {
          S.iz = clamp(S.iz * g.ratio, ...LIMITS.zoom);
          S.q.premultiply(this.v.q.setFromAxisAngle(AZ, g.da)).normalize();
          const u = this.unitsPerPixel(), W = this.stage.markerWidth;
          S.px = clamp(S.px + g.dmx * u, -1.4 * W, 1.4 * W);
          S.py = clamp(S.py - g.dmy * u, -2 * W, 2 * W);
          return;
        }
        S.scale = clamp(S.scale * g.ratio, ...LIMITS.scale);
        S.yaw -= g.da;
        this.pan(g.pmx, g.pmy, g.mx, g.my);
      },
      onWheel: r => {
        if (S.insp) S.iz = clamp(S.iz * r, ...LIMITS.zoom);
        else S.scale = clamp(S.scale * r, ...LIMITS.scale);
        S.last = performance.now();
      },
      onDoubleTap: () => {
        this.reset();
        this.ui.toast(S.insp ? 'Вигляд скинуто' : 'Положення скинуто');
        vibrate(10);
      },
    };
  }

  // точка екрана → точка на площині обкладинки
  planePoint(x, y, out) {
    const { ray, n, m, o, d } = this.v, st = this.stage;
    n.set((x / st.width) * 2 - 1, -(y / st.height) * 2 + 1);
    ray.setFromCamera(n, st.camera);
    st.anchor.updateWorldMatrix(true, false);
    m.copy(st.anchor.matrixWorld).invert();
    o.copy(ray.ray.origin).applyMatrix4(m);
    d.copy(ray.ray.direction).transformDirection(m);
    if (Math.abs(d.z) < 1e-4) return null;
    const t = (0.004 - o.z) / d.z;
    if (t < 0) return null;
    return out.set(o.x + d.x * t, o.y + d.y * t, 0);
  }

  pan(x0, y0, x1, y1) {
    const S = this.S, a = this.planePoint(x0, y0, this.v.a), b = a && this.planePoint(x1, y1, this.v.b);
    if (!a || !b) return;
    S.x = clamp(S.x + b.x - a.x, -LIMITS.x, LIMITS.x);
    S.y = clamp(S.y + b.y - a.y, -LIMITS.y, LIMITS.y);
  }

  unitsPerPixel() {
    const st = this.stage;
    return (2 * 2.35 * st.markerWidth / st.camera.projectionMatrix.elements[5]) / st.height;
  }

  /* ───────── кадр ───────── */
  update(time, dt, atmIndex) {
    const S = this.S, st = this.stage, fx = this.fx;
    const E = st.updateLights(atmIndex, dt, S.k);
    if (!S.ready || !this.active) return;
    st.smoothPose(dt);
    fx.update(dt, time, E);

    // перехід AR <-> огляд
    if (S.trans) {
      if (S.insp && !S.exiting) {
        S.kt = Math.min(1, S.kt + dt / 850);
        if (S.kt >= 1) S.trans = false;
      } else if (S.exiting) {
        S.ex = Math.min(1, S.ex + dt / 650);
        S.kt = 1 - S.ex;
        if (S.ex >= 1) {
          S.trans = false; S.exiting = false; S.insp = false; S.k = 0;
          this.ui.onReturned(S.shown);
        }
      }
    }
    S.k = inOut(S.kt);
    if (st.shadow) {
      st.shadow.visible = S.k < 0.5 && S.shown;
      st.shadow.material.opacity = 1 - S.k;
    }

    // поява: пружинний «виліт» + поворот
    let introYaw = 0;
    if (S.intro >= 0 && !S.insp) {
      S.intro += dt;
      const k = Math.min(S.intro / 900, 1), y = Math.min(S.intro / 1600, 1);
      st.rig.scale.setScalar(Math.max(spring(k), 0.0001));
      introYaw = -(1 - out3(y)) * Math.PI * 1.5;
      if (S.intro > 1600) { S.intro = -1; st.rig.scale.setScalar(1); }
    }
    if (this.ringT >= 0) {
      this.ringT += dt;
      const k = Math.min(this.ringT / 1100, 1);
      this.wave.scale.setScalar(0.3 + 1.3 * out3(k));
      this.wave.material.opacity = 0.9 * (1 - k);
      if (k >= 1) { this.ringT = -1; this.wave.visible = false; }
    }
    if (S.tween) {
      const T = S.tween;
      T.t += dt;
      const k = inOut(Math.min(T.t / T.d, 1));
      S.x = lerp(T.f.x, HOME.x, k); S.y = lerp(T.f.y, HOME.y, k); S.scale = lerp(T.f.scale, HOME.scale, k);
      S.yaw = T.f.yaw + wrap(HOME.yaw - T.f.yaw) * k; S.tilt = lerp(T.f.tilt, HOME.tilt, k);
      if (T.t >= T.d) S.tween = null;
    }

    // інерція та автообертання
    if (!S.dragging && (Math.abs(S.vel) > 1e-5 || Math.abs(S.velP) > 1e-5)) {
      const decay = Math.exp(-dt / 350);
      S.yaw += S.vel * dt; S.vel *= decay;
      if (S.insp) { S.q.premultiply(this.v.q.setFromAxisAngle(AX, S.velP * dt)).normalize(); S.velP *= decay; }
    } else if (S.auto && !S.dragging && performance.now() - S.last > IDLE_AUTOROTATE_MS && !S.tween && S.focus < 0 && !S.tour && !this.hiking) {
      S.yaw += dt * 0.00035;
    }

    // тур по точках
    if (S.tour && !S.trans) {
      const T = S.tour;
      T.t += dt;
      if (T.t >= TOUR_STEP_MS) {
        T.i++; T.t = 0;
        if (T.i >= this.POI.length) {
          this.interrupt();
          this.ui.toast('Тур завершено'); Snd.chime(2); vibrate(15);
        } else this.focus(T.i, false);
      }
      if (S.tour) this.ui.tourProgress(S.tour.t / TOUR_STEP_MS);
    }

    // «дихання» та хмари
    this.bob += dt;
    const bobY = 0.0035 * (0.5 + 0.5 * Math.sin(this.bob / 850));
    for (const c of this.clouds) {
      const u = c.userData;
      u.a += u.sp * dt;
      c.position.set(Math.cos(u.a) * u.r, u.y + 0.006 * Math.sin(this.bob / 1300 + u.a), Math.sin(u.a) * u.r);
      c.material.opacity = 0.2 - E.night * 0.12 + E.snow * 0.08;
    }

    this.place(dt, bobY, introYaw);

    if (this.pulse >= 0) {
      this.pulse += dt;
      const k = (this.pulse % 1100) / 1100;
      this.summitRing.scale.setScalar(1 + k * 6);
      this.summitRing.material.opacity = 0.9 * (1 - k);
      if (this.pulse > 3300) { this.pulse = -1; this.summitRing.material.opacity = 0; }
    }
    if (this.hike.t >= 0) this.updateHike(dt);
    this.updateHotspots(dt);
  }

  place(dt, bobY, introYaw) {
    const S = this.S, st = this.stage, o = st.dio, { a, b, q, e } = this.v;
    if (S.insp) {
      const W = st.markerWidth, D = 2.35 * W;
      const pr = st.camera.projectionMatrix.elements;
      const base = 0.8 * Math.min(2 * D / pr[0], 2 * D / pr[5]) / (2 * 0.364);
      // фокус на точці: плавно повертаємо потрібним боком до глядача й наближаємо
      if (S.focus >= 0) {
        const f = this.POI[S.focus].p, k = 1 - Math.exp(-dt / 230);
        S.yaw += wrap(Math.atan2(-f[0], f[2]) - S.yaw) * k;
        S.q.slerp(Q_FOCUS, k);
        S.iz = lerp(S.iz, 1.6, k);
      }
      const tp = a.set(S.px, S.py, -D), ts = base * S.iz;
      if (S.exiting) {
        const k = inOut(S.ex);
        q.setFromEuler(e.set(Math.PI / 2 + S.tilt, 0, 0));
        o.position.lerpVectors(this.from.p, b.set(0, 0, 0.004), k);
        o.quaternion.slerpQuaternions(this.from.q, q, k);
        o.scale.setScalar(lerp(this.from.s, 1, k));
        st.mover.position.set(S.x, S.y, 0); st.mover.scale.setScalar(S.scale);
      } else if (S.trans) {
        o.position.lerpVectors(this.from.p, tp, S.k);
        o.quaternion.slerpQuaternions(this.from.q, S.q, S.k);
        o.scale.setScalar(lerp(this.from.s, ts, S.k));
      } else {
        o.position.copy(tp); o.quaternion.copy(S.q); o.scale.setScalar(ts);
      }
      st.spin.rotation.y = S.yaw;
      st.model.position.y = PIVOT_Y * S.k + (S.exiting ? bobY * (1 - S.k) : 0);
      if (S.focus >= 0 && !S.trans) {   // зсув, щоб точка опинилася над карткою
        st.scene.updateMatrixWorld(true);
        const hp = b.fromArray(this.POI[S.focus].p);
        st.model.localToWorld(hp);
        st.inspRig.worldToLocal(hp);
        const k = 1 - Math.exp(-dt / 260);
        const [fx, fy] = this.ui.focusOffset();
        S.px += ((D / pr[0]) * fx - hp.x) * k; S.py += ((D / pr[5]) * fy - hp.y) * k;
      }
    } else {
      o.position.set(0, 0, 0.004);
      o.quaternion.setFromEuler(e.set(Math.PI / 2 + S.tilt, 0, 0));
      o.scale.setScalar(1);
      st.mover.position.set(S.x, S.y, 0); st.mover.scale.setScalar(S.scale);
      st.spin.rotation.y = S.yaw + introYaw;
      st.model.position.y = bobY;
    }
  }

  updateHike(dt) {
    const H = this.hike, fx = this.fx;
    H.t += dt;
    const u = Math.min(H.t / HIKE_MS, 1), k = inOut(u);
    fx.curve.getPointAt(k, this.pin.position);
    this.pin.position.y += 0.0015 * Math.sin(H.t / 120);
    this.pin.visible = true;
    this.trail.forEach((s, i) => {
      fx.curve.getPointAt(Math.max(0, k - (i + 1) * 0.012), s.position);
      s.position.y += 0.004;
      s.material.opacity = u < 1 ? 0.75 - i * 0.08 : 0;
    });
    const n = this.tube.geometry.index.count;
    this.tube.geometry.setDrawRange(0, Math.floor(k * n / 3) * 3);
    fx.hikeBoost = 0.35;
    this.ui.hikeProgress(k, ROUTE_INFO.km);
    if (u >= 1) {
      H.t = -1; fx.hikeBoost = 0; this.pulse = 0;
      this.trail.forEach(s => { s.material.opacity = 0; });
      fx.burst(); Snd.chime(2); vibrate([15, 40, 15]);
      this.ui.onHike(false, true);
    }
  }

  // DOM-мітки, що слідують за 3D-позиціями точок
  updateHotspots(dt) {
    const S = this.S, st = this.stage;
    const on = S.insp && S.k > 0.85 && !S.exiting;
    if (!on) { this.ui.hideHotspots(); return; }
    st.scene.updateMatrixWorld(true);
    const { a, b, c, ray } = this.v;
    const cam = st.camera.getWorldPosition(c);
    // перевірка «чи не за горою» – по одній точці раз на 60 мс
    this.occT += dt;
    let check = -1;
    if (this.occT > 60) { this.occT = 0; check = this.occI = (this.occI + 1) % this.POI.length; }
    this.POI.forEach((p, i) => {
      st.model.localToWorld(a.fromArray(p.p));
      if (i === check) {
        const d = a.distanceTo(cam);
        ray.set(cam, b.copy(a).sub(cam).normalize());
        ray.far = d;
        const hit = ray.intersectObjects(this.fx.solids, false)[0];
        this.occ[i] = !!(hit && hit.distance < d - 0.016 * st.model.getWorldScale(b).x);
        ray.far = Infinity;
      }
      a.project(st.camera);
      const vis = a.z < 1 && Math.abs(a.x) < 1.05 && Math.abs(a.y) < 1.05 && !this.occ[i];
      this.ui.placeHotspot(i, (a.x + 1) / 2 * st.width, (1 - a.y) / 2 * st.height, vis, S.focus === i);
    });
  }
}
