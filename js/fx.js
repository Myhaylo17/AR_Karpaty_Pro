/* Візуальні ефекти сцени (усе процедурне, без додаткових файлів): світлячки/пилок, сніг, зорі й місяць, птахи,
 маяк на вершині, потік світла вздовж стежки, ліхтар біля намету, сканування-поява, спалах частинок,
 сніг на рельєфі (шейдерна вставка). Координати – в системі координат моделі (метри). */
import * as T from '../vendor/three/three.module.min.js';

const R = (a, b) => a + Math.random() * (b - a), AMBER = 0xE9B44C;
const srgb = t => { t.colorSpace = T.SRGBColorSpace; return t; };
const radial = (stops, n = 64) => { const c = document.createElement("canvas"); c.width = c.height = n; const g = c.getContext("2d"), r = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  stops.forEach(([o, col]) => r.addColorStop(o, col)); g.fillStyle = r; g.fillRect(0, 0, n, n); return srgb(new T.CanvasTexture(c)); };
const glowTex = radial([[0, "rgba(255,255,255,1)"], [.25, "rgba(255,255,255,.55)"], [1, "rgba(255,255,255,0)"]]);
const dotTex = radial([[0, "rgba(255,255,255,1)"], [.5, "rgba(255,255,255,.9)"], [1, "rgba(255,255,255,0)"]]);

function points(n, size, tex, color) {
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute("color", new T.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  const m = new T.PointsMaterial({ size, map: tex, color, transparent: true, depthWrite: false, blending: T.AdditiveBlending, sizeAttenuation: true, vertexColors: true, opacity: 1 });
  const p = new T.Points(g, m); p.frustumCulled = false; p.userData.size = size; return p;
}

// сніг на рельєфі й ялинах: підмішуємо білий у кольорі там, де нормаль дивиться вгору
function snowify(mat, uni) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uSnow = uni;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vSP;varying vec3 vSN;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvSP=position;vSN=normal;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vSP;varying vec3 vSN;uniform float uSnow;")
      .replace("#include <color_fragment>", "#include <color_fragment>\nfloat sm=smoothstep(.55,.85,vSN.y)*smoothstep(.04,.095,vSP.y+(vSN.y-.6)*.03)*uSnow;diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.9,.97),sm*.9);");
  };
  mat.needsUpdate = true;
}

function create(root, route, opt = {}) {
  const fx = { lite: !!opt.lite, scanning: false, parts: {} }, ws = new T.Vector3(), tmp = new T.Vector3(), edge = new T.Vector3();
  const ext = new T.Group(); ext.name = "extras"; root.add(ext); fx.ext = ext;
  const snowU = { value: 0 }; fx.snowU = snowU;

  // ---- матеріали моделі: сніг + площина «сканування»
  fx.plane = new T.Plane(new T.Vector3(0, -1, 0), 1e3); fx.mats = [];
  root.traverse(o => { if (o.isMesh && o.material && !o.userData.fx) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => { if (fx.mats.indexOf(m) < 0) { fx.mats.push(m); snowify(m, snowU); } }); } });
  fx.solids = []; root.traverse(o => { if (o.isMesh && !o.userData.fx) fx.solids.push(o); });

  const setClip = on => fx.mats.forEach(m => { m.clippingPlanes = on ? [fx.plane] : null; });
  fx.setClip = setClip;

  // ---- світлячки / пилок
  const NF = 80, ff = points(NF, .0075, glowTex, 0xffffff); const FP = [];
  for (let i = 0; i < NF; i++) FP.push({ x: R(-.095, .095), y: R(.03, .15), z: R(-.095, .095), rx: R(.01, .03), ry: R(.006, .02), rz: R(.01, .03), s1: R(.2, .6), s2: R(.3, .8), s3: R(.2, .5), ph: R(0, 6.28), tw: R(.8, 2.2) });
  ext.add(ff); fx.parts.fire = ff;

  // ---- сніг, що падає
  const NS = 320, sn = points(NS, .0042, dotTex, 0xffffff); const SP = [];
  for (let i = 0; i < NS; i++) SP.push({ x: R(-.11, .11), y: R(0, .23), z: R(-.11, .11), v: R(.018, .045), ph: R(0, 6.28) });
  sn.visible = false; ext.add(sn); fx.parts.snow = sn;

  // ---- зорі та місяць
  const NST = 240, st = points(NST, .0034, dotTex, 0xdfe8ff), sa = st.geometry.attributes.position, sc = st.geometry.attributes.color;
  for (let i = 0; i < NST; i++) { const th = R(0, 6.283), ph = Math.acos(R(.12, 1)), r = R(.30, .38); sa.setXYZ(i, Math.sin(ph) * Math.cos(th) * r, .075 + Math.cos(ph) * r, Math.sin(ph) * Math.sin(th) * r); const b = R(.25, 1); sc.setXYZ(i, b, b, b); }
  st.visible = false; ext.add(st); fx.parts.stars = st; fx.starBase = Array.from(sc.array);
  const moonC = document.createElement("canvas"); moonC.width = moonC.height = 128; { const g = moonC.getContext("2d"); const gl = g.createRadialGradient(64, 64, 18, 64, 64, 64); gl.addColorStop(0, "rgba(220,232,255,.55)"); gl.addColorStop(1, "rgba(220,232,255,0)"); g.fillStyle = gl; g.fillRect(0, 0, 128, 128);
    g.fillStyle = "#f3f6ff"; g.beginPath(); g.arc(64, 64, 17, 0, 6.283); g.fill(); g.fillStyle = "rgba(160,176,214,.45)"; [[58, 58, 4], [70, 68, 3], [62, 72, 2.5]].forEach(([x, y, r]) => { g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill(); }); }
  const moon = new T.Sprite(new T.SpriteMaterial({ map: srgb(new T.CanvasTexture(moonC)), transparent: true, depthWrite: false, opacity: 0 })); moon.scale.set(.085, .085, 1); moon.position.set(-.2, .3, -.17); ext.add(moon); fx.parts.moon = moon;

  // ---- птахи
  const birds = [], bm = new T.MeshBasicMaterial({ color: 0x14201a, side: T.DoubleSide, transparent: true, opacity: .8 });
  const wg = new T.BufferGeometry(); wg.setAttribute("position", new T.BufferAttribute(new Float32Array([0, 0, .003, .0085, 0, -.0016, 0, 0, -.003]), 3)); wg.computeVertexNormals();
  for (let i = 0; i < 3; i++) { const g = new T.Group(), r = new T.Mesh(wg, bm), l = new T.Mesh(wg, bm); l.scale.x = -1; g.add(r, l); g.userData = { r, l, a: R(0, 6.28), rad: .125 + i * .03, y: .21 + i * .02, sp: (.00028 + i * .00005) * (i % 2 ? -1 : 1), fl: R(11, 15), ph: R(0, 6) }; ext.add(g); birds.push(g); }
  fx.parts.birds = birds; fx.birdMat = bm;

  // ---- маяк на вершині
  const bc = document.createElement("canvas"); bc.width = 8; bc.height = 128; { const g = bc.getContext("2d"), gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, "rgba(233,180,76,0)"); gr.addColorStop(.55, "rgba(233,180,76,.55)"); gr.addColorStop(1, "rgba(255,226,150,1)"); g.fillStyle = gr; g.fillRect(0, 0, 8, 128); }
  const sx = route.summit[0], sy = route.summit[1], sz = route.summit[2];
  const beam = new T.Mesh(new T.CylinderGeometry(.0022, .0042, .13, 20, 1, true), new T.MeshBasicMaterial({ map: srgb(new T.CanvasTexture(bc)), transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide }));
  beam.position.set(sx, sy + .065, sz); ext.add(beam); fx.parts.beam = beam;
  const halo = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color: AMBER, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending })); halo.scale.set(.07, .07, 1); halo.position.set(sx, sy + .036, sz); ext.add(halo); fx.parts.halo = halo;

  // ---- ліхтар біля намету
  const tp = route.tent, lamp = new T.PointLight(0xffb066, 0, .3, 0); lamp.position.set(tp[0], tp[1] + .016, tp[2]); ext.add(lamp);
  const lg = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color: 0xffb066, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending })); lg.scale.set(.05, .05, 1); lg.position.copy(lamp.position); ext.add(lg); fx.parts.lamp = lamp; fx.parts.lampGlow = lg;

  // ---- потік світла вздовж стежки
  const fc = document.createElement("canvas"); fc.width = 256; fc.height = 4; { const g = fc.getContext("2d"), gr = g.createLinearGradient(0, 0, 256, 0); gr.addColorStop(0, "rgba(255,200,90,0)"); gr.addColorStop(.7, "rgba(255,206,100,.55)"); gr.addColorStop(.92, "rgba(255,244,200,1)"); gr.addColorStop(1, "rgba(255,200,90,0)"); g.fillStyle = gr; g.fillRect(0, 0, 256, 4); }
  const ftex = srgb(new T.CanvasTexture(fc)); ftex.wrapS = T.RepeatWrapping; ftex.repeat.set(5, 1);
  const pts = route.trail.map(p => new T.Vector3(...p)), curve = new T.CatmullRomCurve3(pts, false, "centripetal"); fx.curve = curve;
  const flow = new T.Mesh(new T.TubeGeometry(curve, 240, .0029, 6, false), new T.MeshBasicMaterial({ map: ftex, transparent: true, opacity: .55, depthWrite: false, blending: T.AdditiveBlending }));
  flow.frustumCulled = false; ext.add(flow); fx.parts.flow = flow; fx.flowTex = ftex;

  // ---- спалах частинок (під час появи)
  const NB = 110, bu = points(NB, .006, glowTex, AMBER), BP = []; bu.visible = false; ext.add(bu); fx.parts.burst = bu; let burstT = -1;
  for (let i = 0; i < NB; i++) BP.push({ a: R(0, 6.28), r: R(0, .1), v: R(.05, .16), s: R(.2, 1), dx: 0, dz: 0 });
  fx.burst = () => { burstT = 0; bu.visible = true; BP.forEach(p => { const a = R(0, 6.28), r = Math.sqrt(Math.random()) * .1; p.x = Math.cos(a) * r; p.z = Math.sin(a) * r; p.y = R(0, .01); p.vy = R(.06, .17); p.dx = Math.cos(a) * R(0, .02); p.dz = Math.sin(a) * R(0, .02); }); };

  // ---- сканування: «лазерна» рамка піднімається знизу вгору, відкриваючи модель
  const sg = new T.Group(); sg.userData.fx = 1; const half = .104, rr = half * Math.SQRT2;
  const mk = (a, b, o) => { const m = new T.Mesh(new T.RingGeometry(rr * a, rr * b, 4, 1), new T.MeshBasicMaterial({ color: o.c, transparent: true, opacity: o.o, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending })); m.rotation.z = Math.PI / 4; m.userData.fx = 1; return m; };
  sg.add(mk(.975, 1, { c: 0xfff0c2, o: 1 }), mk(.9, 1.07, { c: AMBER, o: .35 })); sg.rotation.x = -Math.PI / 2; sg.visible = false; root.add(sg);
  let scanT = -1; const SD = 1500, HMAX = .19;
  fx.scan = () => { scanT = 0; fx.scanning = true; sg.visible = true; ext.visible = false; fx.plane.constant = 1e3; setClip(true); };
  fx.skipScan = () => { scanT = -1; fx.scanning = false; sg.visible = false; ext.visible = true; setClip(false); };

  // ---- оновлення кадру
  const ease = x => 1 - Math.pow(1 - x, 3);
  fx.update = (dt, time, E) => {                         // E: {night, dusk, snow}
    root.getWorldScale(ws); const W = ws.x || 1, t = time / 1000, vis = !fx.lite;
    [ff, sn, st, bu].forEach(p => p.material.size = p.userData.size * W);
    // сканування
    if (scanT >= 0) {
      scanT += dt; const k = Math.min(scanT / SD, 1), h = ease(k) * HMAX - .004;
      root.updateWorldMatrix(true, false); tmp.set(0, -1, 0).transformDirection(root.matrixWorld);
      fx.plane.setFromNormalAndCoplanarPoint(tmp, root.localToWorld(edge.set(0, h, 0)));
      sg.position.y = h; sg.children[0].material.opacity = k < .9 ? 1 : (1 - k) * 10; sg.children[1].material.opacity = .35 * (k < .9 ? 1 : (1 - k) * 10);
      if (k >= 1) { scanT = -1; fx.scanning = false; sg.visible = false; ext.visible = true; setClip(false); }
    }
    // світлячки: удень – ледь помітний пилок, ввечері й уночі – теплі вогники
    const glowK = Math.max(E.night, E.dusk * .8), fa = ff.geometry.attributes.position, fcol = ff.geometry.attributes.color;
    ff.visible = vis && E.snow < .5; ff.material.opacity = .22 + .78 * glowK; ff.material.color.setHex(glowK > .35 ? 0xffd27a : 0xfffbe8);
    if (ff.visible) for (let i = 0; i < NF; i++) { const p = FP[i]; fa.setXYZ(i, p.x + Math.sin(t * p.s1 + p.ph) * p.rx, p.y + Math.sin(t * p.s2 + p.ph * 1.7) * p.ry, p.z + Math.cos(t * p.s3 + p.ph) * p.rz); const b = .35 + .65 * Math.max(0, Math.sin(t * p.tw + p.ph)); fcol.setXYZ(i, b, b, b); }
    fa.needsUpdate = fcol.needsUpdate = true;
    // сніг
    sn.visible = vis && E.snow > .04; sn.material.opacity = Math.min(1, E.snow * 1.2);
    if (sn.visible) { const a = sn.geometry.attributes.position; for (let i = 0; i < NS; i++) { const p = SP[i]; p.y -= p.v * dt / 1000; if (p.y < 0) { p.y = .23; p.x = R(-.11, .11); p.z = R(-.11, .11); } a.setXYZ(i, p.x + Math.sin(t * .7 + p.ph) * .008, p.y, p.z + Math.cos(t * .6 + p.ph) * .008); } a.needsUpdate = true; }
    snowU.value = E.snow;
    // зорі, місяць
    st.visible = vis && E.night > .04; st.material.opacity = E.night; moon.material.opacity = E.night * .95; moon.visible = E.night > .02;
    if (st.visible) { const c = st.geometry.attributes.color, B = fx.starBase; for (let i = 0; i < NST; i++) { const k = .65 + .35 * Math.sin(t * (1 + (i % 7) * .35) + i); c.setXYZ(i, B[i * 3] * k, B[i * 3 + 1] * k, B[i * 3 + 2] * k); } c.needsUpdate = true; }
    // птахи: удень темні, уночі їх не видно
    const bv = vis && E.night < .6 && E.snow < .6; bm.color.setHex(E.dusk > .5 ? 0x2a1c14 : 0x14201a);
    birds.forEach(b => { b.visible = bv; if (!bv) return; const u = b.userData; u.a += u.sp * dt; const a = u.a, d = u.sp > 0 ? 1 : -1;
      b.position.set(Math.cos(a) * u.rad, u.y + Math.sin(t * .8 + u.ph) * .006, Math.sin(a) * u.rad); b.rotation.set(0, Math.atan2(-Math.sin(a) * d, Math.cos(a) * d), -d * .22);
      const f = Math.sin(t * u.fl + u.ph) * .75 + .2; u.r.rotation.z = f; u.l.rotation.z = -f; });
    // маяк, ліхтар, потік світла на стежці
    const beamK = Math.max(E.night, E.dusk * .75, .16 + .0); beam.material.opacity = beamK * (.75 + .25 * Math.sin(t * 2.2)) * (E.snow > .5 ? .6 : 1); halo.material.opacity = beamK * (.55 + .25 * Math.sin(t * 2.2 + 1)); halo.scale.setScalar(.06 + .012 * Math.sin(t * 2.2));
    const lk = Math.max(E.night, E.dusk * .6), fl = .85 + .15 * Math.sin(t * 9) * Math.sin(t * 5.3); lamp.distance = .12 * W; lamp.intensity = lk * 1.6 * fl; lg.material.opacity = lk * .9 * fl;
    ftex.offset.x -= dt * .00032; flow.material.opacity = .42 + .5 * glowK + (fx.hikeBoost || 0);
    // спалах
    if (burstT >= 0) { burstT += dt; const k = burstT / 1500, a = bu.geometry.attributes.position, col = bu.geometry.attributes.color, s = burstT / 1000;
      for (let i = 0; i < NB; i++) { const p = BP[i]; a.setXYZ(i, p.x + p.dx * s, p.y + p.vy * s - .03 * s * s, p.z + p.dz * s); const b = Math.max(0, 1 - k) * (.5 + .5 * Math.sin(s * 14 + i)); col.setXYZ(i, b, b, b); }
      a.needsUpdate = col.needsUpdate = true; if (k >= 1) { burstT = -1; bu.visible = false; } }
  };
  fx.setLite = on => { fx.lite = on; };
  return fx;
}
export const FX = { create, glowTex, dotTex, AMBER };
