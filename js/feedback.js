// Signaux d'erreur : vibration (telephone) et bip sonore.

let ctx = null;

/** A appeler lors d'un geste de l'utilisateur (les navigateurs l'exigent pour le son). */
export function unlockAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!ctx && Ctx) ctx = new Ctx();
  if (ctx && ctx.state === "suspended") ctx.resume();
}

function beep(freq, start, duration, volume = 0.18) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "square";
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, ctx.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(ctx.currentTime + start);
  osc.stop(ctx.currentTime + start + duration);
}

/** Buzz d'erreur. */
export function buzz({ sound = true, vibrate = true } = {}) {
  if (vibrate && navigator.vibrate) navigator.vibrate([140, 60, 140]);
  if (sound && ctx) {
    beep(196, 0, 0.16);
    beep(147, 0.18, 0.22);
  }
}

/** Petit signal de reussite (page terminee sans faute). */
export function success({ sound = true } = {}) {
  if (sound && ctx) {
    beep(523, 0, 0.12, 0.08);
    beep(784, 0.13, 0.2, 0.08);
  }
}
