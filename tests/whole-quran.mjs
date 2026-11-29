// Verifie que le texte en ecriture courante (Tanzil simple) s'aligne sans
// erreur sur le texte uthmani, page par page, comme le ferait une
// transcription parfaite, en segments d'un verset.
import { readFileSync } from "node:fs";
import { buildExpected, tokenize, alignSegment, isError } from "../js/matcher.js";

const data = JSON.parse(readFileSync(new URL("../data/quran-hafs.json", import.meta.url)));
const simple = JSON.parse(readFileSync(new URL("./fixtures/ara-quransimple.json", import.meta.url))).quran;
const bySV = new Map(simple.map((v) => [`${v.chapter}:${v.verse}`, v.text]));
const basmala = bySV.get("1:1").split(" ");

let errors = 0, doubts = 0, words = 0;
const samples = [];
for (const page of data.pages) {
  const expected = buildExpected([page]);
  let pos = 0;
  for (const [s, v] of page.verses) {
    let ws = bySV.get(`${s}:${v}`).split(" ");
    if (v === 1 && s !== 1 && s !== 9 && ws.slice(0, 4).join(" ") === basmala.join(" ")) ws = ws.slice(4);
    const res = alignSegment(expected, pos, tokenize(ws.join(" ")), { atStart: pos === 0 });
    for (const ev of res.events) {
      if (isError(ev)) { errors++; if (samples.length < 25) samples.push({ p: page.p, s, v, ev, exp: expected[ev.idx]?.text }); }
      if (ev.type === "doubt") doubts++;
    }
    pos = res.pos;
  }
  words += expected.length;
  if (pos !== expected.length) { errors++; samples.push({ p: page.p, note: `fin a ${pos}/${expected.length}` }); }
}
console.log(`mots: ${words}, erreurs: ${errors}, doutes: ${doubts}`);
for (const x of samples) console.log(JSON.stringify(x));
