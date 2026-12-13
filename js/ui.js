// Увесь DOM-інтерфейс. Тут немає логіки сцени – лише відображення.
import { vibrate } from './util.js';
import { Snd } from './audio.js';
import { ATMOSPHERES } from './config.js';

export const $ = id => document.getElementById(id);

const COACH = {
  ar: '1 палець – рух · 2 пальці – масштаб і поворот',
  rot: 'Вліво-вправо – обертання · вгору-вниз – нахил',
  insp: 'Крутіть пальцем у всі боки · 2 пальці – масштаб · торкніться точки',
};
const body = document.body;
const ATM_ICON = ['#i-sun', '#i-sunset', '#i-moon', '#i-snow'];

export class UI {
  constructor() {
    this.timers = {};
    this.hotspots = [];
    this.mode = 'move';
    this.studioOnly = false;
  }

  /* ───────── загальне ───────── */
  show(id, on) { $(id).classList.toggle('off', !on); }

  timed(id, ms) {
    this.show(id, true);
    clearTimeout(this.timers[id]);
    this.timers[id] = setTimeout(() => this.show(id, false), ms);
  }

  hideNow(id) { clearTimeout(this.timers[id]); this.show(id, false); }

  toast(text, ms = 2200) { $('toast').textContent = text; this.timed('toast', ms); }

  coach(kind, ms = 6000) {
    if (!kind) return this.hideNow('coach');
    $('coach').textContent = COACH[kind];
    this.timed('coach', ms);
  }

  status(cls, text) { $('status').className = cls; $('statusTxt').textContent = text; }

  scanning(on) {
    body.classList.toggle('scanning', on);
    clearTimeout(this.timers.tips);
    $('scan').classList.remove('tips');
    $('scanTip').textContent = 'Тримайте телефон за 30–50 см, без відблисків на зображенні';
    if (on) this.timers.tips = setTimeout(() => $('scan').classList.add('tips'), 6000);
  }

  pressed(id, on) {
    const el = $(id);
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', String(on));
  }

  /* ───────── події сцени ───────── */
  onFound(count, hiking) {
    this.scanning(false);
    this.status('found', 'Мітку розпізнано');
    if (hiking) { this.show('hike', true); return; }
    this.timed('info', 5000);
    if (count === 1) { this.timers.first = setTimeout(() => this.coach('ar'), 5200); }
  }

  onLost() {
    clearTimeout(this.timers.first);
    this.status('lost', 'Мітку втрачено · наведіть на обкладинку');
    this.hideNow('info'); this.coach(null); this.show('hike', false);
    this.scanning(true);
  }

  onGesture() { this.coach(null); this.hideNow('info'); this.atmSheet(false); }

  onInspect(on, studioOnly = false) {
    this.studioOnly = on && studioOnly;
    document.body.classList.toggle('studio', on);
    this.pressed('btnInspect', on && !studioOnly);
    $('inspTxt').textContent = !on ? 'Огляд 360°' : studioOnly ? 'Камера' : 'Вийти';
    $('inspIcon').setAttribute('href', on && studioOnly ? '#i-camera' : '#i-cube');
    $('btnMode').hidden = on;
    this.hideNow('info');
    if (on) {
      this.scanning(false);
      this.status('found', 'Огляд 360°');
      this.coach('insp', 6000);
    } else this.coach(null);
  }

  onReturned(shown) {
    if (shown) { this.scanning(false); this.status('found', 'Мітку розпізнано'); }
    else { this.scanning(true); this.status('', 'Наведіть камеру на обкладинку'); }
  }

  onHike(on, finished = false) {
    this.pressed('btnHike', on);
    $('hikeTxt').textContent = on ? 'Стоп' : 'Маршрут';
    this.hideNow('info'); this.coach(null);
    clearTimeout(this.timers.hike);
    if (on) { this.hikeProgress(0, 12); this.show('hike', true); }
    else if (finished) {
      this.toast('Вершину досягнуто!', 2600);
      this.timers.hike = setTimeout(() => this.show('hike', false), 1600);
    } else this.show('hike', false);
  }

  hikeProgress(k, km) {
    $('hikeKm').textContent = `${(k * km).toFixed(1).replace('.', ',')} з ${km} км`;
    $('hikeFill').style.transform = `scaleX(${k})`;
  }

  onTour(on) {
    this.pressed('btnTour', on);
    $('tourTxt').textContent = on ? 'Стоп' : 'Тур';
    if (!on) this.tourProgress(0);
    else this.coach(null);
  }

  tourProgress(k) { $('cardProgress').style.transform = `scaleX(${k})`; }

  /* ───────── точки та картка ───────── */
  buildPOI(list, onPick) {
    const box = $('hotspots'), dots = $('cardDots');
    box.textContent = ''; dots.textContent = '';
    this.hotspots = list.map((p, i) => {
      const b = document.createElement('button');
      const label = document.createElement('b');
      b.className = 'hs';
      b.setAttribute('aria-label', p.n);
      label.textContent = p.n;
      b.append(String(i + 1), label);
      b.addEventListener('click', () => onPick(i));
      box.appendChild(b);
      dots.appendChild(document.createElement('i'));
      return b;
    });
  }

  placeHotspot(i, x, y, visible, selected) {
    const el = this.hotspots[i];
    el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
    el.classList.toggle('show', visible);
    el.classList.toggle('sel', selected);
    this.hotspotsOn = true;
  }

  hideHotspots() {
    if (!this.hotspotsOn) return;
    this.hotspotsOn = false;
    this.hotspots.forEach(el => el.classList.remove('show'));
  }

  showCard(p, i, total, touring) {
    $('cardNum').textContent = i + 1;
    $('cardTitle').textContent = p.n;
    $('cardText').textContent = p.t;
    [...$('cardDots').children].forEach((d, j) => d.classList.toggle('on', j === i));
    if (!touring) this.tourProgress(0);
    document.body.classList.add('card-open');
    this.coach(null); this.atmSheet(false);
    this.show('card', true);
  }

  hideCard() {
    document.body.classList.remove('card-open');
    this.show('card', false);
  }

  // куди (у частках півекрана від центру) поставити точку у фокусі, щоб її не закривала картка
  focusOffset() {
    if (matchMedia('(orientation: landscape) and (max-height: 560px)').matches) return [-0.45, 0.05];
    return [0, Math.min(0.34, $('card').offsetHeight / innerHeight)];
  }

  /* ───────── атмосфера, звук, режим ───────── */
  atmSheet(open) {
    this.show('atm', open);
    $('btnAtm').setAttribute('aria-expanded', String(open));
    if (open) this.coach(null);
  }

  get atmOpen() { return !$('atm').classList.contains('off'); }

  setAtmosphere(i) {
    const a = ATMOSPHERES[i];
    $('atmTxt').textContent = a.name;
    $('atmIcon').setAttribute('href', ATM_ICON[i]);
    $('tint').style.backgroundColor = a.tint;
    document.querySelectorAll('[data-atm]').forEach(b => b.setAttribute('aria-checked', String(+b.dataset.atm === i)));
    Snd.mood(a.night, a.snow);
  }

  sound(on) {
    this.pressed('btnSound', on);
    $('soundIcon').setAttribute('href', on ? '#i-sound' : '#i-mute');
    this.toast(on ? 'Звук увімкнено' : 'Звук вимкнено', 1300);
  }

  setMode(mode) {
    this.mode = mode;
    const rot = mode === 'rotate';
    $('modeTxt').textContent = rot ? 'Поворот' : 'Рух';
    $('modeIcon').setAttribute('href', rot ? '#i-rotate' : '#i-move');
    $('btnMode').classList.toggle('on', rot);
    this.coach(rot ? 'rot' : 'ar', 4000);
    vibrate(8);
  }

  flash() {
    const f = $('flash');
    f.classList.remove('go');
    void f.offsetWidth;
    f.classList.add('go');
  }

  /* ───────── стартовий екран ───────── */
  loading(k) {
    const pct = Math.round(k * 100);
    $('load').firstElementChild.style.transform = `scaleX(${k})`;
    $('load').setAttribute('aria-valuenow', pct);
    $('loadTxt').textContent = k >= 1 ? 'Усе готово' : `Готуємо гори… ${pct}%`;
    if (k >= 1) $('load').classList.add('done');
    this.percent = pct;
    if (this.preparingText) this.preparing(this.preparingText);
  }

  // камера вже видна, а AR ще готується: пояснюємо, що відбувається
  preparing(text) {
    this.preparingText = text;
    clearTimeout(this.timers.slow);
    body.classList.toggle('preparing', !!text);
    if (!text) { $('scanTxt').textContent = 'Наведіть камеру на обкладинку'; return; }
    $('scanTxt').textContent = this.percent < 100 ? `${text} ${this.percent || 0}%` : text;
    this.timers.slow = setTimeout(() => {
      $('scanTip').textContent = 'Перший запуск на деяких телефонах триває до пів хвилини. Не закривайте сторінку.';
      $('scan').classList.add('tips');
    }, 7000);
  }

  startError(text) {
    $('startError').textContent = text || '';
    $('startError').hidden = !text;
  }
}
