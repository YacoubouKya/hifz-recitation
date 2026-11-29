// Chargement du texte du Coran (Hafs, Mushaf de Medine) et reperes.

let cache = null;

export async function loadQuran() {
  if (cache) return cache;
  const res = await fetch(new URL("../data/quran-hafs.json", import.meta.url));
  if (!res.ok) throw new Error(`Texte du Coran introuvable (${res.status})`);
  const data = await res.json();
  const surahStartPage = new Map();
  const juzStartPage = new Map();
  for (const page of data.pages) {
    if (!juzStartPage.has(page.juz)) juzStartPage.set(page.juz, page.p);
    for (const [s, v] of page.verses) {
      if (v === 1 && !surahStartPage.has(s)) surahStartPage.set(s, page.p);
    }
  }
  cache = { ...data, surahStartPage, juzStartPage };
  return cache;
}

export function getPages(quran, first, count) {
  const out = [];
  for (let p = first; p < first + count && p <= 604; p++) out.push(quran.pages[p - 1]);
  return out;
}

/** Nom des sourates presentes sur une page, pour l'en-tete. */
export function pageLabel(quran, page) {
  const surahs = [...new Set(page.verses.map((v) => v[0]))];
  return surahs.map((n) => quran.surahs[n - 1].name).join(", ");
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
export function arabicNumber(n) {
  return String(n).replace(/\d/g, (d) => ARABIC_DIGITS[d]);
}
