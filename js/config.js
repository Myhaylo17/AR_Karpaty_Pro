// Увесь вміст і налаштування в одному місці: тексти точок, атмосфери, рівні якості.

export const ROUTE_INFO = { title: 'Маршрут № 1', kind: 'Карпати · пішохідний', km: 12, hours: 5 };

export const MODEL_SCALE = 2.6;
export const PIVOT_Y = -0.195;            // центр моделі (0, 0.075, 0) × 2.6 – точка обертання в огляді
export const HIKE_MS = 7000;
export const TOUR_STEP_MS = 5200;
export const IDLE_AUTOROTATE_MS = 2500;

export const HOME = { x: 0, y: -0.3, scale: 1, yaw: 0, tilt: 0.5 };
export const LIMITS = { x: 0.38, y: 0.589, scale: [0.45, 2.4], tilt: [-0.45, 1.25], zoom: [0.45, 4.2] };

// Точки інтересу. p – координати в моделі (м) або посилання на route.json.
export function buildPOI(route) {
  const lift = (p, h) => [p[0], p[1] + h, p[2]];
  return [
    { n: 'Старт', p: lift(route.sign, 0.016), t: 'Вказівник «Маршрут № 1 / Вершина»: тут починається стежка.' },
    { n: 'Стежка', p: lift(route.trail[48], 0.01), t: 'Жовтий пунктир – траса маршруту від вказівника до вершини. Натисніть «Маршрут», щоб пройти її.' },
    { n: 'Намет', p: lift(route.tent, 0.016), t: 'Місце привалу поруч зі стежкою. Увечері біля намету горить ліхтар – спробуйте «Захід» і «Ніч».' },
    { n: 'Ліс', p: [0.055, 0.1, -0.055], t: '65 ялин різної висоти вкривають схили діорами, а між ними розкидано 12 каменів.' },
    { n: 'Вершина', p: lift(route.summit, 0.038), t: 'Каїрн із прапором позначає кінець маршруту й найвищу точку діорами.' },
  ];
}

// tint – легке тонування відео з камери (дешева альтернатива mix-blend-mode).
export const ATMOSPHERES = [
  { id: 'day', name: 'День', amb: [0xffffff, 0.95], hemi: [0xdfeaff, 0x2b3a2f, 0.55], dir: [0xfff3da, 2.1], ap: [-0.6, -0.9, 1.4], cp: [-1.2, 1.8, 1.0], night: 0, dusk: 0, snow: 0, tint: 'transparent' },
  { id: 'dusk', name: 'Захід', amb: [0xffd2a6, 0.55], hemi: [0xffa56a, 0x2a2038, 0.5], dir: [0xff8a3d, 2.9], ap: [1.5, -0.35, 0.6], cp: [1.9, 0.5, 0.5], night: 0, dusk: 1, snow: 0, tint: 'rgba(120,48,0,.28)' },
  { id: 'night', name: 'Ніч', amb: [0x7f94ff, 0.2], hemi: [0x3f55b0, 0x0a0f22, 0.26], dir: [0xa9bcff, 0.7], ap: [-1, 0.8, 1.0], cp: [-1.0, 1.5, 1.2], night: 1, dusk: 0, snow: 0, tint: 'rgba(6,14,58,.58)' },
  { id: 'snow', name: 'Сніг', amb: [0xe8f0ff, 0.95], hemi: [0xf2f6ff, 0x8fa0b8, 0.6], dir: [0xffffff, 1.15], ap: [-0.6, -0.9, 1.4], cp: [-1.2, 1.8, 1.0], night: 0, dusk: 0, snow: 1, tint: 'rgba(200,222,255,.16)' },
];

// Рівні якості. Монітор продуктивності сам опускає рівень на слабких телефонах.
export const QUALITY = [
  { id: 'low', dpr: 1.15, track: 420, lite: true },
  { id: 'medium', dpr: 1.5, track: 540, lite: false },
  { id: 'high', dpr: 2, track: 640, lite: false },
];
