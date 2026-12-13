/* Звук (за замовчуванням вимкнено): вітер, цвіркуни вночі, короткі «дзвіночки» на події. Генерується в браузері, файлів немає. */
export const Snd = (() => {
  let ctx, master, wind, windG, cric, cricG, on = false, noise;
  const init = () => {
    if (ctx) return; const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0); let l = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; l = (l + .02 * w) / 1.02; d[i] = l * 3.5; }       // «коричневий» шум
    noise = buf; wind = ctx.createBufferSource(); wind.buffer = noise; wind.loop = true;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 420; f.Q.value = .7; windG = ctx.createGain(); windG.gain.value = .5;
    const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = .13; lg.gain.value = .3; lfo.connect(lg); lg.connect(windG.gain); lfo.start();
    wind.connect(f); f.connect(windG); windG.connect(master); wind.start();
    cric = ctx.createOscillator(); cric.type = "sine"; cric.frequency.value = 4300; cricG = ctx.createGain(); cricG.gain.value = 0;
    const am = ctx.createOscillator(), amg = ctx.createGain(); am.type = "square"; am.frequency.value = 13; amg.gain.value = .5;
    const pulse = ctx.createGain(); pulse.gain.value = .5; am.connect(amg); amg.connect(pulse.gain); cric.connect(pulse); pulse.connect(cricG); cricG.connect(master); cric.start(); am.start();
  };
  const tone = (f, t0, dur, vol) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = "sine"; o.frequency.value = f; g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + .02); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur); o.connect(g); g.connect(master); o.start(t0); o.stop(t0 + dur + .05); };
  return {
    get on() { return on; },
    suspend() { if (ctx && ctx.state === 'running') ctx.suspend(); },
    resume() { if (ctx && on && ctx.state !== 'running') ctx.resume(); },
    toggle() { init(); if (!ctx) return false; on = !on; if (ctx.state !== "running") ctx.resume(); master.gain.cancelScheduledValues(ctx.currentTime); master.gain.linearRampToValueAtTime(on ? .5 : 0, ctx.currentTime + .4); if (on) this.chime(0); return on; },
    chime(kind = 1) { if (!on || !ctx) return; const t = ctx.currentTime + .02; const s = kind === 2 ? [523.25, 659.25, 783.99, 1046.5] : kind === 1 ? [659.25, 987.77] : [880]; s.forEach((f, i) => tone(f, t + i * .11, .9, .09)); },
    mood(night, snow) { if (!ctx) return; const t = ctx.currentTime + .05; cricG.gain.linearRampToValueAtTime(night > .5 ? .035 : 0, t + 1.2); windG.gain.linearRampToValueAtTime(snow > .5 ? .9 : .5, t + 1.2); }
  };
})();
