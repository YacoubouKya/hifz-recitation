// Worker de reconnaissance vocale : Whisper affine sur le Coran
// (tarteel-ai/whisper-base-ar-quran, export ONNX), execute dans le navigateur
// avec transformers.js. L'audio ne quitte jamais l'appareil.

import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;

let asr = null;

async function pickDevice(preference) {
  if (preference !== "wasm" && "gpu" in navigator) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      // La variante fp16 du decodeur ne s'initialise pas : on utilise q4 sur GPU.
      if (adapter) return { device: "webgpu", dtype: "q4" };
    } catch {
      // WebGPU indisponible : repli sur le processeur.
    }
  }
  return { device: "wasm", dtype: "q8" };
}

async function load({ model, preference }) {
  const { device, dtype } = await pickDevice(preference);
  const files = new Map();
  const progress_callback = (p) => {
    if (p.status === "progress" && p.file) {
      files.set(p.file, { loaded: p.loaded || 0, total: p.total || 0 });
      let loaded = 0, total = 0;
      for (const f of files.values()) { loaded += f.loaded; total += f.total; }
      self.postMessage({ type: "progress", loaded, total });
    }
  };
  try {
    asr = await pipeline("automatic-speech-recognition", model, { device, dtype, progress_callback });
  } catch (err) {
    if (device !== "webgpu") throw err;
    // Certains GPU echouent a l'initialisation : on retente sur le processeur.
    asr = await pipeline("automatic-speech-recognition", model, { device: "wasm", dtype: "q8", progress_callback });
    self.postMessage({ type: "ready", device: "wasm", dtype: "q8", fallback: String(err && err.message) });
    return;
  }
  self.postMessage({ type: "ready", device, dtype });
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
