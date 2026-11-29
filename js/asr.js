// Interface avec le worker de reconnaissance vocale.

// A incrementer quand le worker change, pour contourner le cache du navigateur.
const WORKER_VERSION = "6";

const MODEL_IDS = ["iqbalaesthetic/Basira", "omartariq612/whisper-tiny-ar-quran-onnx"];

const TRANSCRIBE_TIMEOUT_MS = 90000;

/** Le modele est-il deja stocke sur l'appareil ? */
export async function isModelCached() {
  try {
    if (!("caches" in self)) return false;
    const cache = await caches.open("transformers-cache");
    const keys = await cache.keys();
    return keys.some((r) => MODEL_IDS.some((id) => r.url.includes(id)) && r.url.endsWith(".onnx"));
  } catch {
    return false;
  }
}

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
    this.worker = new Worker(new URL(`./asr-worker.js?v=${WORKER_VERSION}`, import.meta.url), { type: "module" });
    try {
      this.info = await new Promise((resolve, reject) => {
        this.worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === "progress") onProgress(m.loaded, m.total);
          else if (m.type === "ready") {
            this.worker.onmessage = (ev) => this.onResult(ev.data);
            // Si le worker plante (memoire insuffisante...), on libere les attentes.
            this.worker.onerror = (ev) => this.failAll(new Error(ev.message || "Le moteur de reconnaissance s'est arrêté"));
            resolve(m);
          } else if (m.type === "error") reject(new Error(m.message));
        };
        this.worker.onerror = (e) => reject(new Error(e.message || "Erreur du worker"));
        this.worker.postMessage({ type: "load", preference });
      });
    } catch (err) {
      this.worker.terminate();
      this.worker = null;
      throw err;
    }
    this.ready = true;
    return this.info;
  }

  failAll(err) {
    this.ready = false;
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(err); }
    this.waiting.clear();
    if (this.worker) this.worker.terminate();
    this.worker = null;
  }

  onResult(m) {
    const w = this.waiting.get(m.id);
    if (!w) return;
    clearTimeout(w.timer);
    this.waiting.delete(m.id);
    if (m.type === "error") w.reject(new Error(m.message));
    else w.resolve({ text: m.text, ms: m.ms });
  }

  /** Transcrit un segment audio 16 kHz mono. */
  transcribe(audio) {
    if (!this.worker) return Promise.reject(new Error("Moteur de reconnaissance arrêté, relance la récitation"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error("Analyse trop longue, passage ignoré"));
      }, TRANSCRIBE_TIMEOUT_MS);
      this.waiting.set(id, { resolve, reject, timer });
      this.worker.postMessage({ type: "transcribe", id, audio }, [audio.buffer]);
    });
  }
}
