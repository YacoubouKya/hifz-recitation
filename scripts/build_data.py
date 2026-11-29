"""Construit data/quran-hafs.json a partir de fawazahmed0/quran-api.

Texte : ara-quranuthmanihaf (Complexe du Roi Fahd, Hafs 'an 'Asim, version 13).
Metadonnees : info.json (pages du Mushaf de Medine, juz').

Usage : python scripts/build_data.py <dossier_sources> <fichier_sortie>
"""
import json
import sys
import unicodedata
from pathlib import Path

src = Path(sys.argv[1])
out = Path(sys.argv[2])

info = json.loads((src / "info.json").read_text(encoding="utf-8"))
text = json.loads((src / "ara-quranuthmanihaf.json").read_text(encoding="utf-8"))["quran"]


def letters(word):
    return [ch for ch in word if unicodedata.category(ch).startswith("L")]


def split_words(verse_text):
    """Decoupe un verset en mots.

    La source insere une espace parasite apres les tanwin ouverts
    (U+08F0..U+08F2) devant un alif ou un alif maqsura : on recolle ces
    fragments, ainsi que les signes isoles (waqf, sajda), au mot precedent.
    """
    words = []
    for token in verse_text.split():
        found = letters(token)
        if not found or (len(found) == 1 and found[0] in "اى" and words):
            if words:
                words[-1] += token
            continue
        words.append(token)
    return words


# Lettres isolees (muqatta'at) : le recitateur prononce le nom des lettres.
MUQATTAAT = {2: 1, 3: 1, 7: 1, 10: 1, 11: 1, 12: 1, 13: 1, 14: 1, 15: 1, 19: 1, 20: 1,
             26: 1, 27: 1, 28: 1, 29: 1, 30: 1, 31: 1, 32: 1, 36: 1, 38: 1, 40: 1,
             41: 1, 42: 2, 43: 1, 44: 1, 45: 1, 46: 1, 50: 1, 68: 1}
LETTER_NAMES = {"\u0627": "الف", "\u0644": "لام", "\u0645": "ميم", "\u0635": "صاد",
                "\u0631": "را", "\u0643": "كاف", "\u0647": "ها", "\u064a": "يا",
                "\u0639": "عين", "\u0637": "طا", "\u0633": "سين", "\u062d": "حا",
                "\u0642": "قاف", "\u0646": "نون"}


def spelled(word):
    return " ".join(LETTER_NAMES[ch] for ch in letters(word))


meta = {}
for chap in info["chapters"]:
    for v in chap["verses"]:
        meta[(chap["chapter"], v["verse"])] = v

surahs = [
    {
        "n": c["chapter"],
        "ar": c["arabicname"],
        "name": c["name"],
        "verses": len(c["verses"]),
    }
    for c in info["chapters"]
]

pages = {}
total_words = 0
for v in text:
    key = (v["chapter"], v["verse"])
    m = meta[key]
    words = split_words(v["text"])
    total_words += len(words)
    page = pages.setdefault(m["page"], {"p": m["page"], "juz": m["juz"], "verses": []})
    entry = [v["chapter"], v["verse"], words]
    alt = {}
    if v["chapter"] in MUQATTAAT and v["verse"] == 1:
        alt["0"] = spelled(words[0])
    if v["chapter"] == 42 and v["verse"] == 2:
        alt["0"] = spelled(words[0])
    if alt:
        entry.append(alt)
    page["verses"].append(entry)

data = {
    "source": "Texte Hafs 'an 'Asim, Complexe du Roi Fahd (version 13), via github.com/fawazahmed0/quran-api",
    "surahs": surahs,
    "pages": [pages[p] for p in sorted(pages)],
}
assert len(data["pages"]) == 604, len(data["pages"])
out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"{len(data['pages'])} pages, {len(text)} versets, {total_words} mots -> {out}")
