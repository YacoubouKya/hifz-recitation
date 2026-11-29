// Interface avec le worker de reconnaissance vocale.

// A incrementer quand le worker change, pour contourner le cache du navigateur.
const WORKER_VERSION = "3";

export const MODELS = [
  "iqbalaesthetic/Basira", // export ONNX fp16 / q4 / int8 de tarteel-ai/whisper-base-ar-quran
  "aaqibhabib/whisper-base-ar-quran-onnx", // meme modele, export fp32 / fp16 / int8
];

export class SpeechRecognizer {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.nextId = 1;
    this.waiting = new Map();
    this.info = null;
  }

  /** Charge le modele (telecharge une fois, puis garde en cache par le navigateur). */
  async load({ preference = "auto", onProgress = () => {} } = {}) {
    let lastError = null;
    for (const model of MODELS) {
      try {
        this.info = await this.loadModel(model, preference, onProgress);
        this.ready = true;
        return this.info;
      } catch (err) {
        lastError = err;
        if (this.worker) this.worker.terminate();
        this.worker = null;
      }
    }
    throw lastError;
  }

  loadModel(model, preference, onProgress) {
    this.worker = new Worker(new URL(`./asr-worker.js?v=${WORKER_VERSION}`, import.meta.url), { type: "module" });
    return new Promise((resolve, reject) => {
      this.worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === "progress") onProgress(m.loaded, m.total);
        else if (m.type === "ready") {
          this.worker.onmessage = (ev) => this.onResult(ev.data);
          resolve({ model, device: m.device, dtype: m.dtype });
        } else if (m.type === "error") reject(new Error(m.message));
      };
      this.worker.onerror = (e) => reject(new Error(e.message || "Erreur du worker"));
      this.worker.postMessage({ type: "load", model, preference });
    });
  }

  onResult(m) {
    const w = this.waiting.get(m.id);
    if (!w) return;
    this.waiting.delete(m.id);
    if (m.type === "error") w.reject(new Error(m.message));
    else w.resolve({ text: m.text, ms: m.ms });
  }

  /** Transcrit un segment audio 16 kHz mono. */
  transcribe(audio) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ type: "transcribe", id, audio }, [audio.buffer]);
    });
  }
}
