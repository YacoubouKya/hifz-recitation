// Moteur de comparaison : normalisation de l'arabe et alignement flou
// entre les mots reconnus (transcription) et le texte attendu.
// Module sans dependance, utilisable dans le navigateur et dans Node.

const DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭ࣓-ࣿـ]/g;
const ALEFS_AND_HAMZA = /[ءآأإاٱى]/g;

/**
 * Ramene un mot (orthographe uthmani ou courante) a un squelette comparable :
 * sans voyelles ni signes, sans alif (y compris alif maqsura) ni hamza isolee,
 * avec les lettres equivalentes unifiees.
 */
export function normalize(word) {
  if (!word) return "";
  let w = word.normalize("NFC");
  // Waw sans voyelle portant directement un alif suscrit (ٱلصَّلَوٰة) : il se
  // prononce alif, on l'enleve. Avec une voyelle (أَزۡوَٰجًا), c'est un vrai waw.
  w = w.replace(/\u0648(?=\u0670)/g, "");
  // Petits waw et ya : voyelle de liaison apres le ha (بِهِۦ), lettre ailleurs (دَاوُۥدَ).
  w = w.replace(/(ه[ً-ٟ]*)[ۥۦ]/g, "$1");
  w = w.replace(/ۥ/g, "و").replace(/ۦ/g, "ي");
  w = w.replace(DIACRITICS, "");
  w = w.replace(ALEFS_AND_HAMZA, "");
  w = w
    .replace(/ؤ/g, "و") // hamza sur waw -> waw
    .replace(/[ئی]/g, "ي") // hamza sur ya, ya persan -> ya
    .replace(/ة/g, "ه") // ta marbuta -> ha
    .replace(/ک/g, "ك"); // kaf persan -> kaf
  // On ne garde que les lettres arabes de base.
  w = w.replace(/[^\u0621-\u064A]/g, "");
  // Double lam initial de l'ecriture courante (الليل) ecrit avec un seul lam en
  // uthmani (ٱلَّيۡل) : on le ramene a un seul lam des deux cotes.
  return w.replace(/^\u0644\u0644/, "\u0644");
}

/** Decoupe une transcription en mots normalises (mots vides retires). */
export function tokenize(text) {
  return (text || "")
    .split(/\s+/)
    .map((raw) => ({ raw, norm: normalize(raw) }))
    .filter((t) => t.norm.length > 0);
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1);
  let cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

// Prefixes "article" (ال precede ou non de و ف ب) une fois les alifs retires.
const ARTICLES = ["\u0648\u0644", "\u0641\u0644", "\u0628\u0644", "\u0644"];

/**
 * Similarite entre 0 et 1 de deux squelettes. Un article commun est retire
 * avant la comparaison pour qu'il ne gonfle pas la ressemblance de deux mots
 * differents (الخبر / النبإ).
 */
export function similarity(a, b) {
  if (a === b) return 1;
  for (const art of ARTICLES) {
    if (a.startsWith(art) && b.startsWith(art) && a.length > art.length + 1 && b.length > art.length + 1) {
      a = a.slice(art.length);
      b = b.slice(art.length);
      break;
    }
  }
  const m = Math.max(a.length, b.length);
  if (m === 0) return 1;
  return 1 - levenshtein(a, b) / m;
}

/** Seuils selon la sensibilite choisie. */
export const SENSITIVITY = {
  stricte: { ok: 0.85, doubt: 0.7 },
  normale: { ok: 0.72, doubt: 0.5 },
  tolerante: { ok: 0.6, doubt: 0.4 },
};

/**
 * Prepare la liste des mots attendus pour une ou plusieurs pages.
 * pages : objets de data/quran-hafs.json.
 */
export function buildExpected(pages) {
  const words = [];
  for (const page of pages) {
    for (const [s, v, list, alt] of page.verses) {
      list.forEach((text, i) => {
        const altText = alt && alt[String(i)];
        words.push({
          text,
          surah: s,
          verse: v,
          index: i,
          page: page.p,
          lastOfVerse: i === list.length - 1,
          norm: normalize(text),
          alt: altText ? altText.split(" ").map(normalize).join("") : null,
        });
      });
    }
  }
  return words;
}

const SCORE = { match: 3, doubt: 0.5, sub: -1.0, skip: -1.6, extra: -1.3 };
const MAX_JOIN = 4; // nombre max de mots reconnus pouvant former un mot attendu

/**
 * Aligne un segment reconnu sur le texte attendu a partir de la position
 * courante. Renvoie les evenements et la nouvelle position.
 *
 * expected : sortie de buildExpected
 * pos      : index du prochain mot attendu
 * tokens   : sortie de tokenize
 * opts     : { sensitivity, backtrack, lookahead, atStart }
 */
export function alignSegment(expected, pos, tokens, opts = {}) {
  const thr = SENSITIVITY[opts.sensitivity || "normale"];
  const backtrack = opts.backtrack ?? 12;
  const lookahead = opts.lookahead ?? 8;
  const m = tokens.length;
  if (m === 0) return { events: [], pos, matched: 0 };

  let best = null;
  const firstStart = Math.max(0, pos - backtrack);
  for (let start = pos; start >= firstStart; start--) {
    const res = alignFrom(expected, start, pos, tokens, thr, lookahead, opts.atStart && start === 0);
    // On prefere la position courante en cas d'egalite.
    if (!best || res.score > best.score + 1e-9) best = res;
  }

  if (best.matched === 0) {
    return {
      events: [{ type: "unmatched", heard: tokens.map((t) => t.raw).join(" ") }],
      pos,
      matched: 0,
    };
  }
  return best;
}

function wordSim(exp, joined) {
  let s = similarity(exp.norm, joined);
  if (exp.alt) s = Math.max(s, similarity(exp.alt, joined));
  return s;
}

function alignFrom(expected, start, pos, tokens, thr, lookahead, freeLead) {
  const m = tokens.length;
  const k = Math.min(expected.length - start, Math.max(pos - start, 0) + m + lookahead);
  if (k <= 0) return { score: -Infinity, events: [], pos, matched: 0 };
  const NEG = -1e9;
  // dp[i][j] : meilleur score en ayant consomme i jetons et j mots attendus.
  const dp = Array.from({ length: m + 1 }, () => new Array(k + 1).fill(NEG));
  const back = Array.from({ length: m + 1 }, () => new Array(k + 1).fill(null));
  dp[0][0] = 0;
  for (let i = 1; i <= m; i++) {
    // Jetons en trop avant le debut (isti'adha, basmala) : gratuits au debut.
    dp[i][0] = freeLead ? 0 : dp[i - 1][0] + SCORE.extra;
    back[i][0] = { op: freeLead ? "lead" : "extra", di: 1, dj: 0 };
  }
  for (let i = 0; i <= m; i++) {
    for (let j = 0; j <= k; j++) {
      if (i === 0 && j === 0) continue;
      let bestScore = dp[i][j];
      let bestBack = back[i][j];
      // Mot attendu saute.
      if (j > 0 && dp[i][j - 1] > NEG) {
        const sc = dp[i][j - 1] + SCORE.skip;
        if (sc > bestScore) { bestScore = sc; bestBack = { op: "skip", di: 0, dj: 1 }; }
      }
      // Jeton en trop.
      if (i > 0 && j > 0 && dp[i - 1][j] > NEG) {
        const sc = dp[i - 1][j] + SCORE.extra;
        if (sc > bestScore) { bestScore = sc; bestBack = { op: "extra", di: 1, dj: 0 }; }
      }
      // Un mot attendu contre 1 a MAX_JOIN jetons reconnus.
      if (j > 0) {
        const exp = expected[start + j - 1];
        let joined = "";
        for (let n = 1; n <= MAX_JOIN && i - n >= 0; n++) {
          joined = tokens[i - n].norm + joined;
          if (dp[i - n][j - 1] <= NEG) continue;
          const sim = wordSim(exp, joined);
          let op, gain;
          if (sim >= thr.ok) { op = "ok"; gain = SCORE.match + sim; }
          else if (sim >= thr.doubt) { op = "doubt"; gain = SCORE.doubt; }
          else if (n === 1) { op = "wrong"; gain = SCORE.sub; }
          else continue;
          // Penalite legere pour les regroupements, pour preferer 1 contre 1.
          const sc = dp[i - n][j - 1] + gain - 0.05 * (n - 1);
          if (sc > bestScore) { bestScore = sc; bestBack = { op, di: n, dj: 1, sim }; }
        }
        // Deux mots attendus contre un seul jeton (ecriture collee).
        if (j > 1 && i > 0 && dp[i - 1][j - 2] > NEG) {
          const e2 = expected[start + j - 2];
          const sim = similarity(e2.norm + exp.norm, tokens[i - 1].norm);
          if (sim >= thr.ok) {
            const sc = dp[i - 1][j - 2] + SCORE.match + sim - 0.1;
            if (sc > bestScore) { bestScore = sc; bestBack = { op: "ok2", di: 1, dj: 2, sim }; }
          }
        }
      }
      dp[i][j] = bestScore;
      back[i][j] = bestBack;
    }
  }
  // Fin libre cote texte attendu : la suite n'a pas encore ete recitee.
  let endJ = 0;
  let score = NEG;
  for (let j = 0; j <= k; j++) {
    if (dp[m][j] > score) { score = dp[m][j]; endJ = j; }
  }

  // Remontee du chemin.
  const ops = [];
  let i = m, j = endJ;
  while (i > 0 || j > 0) {
    const b = back[i][j];
    if (!b) break;
    const heard = tokens.slice(i - b.di, i).map((t) => t.raw).join(" ");
    ops.push({ ...b, heard, j0: j - b.dj });
    i -= b.di;
    j -= b.dj;
  }
  ops.reverse();

  const events = [];
  let matched = 0;
  const pending = []; // jetons en trop entre deux mots, signales seulement s'ils sont suivis d'un mot reconnu
  for (const o of ops) {
    const idx = start + o.j0;
    if (o.op === "lead") continue;
    if (o.op === "extra") { pending.push(o.heard); continue; }
    if (o.op === "ok" || o.op === "ok2") matched += o.dj;
    if (idx + o.dj <= pos) {
      // Repetition d'un passage deja recite : pas d'erreur, mais un mot
      // signale auparavant peut etre marque comme corrige.
      pending.length = 0;
      if (o.op === "ok") events.push({ type: "repeat", idx, heard: o.heard });
      continue;
    }
    if (pending.length) {
      events.push({ type: "extra", idx, heard: pending.join(" ") });
      pending.length = 0;
    }
    if (o.op === "ok2") {
      events.push({ type: "ok", idx, heard: o.heard });
      events.push({ type: "ok", idx: idx + 1, heard: "" });
    } else {
      const exp = expected[idx];
      let type = o.op;
      // Mot tres court saute (من, في...) : souvent un oubli de la transcription.
      if (type === "skip" && exp.norm.length <= 2) type = "doubt";
      events.push({ type, idx, heard: o.heard, sim: o.sim });
    }
  }
  if (pending.length) events.push({ type: "extra", idx: start + endJ, heard: pending.join(" "), trailing: true });

  return { score, events, pos: Math.max(pos, start + endJ), matched, start };
}

/** Evenements consideres comme des erreurs (declenchent le buzz). */
export function isError(ev, strict = false) {
  if (ev.type === "wrong" || ev.type === "skip" || ev.type === "unmatched") return true;
  if (ev.type === "extra") return strict && !ev.trailing;
  return false;
}
