export const vibrate = p => {
  try {
    if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(p);
  } catch (_) { /* не підтримується */ }
};

// дати браузеру намалювати інтерфейс перед важкою синхронною роботою
export const painted = () => new Promise(res => {
  const t = setTimeout(res, 120);
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); res(); }, 0));
});
