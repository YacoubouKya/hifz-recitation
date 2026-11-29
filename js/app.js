import { loadQuran, getPages, arabicNumber } from "./quran.js";
import { buildExpected, tokenize, alignSegment, isError } from "./matcher.js";
import { Recorder } from "./audio.js";
import { SpeechRecognizer, isModelCached } from "./asr.js";
import { unlockAudio, buzz, success } from "./feedback.js";
import { loadSettings, saveSettings, loadHistory, addSession, clearHistory, pageStatus } from "./storage.js";

const $ = (id) => document.getElementById(id);
const TEST_MODE = new URLSearchParams(location.search).has("test");
const MODEL_FLAG = "hifz.modelLoaded";

const settings = loadSettings();
const recognizer = new SpeechRecognizer();
let quran = null;

// Etat de la recitation en cours.
const state = {
  expected: [],
  wordState: [],
  hinted: new Set(),
  pos: 0,
  recording: false,
  queue: Promise.resolve(),
  pendingSegments: 0,
  finishing: false,
  skipResolve: null,
  session: null,
  recorder: null,
};

// ---------------------------------------------------------------------------
// Initialisation

init().catch((err) => setStatus(`Erreur au chargement : ${err.message}`));

async function init() {
  bindTabs();
  bindSettings();
  setStatus("Chargement du texte...");
  quran = await loadQuran();
  fillJumpLists();
  renderPages();
  renderHistory();
  setStatus("Prêt. Choisis ta page puis appuie sur Commencer.");
  if (TEST_MODE) {
    $("mock-panel").hidden = false;
    $("model-text").textContent = "Mode test : reconnaissance simulée au clavier.";
  } else if (localStorage.getItem(MODEL_FLAG) || (await isModelCached())) {
    // Modele deja sur l'appareil : on le prepare tout de suite.
    ensureModel().catch(() => {});
  } else {
    $("model-text").textContent = "Le modèle (environ 100 à 200 Mo) sera téléchargé au premier lancement.";
  }
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
    // Le service worker ajoute les en-tetes qui autorisent le calcul sur plusieurs
    // coeurs ; ils ne s'appliquent qu'apres un rechargement, fait une seule fois.
    const reloadIfNotIsolated = () => {
      const n = Number(sessionStorage.getItem("hifz.coiReload") || 0);
      if (!self.crossOriginIsolated && navigator.serviceWorker.controller && n < 2 && !state.recording) {
        sessionStorage.setItem("hifz.coiReload", String(n + 1));
        location.reload();
      }
    };
    navigator.serviceWorker.ready.then(reloadIfNotIsolated);
    navigator.serviceWorker.addEventListener("controllerchange", reloadIfNotIsolated);
  }
}

function bindTabs() {
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("is-active", b === btn));
      $("tab-recite").hidden = btn.dataset.tab !== "recite";
      $("tab-history").hidden = btn.dataset.tab !== "history";
      if (btn.dataset.tab === "history") renderHistory();
    });
  });
}

function bindSettings() {
  const checkbox = { "opt-live": "live", "opt-report": "report", "opt-show": "showText", "opt-sound": "sound", "opt-vibrate": "vibrate", "opt-extra": "strictExtra" };
  for (const [id, key] of Object.entries(checkbox)) {
    $(id).checked = settings[key];
    $(id).addEventListener("change", () => {
      settings[key] = $(id).checked;
      // Au moins un des deux modes doit rester actif.
      if (!settings.live && !settings.report) {
        settings[key === "live" ? "report" : "live"] = true;
        $(key === "live" ? "opt-report" : "opt-live").checked = true;
      }
      saveSettings(settings);
      if (key === "showText") $("mushaf").classList.toggle("show-text", settings.showText);
      if (key === "live" || key === "showText") refreshAllWords();
    });
  }
  $("mushaf").classList.toggle("show-text", settings.showText);

  $("opt-sensitivity").value = settings.sensitivity;
  $("opt-sensitivity").addEventListener("change", (e) => { settings.sensitivity = e.target.value; saveSettings(settings); });
  $("opt-engine").value = settings.engine;
  $("opt-engine").addEventListener("change", (e) => { settings.engine = e.target.value; saveSettings(settings); });

  $("page").value = settings.page;
  $("page-count").value = String(settings.pageCount);
  $("page").addEventListener("change", () => setPage(Number($("page").value)));
  $("page-prev").addEventListener("click", () => setPage(settings.page - 1));
  $("page-next").addEventListener("click", () => setPage(settings.page + 1));
  $("page-count").addEventListener("change", (e) => {
    settings.pageCount = Number(e.target.value);
    saveSettings(settings);
    renderPages();
  });
  $("surah-jump").addEventListener("change", (e) => {
    if (e.target.value) setPage(quran.surahStartPage.get(Number(e.target.value)));
    e.target.value = "";
  });
  $("juz-jump").addEventListener("change", (e) => {
    if (e.target.value) setPage(quran.juzStartPage.get(Number(e.target.value)));
    e.target.value = "";
  });

  $("record-btn").addEventListener("click", () => {
    if (state.recording) finish();
    else if (state.finishing) skipRemaining();
    else start();
  });
  $("hint-btn").addEventListener("click", giveHint);
  $("clear-history").addEventListener("click", () => {
    if (confirm("Effacer tout l'historique des récitations ?")) {
      clearHistory();
      renderHistory();
    }
  });
  $("mock-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && state.recording) {
      const text = e.target.value;
      e.target.value = "";
      const session = state.session;
      enqueue(async () => handleTranscript(text, 0, session));
    }
  });
  $("report").addEventListener("close", onReportClosed);
}

function fillJumpLists() {
  const surah = $("surah-jump");
  surah.innerHTML = '<option value="">Choisir...</option>';
  for (const s of quran.surahs) {
    const opt = document.createElement("option");
    opt.value = s.n;
    opt.textContent = `${s.n}. ${s.name} (${s.ar})`;
    surah.append(opt);
  }
  const juz = $("juz-jump");
  juz.innerHTML = '<option value="">-</option>';
  for (let j = 30; j >= 1; j--) {
    const opt = document.createElement("option");
    opt.value = j;
    opt.textContent = String(j);
    juz.append(opt);
  }
}

function setPage(p) {
  if (state.recording || !Number.isFinite(p)) return;
  settings.page = Math.min(604, Math.max(1, Math.round(p)));
  $("page").value = settings.page;
  saveSettings(settings);
  renderPages();
}

// ---------------------------------------------------------------------------
// Affichage du texte

function renderPages() {
  if (!quran) return; // texte pas encore charge
  const pages = getPages(quran, settings.page, settings.pageCount);
  state.expected = buildExpected(pages);
  state.wordState = state.expected.map(() => "hidden");
  state.hinted = new Set();
  state.pos = 0;

  const root = $("mushaf");
  root.innerHTML = "";
  let idx = 0;
  for (const page of pages) {
    const sep = document.createElement("div");
    sep.className = "page-sep";
    sep.textContent = `Page ${page.p} · juz' ${page.juz}`;
    root.append(sep);
    const block = document.createElement("div");
    for (const [s, v, words] of page.verses) {
      if (v === 1) {
        const head = document.createElement("div");
        head.className = "surah-head";
        head.textContent = quran.surahs[s - 1].ar;
        block.append(head);
        if (s !== 1 && s !== 9) {
          const bas = document.createElement("div");
          bas.className = "basmala";
          bas.textContent = "بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ";
          block.append(bas);
        }
      }
      for (const word of words) {
        const span = document.createElement("span");
        span.className = "w hidden";
        span.dataset.idx = idx++;
        span.textContent = word;
        block.append(span, " ");
      }
      const num = document.createElement("span");
      num.className = "ayah-num";
      num.textContent = `﴿${arabicNumber(v)}﴾`;
      block.append(num, " ");
    }
    root.append(block);
  }
  refreshAllWords();
  updateProgress();
}

function wordEl(i) {
  return $("mushaf").querySelector(`.w[data-idx="${i}"]`);
}

/** Classe CSS d'un mot selon son etat et le mode choisi. */
function refreshWord(i) {
  const el = wordEl(i);
  if (!el) return;
  const st = state.wordState[i];
  const reveal = settings.live || !state.recording;
  let cls = "hidden";
  if (st === "hint") cls = "hint";
  else if (reveal && st !== "hidden") cls = st === "corrected" ? "doubt" : st;
  el.className = `w ${cls}`;
  if (i === state.pos && state.recording && settings.live) el.classList.add("current");
}

function refreshAllWords() {
  state.expected.forEach((_, i) => refreshWord(i));
}

function updateProgress() {
  const total = state.expected.length || 1;
  $("progress-bar").style.width = `${(100 * state.pos) / total}%`;
}

// ---------------------------------------------------------------------------
// Session de recitation

async function ensureModel() {
  if (recognizer.ready) return;
  const cached = await isModelCached();
  const verb = cached ? "Chargement du modèle depuis l'appareil" : "Téléchargement du modèle (une seule fois)";
  $("model-text").textContent = `${verb}...`;
  const info = await recognizer.load({
    preference: settings.engine,
    onProgress: (loaded, total) => {
      if (total) $("model-text").textContent = `${verb} : ${Math.round((100 * loaded) / total)} %` + (cached ? "" : ` de ${Math.round(total / 1e6)} Mo`);
    },
  });
  localStorage.setItem(MODEL_FLAG, "1");
  // Demande au navigateur de ne pas effacer le modele pour liberer de la place.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const engine = info.device === "webgpu" ? "carte graphique" : "processeur";
  const kind = info.model.includes("tiny") ? "léger" : "précis";
  const cores = info.device === "wasm" ? (info.threads === "multi" ? ", plusieurs cœurs" : ", un seul cœur") : "";
  $("model-text").textContent = `Modèle ${kind} prêt (${engine}${cores}).`;
}

async function start() {
  unlockAudio();
  $("record-btn").disabled = true;
  try {
    if (!TEST_MODE) {
      setStatus("Préparation du modèle...");
      await ensureModel();
    }
    renderPages(); // repart d'une page vierge
    const session = { startedAt: Date.now(), errors: [], doubts: [], corrected: [], extras: [], transcripts: [], skipped: 0, closed: false };
    state.session = session;
    if (!TEST_MODE) {
      state.recorder = new Recorder({
        onSegment: (audio) => enqueue(async () => {
          if (session.closed) { session.skipped++; return; }
          const { text, ms } = await recognizer.transcribe(audio);
          await handleTranscript(text, ms, session);
        }),
        onLevel: (level) => { $("level-bar").style.height = `${Math.round(level * 100)}%`; },
      });
      await state.recorder.start();
    }
    state.recording = true;
    toggleSetup(false);
    $("record-btn").textContent = "Terminer";
    $("record-btn").classList.add("recording");
    $("hint-btn").disabled = false;
    refreshAllWords();
    setStatus(settings.live ? "Je t'écoute. Récite, texte caché." : "Je t'écoute. Le rapport s'affichera à la fin.");
  } catch (err) {
    setStatus(micErrorMessage(err));
    state.recording = false;
  } finally {
    $("record-btn").disabled = false;
  }
}

function micErrorMessage(err) {
  if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) {
    return "Accès au micro refusé. Autorise le micro pour ce site dans ton navigateur.";
  }
  if (err && err.name === "NotFoundError") return "Aucun micro détecté.";
  return `Impossible de démarrer : ${err ? err.message : "erreur inconnue"}`;
}

function enqueue(task) {
  state.pendingSegments++;
  showQueueStatus();
  state.queue = state.queue
    .then(task)
    .catch((err) => setStatus(`Erreur de reconnaissance : ${err.message}`))
    .finally(() => {
      state.pendingSegments--;
      showQueueStatus();
    });
  return state.queue;
}

function showQueueStatus() {
  const n = state.pendingSegments;
  if (state.finishing) {
    setStatus(n ? `Analyse des derniers passages : ${n} restant(s)...` : "Préparation du rapport...");
  } else if (state.recording) {
    setStatus(n > 1 ? `Je t'écoute... (${n} passages en cours d'analyse)` : n === 1 ? "Je t'écoute... (analyse en cours)" : "Je t'écoute...");
    // L'analyse prend du retard sur la recitation : on suggere le modele leger.
    if (n >= 4 && settings.engine !== "light" && !state.slowHintShown) {
      state.slowHintShown = true;
      showToast("L'analyse prend du retard sur cet appareil. Tu peux choisir le modèle léger dans Réglages.", "info");
    }
  }
}

/** Arrete d'attendre les passages restants et affiche le rapport tout de suite. */
function skipRemaining() {
  if (state.session) state.session.closed = true;
  if (state.skipResolve) state.skipResolve();
}

async function handleTranscript(text, ms, session) {
  if (!session || session !== state.session || session.closed) {
    if (session) session.skipped++;
    return;
  }
  state.session.transcripts.push(text);
  const tokens = tokenize(text);
  if (!tokens.length) return;
  const res = alignSegment(state.expected, state.pos, tokens, {
    sensitivity: settings.sensitivity,
    atStart: state.pos === 0,
  });
  let shouldBuzz = false;
  let firstError = null;
  for (const ev of res.events) {
    const exp = state.expected[ev.idx];
    switch (ev.type) {
      case "ok":
        if (state.wordState[ev.idx] === "hidden" || state.wordState[ev.idx] === "hint") {
          state.wordState[ev.idx] = state.hinted.has(ev.idx) ? "hint" : "ok";
        }
        break;
      case "repeat":
        if (state.wordState[ev.idx] === "error") {
          state.wordState[ev.idx] = "corrected";
          state.session.corrected.push(ev.idx);
        }
        break;
      case "doubt":
        state.wordState[ev.idx] = "doubt";
        state.session.doubts.push({ idx: ev.idx, heard: ev.heard });
        break;
      case "wrong":
      case "skip":
        state.wordState[ev.idx] = "error";
        state.session.errors.push({ type: ev.type, idx: ev.idx, heard: ev.heard });
        shouldBuzz = true;
        firstError ??= { exp, heard: ev.heard, type: ev.type };
        break;
      case "extra":
        state.session.extras.push({ idx: ev.idx, heard: ev.heard });
        if (isError(ev, settings.strictExtra)) {
          state.session.errors.push({ type: "extra", idx: ev.idx, heard: ev.heard });
          shouldBuzz = true;
          firstError ??= { exp, heard: ev.heard, type: "extra" };
        }
        break;
      case "unmatched":
        // Un passage entier non reconnu : erreur si assez long, sinon bruit probable.
        if (tokens.length >= 3) {
          state.session.errors.push({ type: "unmatched", idx: state.pos, heard: ev.heard });
          shouldBuzz = true;
          firstError ??= { exp: state.expected[state.pos], heard: ev.heard, type: "unmatched" };
        }
        break;
    }
    if (ev.idx !== undefined) refreshWord(ev.idx);
  }
  const old = state.pos;
  state.pos = res.pos;
  refreshWord(old);
  refreshWord(state.pos);
  updateProgress();
  scrollToCurrent();
  if (ms) $("model-text").textContent = `Dernier segment analysé en ${(ms / 1000).toFixed(1)} s.`;

  if (shouldBuzz && settings.live) {
    buzz({ sound: settings.sound, vibrate: settings.vibrate });
    showErrorToast(firstError);
  }
  // Fin du texte : on termine apres ce segment (hors de la file pour ne pas s'attendre soi-meme).
  if (state.pos >= state.expected.length && state.recording) setTimeout(finish, 0);
}

function scrollToCurrent() {
  if (!settings.live) return;
  const el = wordEl(Math.min(state.pos, state.expected.length - 1));
  if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
}

function giveHint() {
  if (!state.recording || state.pos >= state.expected.length) return;
  state.hinted.add(state.pos);
  state.wordState[state.pos] = "hint";
  refreshWord(state.pos);
  showToast(`Indice : <span class="ar">${escapeHtml(state.expected[state.pos].text)}</span>`, "info");
}

async function finish() {
  if (!state.recording) return;
  state.recording = false;
  state.finishing = true;
  // Pendant l'analyse des derniers passages, le bouton permet d'afficher le rapport sans attendre.
  $("record-btn").textContent = "Rapport maintenant";
  $("hint-btn").disabled = true;
  if (state.recorder) await state.recorder.stop();
  state.recorder = null;
  showQueueStatus();
  await Promise.race([state.queue, new Promise((resolve) => { state.skipResolve = resolve; })]);
  state.skipResolve = null;
  state.finishing = false;
  if (state.session) state.session.closed = true;
  $("record-btn").disabled = false;
  $("record-btn").textContent = "Commencer";
  $("record-btn").classList.remove("recording");
  $("hint-btn").disabled = true;
  $("level-bar").style.height = "0";
  toggleSetup(true);
  refreshAllWords();

  const summary = saveSession();
  if (summary.validated) success({ sound: settings.sound });
  setStatus(summary.validated ? "Page validée." : `Récitation terminée : ${summary.errors} erreur(s).`);
  if (settings.report) showReport(summary);
  else showToast(summary.validated ? "Page validée, sans erreur." : `${summary.errors} erreur(s). Active le rapport pour le détail.`, summary.validated ? "info" : "");
}

function saveSession() {
  const s = state.session;
  const pages = [...new Set(state.expected.map((w) => w.page))];
  const complete = state.pos >= state.expected.length;
  const errors = s.errors.length;
  const summary = {
    date: new Date().toISOString(),
    pages,
    words: state.pos,
    total: state.expected.length,
    errors,
    doubts: s.doubts.length,
    hints: state.hinted.size,
    corrected: s.corrected.length,
    skipped: s.skipped,
    complete,
    validated: complete && errors === 0 && state.hinted.size === 0,
    durationS: Math.round((Date.now() - s.startedAt) / 1000),
  };
  if (state.pos > 0) addSession(summary);
  return summary;
}

// ---------------------------------------------------------------------------
// Rapport et messages

function showReport(summary) {
  const s = state.session;
  $("report-title").textContent = summary.validated
    ? "Page validée"
    : summary.complete ? "À reprendre" : "Récitation interrompue";
  const mins = Math.floor(summary.durationS / 60);
  const secs = summary.durationS % 60;
  $("report-summary").textContent =
    `${summary.words} mots récités sur ${summary.total} · ${summary.errors} erreur(s) · ` +
    `${summary.doubts} doute(s) · ${summary.hints} indice(s) · ${mins} min ${String(secs).padStart(2, "0")} s` +
    (summary.skipped ? ` · ${summary.skipped} passage(s) non analysé(s)` : "");

  const list = $("report-list");
  list.innerHTML = "";
  const labels = { wrong: "Mot faux", skip: "Mot oublié", extra: "Mot ajouté", unmatched: "Passage non reconnu" };
  const items = [
    ...s.errors.map((e) => ({ ...e, kind: "error", label: labels[e.type] })),
    ...s.doubts.map((d) => ({ ...d, kind: "doubt", label: "Doute (à vérifier)" })),
  ].sort((a, b) => a.idx - b.idx);
  if (!items.length) {
    list.innerHTML = '<p class="hint">Aucune erreur détectée.</p>';
  }
  for (const it of items) {
    const w = state.expected[Math.min(it.idx, state.expected.length - 1)];
    const row = document.createElement("div");
    row.className = "report-item";
    const corrected = it.kind === "error" && state.wordState[it.idx] === "corrected" ? ' <span class="tag ok">corrigé</span>' : "";
    row.innerHTML =
      `<div class="ref">${w ? `${w.surah}:${w.verse}` : ""}</div>` +
      `<div><span class="tag ${it.kind}">${it.label}</span>${corrected}</div>` +
      `<div class="ref">Attendu</div><div class="ar">${w ? escapeHtml(w.text) : ""}</div>` +
      `<div class="ref">Entendu</div><div class="ar">${escapeHtml(it.heard || "-")}</div>`;
    list.append(row);
  }
  $("report").showModal();
}

function onReportClosed() {
  const choice = $("report").returnValue;
  if (choice === "retry") start();
  else if (choice === "next") setPage(settings.page + settings.pageCount);
}

let toastTimer = null;
function showToast(html, kind = "") {
  const t = $("toast");
  t.innerHTML = html;
  t.className = `toast ${kind}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

function showErrorToast(err) {
  if (!err) return;
  const labels = { wrong: "Mot faux", skip: "Mot oublié", extra: "Mot en trop", unmatched: "Passage non reconnu" };
  const expected = err.exp ? `<span class="ar">${escapeHtml(err.exp.text)}</span>` : "";
  const heard = err.heard ? ` · entendu : <span class="ar">${escapeHtml(err.heard)}</span>` : "";
  showToast(`${labels[err.type]} ${err.type === "unmatched" ? "" : expected}${heard}`);
}

function setStatus(text) {
  $("status-text").textContent = text;
}

function toggleSetup(enabled) {
  // Pendant la recitation, seul l'affichage du texte reste modifiable.
  document.querySelectorAll(".setup select, .setup input, .setup button").forEach((el) => {
    el.disabled = !enabled && el.id !== "opt-show";
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// ---------------------------------------------------------------------------
// Historique

function renderHistory() {
  const history = loadHistory();
  const status = pageStatus(history);
  const grid = $("page-grid");
  grid.innerHTML = "";
  for (let p = 1; p <= 604; p++) {
    const b = document.createElement("button");
    b.textContent = p;
    b.title = `Page ${p}`;
    const st = status.get(p);
    if (st) b.className = st;
    b.addEventListener("click", () => {
      setPage(p);
      document.querySelector('.tab[data-tab="recite"]').click();
    });
    grid.append(b);
  }
  const body = $("history-body");
  body.innerHTML = "";
  for (const s of history.slice(0, 50)) {
    const tr = document.createElement("tr");
    const d = new Date(s.date);
    const pages = s.pages.length > 1 ? `${s.pages[0]}-${s.pages[s.pages.length - 1]}` : String(s.pages[0]);
    const result = s.validated ? "Validée" : s.complete ? "À reprendre" : "Interrompue";
    tr.innerHTML = `<td>${d.toLocaleDateString("fr-FR")} ${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</td>` +
      `<td>${pages}</td><td>${s.words}/${s.total}</td><td>${s.errors}</td><td>${s.hints}</td><td>${result}</td>`;
    body.append(tr);
  }
  if (!history.length) body.innerHTML = '<tr><td colspan="6" class="hint">Aucune récitation pour l\'instant.</td></tr>';
}
