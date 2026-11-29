// Capture du micro et decoupage de la recitation en segments separes par
// des pauses (detection d'activite vocale par energie).

const TARGET_RATE = 16000;
const FRAME_MS = 30;

const WORKLET_CODE = `
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("tap", Tap);
`;

/** Reechantillonnage simple (moyenne par fenetre / interpolation lineaire). */
function resample(input, fromRate, toRate) {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const startF = i * ratio;
    const endF = startF + ratio;
    const a = Math.floor(startF);
    const b = Math.min(input.length, Math.ceil(endF));
    let sum = 0;
    for (let k = a; k < b; k++) sum += input[k];
    out[i] = b > a ? sum / (b - a) : input[a] || 0;
  }
  return out;
}

export class Recorder {
  /**
   * onSegment(Float32Array a 16 kHz, {durationMs}) : appele a chaque pause.
   * onLevel(niveau 0..1, enParole) : pour l'indicateur visuel.
   */
  constructor({ onSegment, onLevel, silenceMs = 650, maxSegmentMs = 12000, minSpeechMs = 250 }) {
    this.onSegment = onSegment;
    this.onLevel = onLevel || (() => {});
    this.silenceMs = silenceMs;
    this.maxSegmentMs = maxSegmentMs;
    this.minSpeechMs = minSpeechMs;
    this.frameLen = (TARGET_RATE * FRAME_MS) / 1000;
    this.reset();
  }

  reset() {
    this.pending = new Float32Array(0);
    this.preRoll = [];
    this.current = [];
    this.currentRms = [];
    this.inSpeech = false;
    this.speechFrames = 0;
    this.silentFrames = 0;
    this.noise = 0.004;
    this.calibrated = 0;
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const Ctx = window.AudioContext || window.webkitAudioContext;
    try {
      this.ctx = new Ctx({ sampleRate: TARGET_RATE });
    } catch {
      this.ctx = new Ctx();
    }
    const source = this.ctx.createMediaStreamSource(this.stream);
    const url = URL.createObjectURL(new Blob([WORKLET_CODE], { type: "application/javascript" }));
    await this.ctx.audioWorklet.addModule(url);
    this.node = new AudioWorkletNode(this.ctx, "tap");
    this.node.port.onmessage = (e) => this.push(resample(e.data, this.ctx.sampleRate, TARGET_RATE));
    source.connect(this.node);
    // Le noeud doit etre relie a la sortie pour etre execute partout, mais en silence.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.node.connect(mute).connect(this.ctx.destination);
    this.reset();
  }

  /** Arrete le micro et renvoie le dernier segment en cours. */
  async stop() {
    if (this.current.length && this.speechFrames * FRAME_MS >= this.minSpeechMs) this.flush(this.current);
    this.reset();
    if (this.node) this.node.port.onmessage = null;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    if (this.ctx) await this.ctx.close();
    this.stream = this.ctx = this.node = null;
  }

  push(samples) {
    const merged = new Float32Array(this.pending.length + samples.length);
    merged.set(this.pending);
    merged.set(samples, this.pending.length);
    let offset = 0;
    while (offset + this.frameLen <= merged.length) {
      this.frame(merged.subarray(offset, offset + this.frameLen));
      offset += this.frameLen;
    }
    this.pending = merged.slice(offset);
  }

  frame(f) {
    let sum = 0;
    for (let i = 0; i < f.length; i++) sum += f[i] * f[i];
    const rms = Math.sqrt(sum / f.length);
    // Premiere demi-seconde : estimation du bruit de fond.
    if (this.calibrated < 16) {
      this.noise = this.calibrated === 0 ? rms : 0.8 * this.noise + 0.2 * rms;
      this.calibrated++;
    } else if (!this.inSpeech) {
      this.noise = 0.97 * this.noise + 0.03 * Math.min(rms, this.noise * 2);
    }
    const threshold = Math.max(this.noise * 2.8, 0.006);
    const speaking = rms > threshold;
    this.onLevel(Math.min(1, rms / 0.15), this.inSpeech);

    const copy = f.slice(0);
    if (!this.inSpeech) {
      this.preRoll.push(copy);
      if (this.preRoll.length > 8) this.preRoll.shift();
      if (speaking) {
        this.inSpeech = true;
        this.current = this.preRoll.splice(0);
        this.currentRms = this.current.map(() => 0);
        this.speechFrames = 1;
        this.silentFrames = 0;
      }
      return;
    }
    this.current.push(copy);
    this.currentRms.push(rms);
    if (speaking) {
      this.speechFrames++;
      this.silentFrames = 0;
    } else {
      this.silentFrames++;
    }
    const durMs = this.current.length * FRAME_MS;
    if (this.silentFrames * FRAME_MS >= this.silenceMs) {
      if (this.speechFrames * FRAME_MS >= this.minSpeechMs) this.flush(this.current);
      this.inSpeech = false;
      this.current = [];
      this.currentRms = [];
      this.speechFrames = 0;
      this.silentFrames = 0;
    } else if (durMs >= this.maxSegmentMs) {
      // Recitation sans pause : on coupe au moment le plus calme des 2 dernieres
      // secondes (souvent entre deux mots) et la suite demarre le segment suivant.
      const span = Math.min(this.current.length - 1, Math.round(2000 / FRAME_MS));
      let cut = this.current.length - 1;
      for (let i = this.current.length - span; i < this.current.length; i++) {
        if (this.currentRms[i] < this.currentRms[cut]) cut = i;
      }
      this.flush(this.current.slice(0, cut + 1));
      this.current = this.current.slice(cut + 1);
      this.currentRms = this.currentRms.slice(cut + 1);
      this.speechFrames = this.current.length;
      this.silentFrames = 0;
    }
  }

  flush(frames) {
    const total = frames.reduce((n, c) => n + c.length, 0);
    const audio = new Float32Array(total);
    let o = 0;
    for (const c of frames) { audio.set(c, o); o += c.length; }
    this.onSegment(audio, { durationMs: (total / TARGET_RATE) * 1000 });
  }
}
