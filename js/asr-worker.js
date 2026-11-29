// Worker de reconnaissance vocale : Whisper affine sur le Coran
// (tarteel-ai/whisper-base-ar-quran, export ONNX), execute dans le navigateur
// avec transformers.js. L'audio ne quitte jamais l'appareil.

import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;

let asr = null;

// Modele precis : whisper-base affine sur le Coran (export ONNX fp16/q4/int8).
const BASE = "iqbalaesthetic/Basira";
// Modele leger : whisper-tiny affine sur le Coran, environ 3 fois plus rapide sur processeur.
const TINY = "omartariq612/whisper-tiny-ar-quran-onnx";

async function hasWebGpu() {
  if (!("gpu" in navigator)) return false;
  try {
    return Boolean(await navigator.gpu.requestAdapter());
  } catch {
    return false;
  }
}

/**
 * Choisit le modele et le moteur :
 * - auto : modele precis sur carte graphique si possible, sinon modele leger sur processeur
 * - precise : modele precis (carte graphique si possible)
 * - light : modele leger sur processeur
 * La variante fp16 du decodeur ne s'initialise pas : q4 sur GPU, int8 sur processeur.
 */
async function pickConfig(preference) {
  const gpu = preference !== "light" && (await hasWebGpu());
  if (preference === "light") return { model: TINY, device: "wasm", dtype: "q8" };
  if (gpu) return { model: BASE, device: "webgpu", dtype: "q4" };
  if (preference === "precise") return { model: BASE, device: "wasm", dtype: "q8" };
  return { model: TINY, device: "wasm", dtype: "q8" };
}

async function load({ preference }) {
  const config = await pickConfig(preference);
  const files = new Map();
  const progress_callback = (p) => {
    if (p.status === "progress" && p.file) {
      files.set(p.file, { loaded: p.loaded || 0, total: p.total || 0 });
      let loaded = 0, total = 0;
      for (const f of files.values()) { loaded += f.loaded; total += f.total; }
      self.postMessage({ type: "progress", loaded, total });
    }
  };
  const attempts = [config];
  // Repli : si la carte graphique echoue, processeur avec le meme modele.
  if (config.device === "webgpu") attempts.push({ ...config, device: "wasm", dtype: "q8" });
  let lastError;
  for (const c of attempts) {
    try {
      asr = await pipeline("automatic-speech-recognition", c.model, { device: c.device, dtype: c.dtype, progress_callback });
      self.postMessage({ type: "ready", ...c, threads: self.crossOriginIsolated ? "multi" : "single" });
      return;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function transcribe(id, audio) {
  const t0 = performance.now();
  // Le modele est declare monolingue dans sa configuration : on ne passe ni
  // langue ni tache (il transcrit directement l'arabe coranique).
  const out = await asr(audio, { return_timestamps: false });
  const text = Array.isArray(out) ? out.map((o) => o.text).join(" ") : out.text;
  self.postMessage({ type: "result", id, text: (text || "").trim(), ms: Math.round(performance.now() - t0) });
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === "load") await load(msg);
    else if (msg.type === "transcribe") await transcribe(msg.id, msg.audio);
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, message: String((err && err.message) || err) });
  }
};
