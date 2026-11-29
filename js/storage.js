// Sauvegarde locale (dans le navigateur) des reglages et de l'historique.

const SETTINGS_KEY = "hifz.settings";
const HISTORY_KEY = "hifz.history";
const MAX_HISTORY = 500;

export const DEFAULT_SETTINGS = {
  page: 582,
  pageCount: 1,
  live: true,
  report: true,
  sensitivity: "normale",
  showText: false,
  sound: true,
  vibrate: true,
  strictExtra: false,
  engine: "auto",
};

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage indisponible (navigation privee) : on continue sans sauvegarde.
  }
}

export function loadSettings() {
  const s = { ...DEFAULT_SETTINGS, ...read(SETTINGS_KEY, {}) };
  if (!["auto", "precise", "light"].includes(s.engine)) s.engine = "auto";
  return s;
}

export function saveSettings(settings) {
  write(SETTINGS_KEY, settings);
}

export function loadHistory() {
  return read(HISTORY_KEY, []);
}

export function addSession(session) {
  const history = loadHistory();
  history.unshift(session);
  write(HISTORY_KEY, history.slice(0, MAX_HISTORY));
  return history;
}

export function clearHistory() {
  write(HISTORY_KEY, []);
}

/** Meilleur resultat par page : "valide" si au moins une recitation sans faute. */
export function pageStatus(history) {
  const status = new Map();
  for (const s of history) {
    for (const p of s.pages) {
      const prev = status.get(p);
      if (s.validated) status.set(p, "valide");
      else if (!prev) status.set(p, "essaye");
    }
  }
  return status;
}
