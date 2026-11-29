import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildExpected, tokenize, alignSegment, isError, normalize } from "../js/matcher.js";

const data = JSON.parse(readFileSync(new URL("../data/quran-hafs.json", import.meta.url)));
const page = (n) => data.pages[n - 1];
const errorsOf = (res) => res.events.filter((e) => isError(e));

test("normalisation : uthmani et ecriture courante donnent le meme squelette", () => {
  const pairs = [["ٱلصَّلَوٰةَ", "الصلاة"], ["ٱلۡعَٰلَمِينَ", "العالمين"], ["مُوسَىٰ", "موسى"], ["بِهِۦ", "به"], ["يَتَسَآءَلُونَ", "يتساءلون"]];
  for (const [u, s] of pairs) assert.equal(normalize(u), normalize(s), `${u} / ${s}`);
});

test("recitation correcte de la page 582 sans erreur", () => {
  const exp = buildExpected([page(582)]);
  const r = alignSegment(exp, 0, tokenize("عم يتساءلون عن النبإ العظيم الذي هم فيه مختلفون"), { atStart: true });
  assert.equal(errorsOf(r).length, 0);
  assert.equal(r.pos, 9);
});

test("isti'adha et basmala ignorees au debut", () => {
  const exp = buildExpected([page(582)]);
  const r = alignSegment(exp, 0, tokenize("أعوذ بالله من الشيطان الرجيم بسم الله الرحمن الرحيم عم يتساءلون"), { atStart: true });
  assert.equal(errorsOf(r).length, 0);
  assert.equal(r.pos, 2);
});

test("mot oublie detecte", () => {
  const exp = buildExpected([page(582)]);
  const r = alignSegment(exp, 0, tokenize("عم يتساءلون عن النبإ الذي هم فيه مختلفون"), { atStart: true });
  const errs = errorsOf(r);
  assert.equal(errs.length, 1);
  assert.equal(errs[0].type, "skip");
  assert.equal(errs[0].idx, 4); // العظيم
});

test("mot faux detecte", () => {
  const exp = buildExpected([page(582)]);
  const r = alignSegment(exp, 0, tokenize("عم يتساءلون عن الخبر العظيم"), { atStart: true });
  const errs = errorsOf(r);
  assert.equal(errs.length, 1);
  assert.equal(errs[0].type, "wrong");
  assert.equal(errs[0].idx, 3); // النبإ
});

test("mot faux en fin de segment detecte", () => {
  const exp = buildExpected([page(582)]);
  const r = alignSegment(exp, 0, tokenize("عم يتساءلون عن الخبر"), { atStart: true });
  assert.equal(errorsOf(r).length, 1);
});

test("repetition d'un passage deja recite : pas d'erreur", () => {
  const exp = buildExpected([page(582)]);
  let r = alignSegment(exp, 0, tokenize("عم يتساءلون عن النبإ العظيم"), { atStart: true });
  r = alignSegment(exp, r.pos, tokenize("عن النبإ العظيم الذي هم فيه مختلفون"));
  assert.equal(errorsOf(r).length, 0);
  assert.equal(r.pos, 9);
});

test("lettres isolees prononcees par leur nom (الم)", () => {
  const exp = buildExpected([page(2)]);
  const r = alignSegment(exp, 0, tokenize("الف لام ميم ذلك الكتاب لا ريب فيه"), { atStart: true });
  assert.equal(errorsOf(r).length, 0);
  assert.equal(r.pos, 6);
});

test("bruit sans rapport : non reconnu, la position ne bouge pas", () => {
  const exp = buildExpected([page(582)]);
  const r = alignSegment(exp, 0, tokenize("قل هو الله أحد"), { atStart: true });
  assert.equal(r.events[0].type, "unmatched");
  assert.equal(r.pos, 0);
});
