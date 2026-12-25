"""Build the word-lookup data: King James words linked to their Hebrew/Greek originals.

Sources (downloaded once into builder/.cache, never fetched by the app itself):
  - STEPBible-Data, Tyndale House Cambridge, CC BY 4.0: TAGNT, TAHOT, TBESG, TBESH
  - eBible.org "eng-kjv2006": King James Version with Strong's numbers, public domain

Output (site/data): one JSON file per Bible book, two dictionaries, and an index.

Run:  python3 tools/word_lookup/builder/build_data.py
"""

from __future__ import annotations

import collections
import json
import re
import sys
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE = HERE / ".cache"
OUT = HERE.parent / "site" / "data"

STEP_RAW = "https://raw.githubusercontent.com/STEPBible/STEPBible-Data/master/"
_AMALG = "Translators Amalgamated OT+NT/"
STEP_FILES = {
    "tagnt1.txt": _AMALG + "TAGNT Mat-Jhn - Translators Amalgamated Greek NT - STEPBible.org CC-BY.txt",
    "tagnt2.txt": _AMALG + "TAGNT Act-Rev - Translators Amalgamated Greek NT - STEPBible.org CC-BY.txt",
    "tahot1.txt": _AMALG + "TAHOT Gen-Deu - Translators Amalgamated Hebrew OT - STEPBible.org CC BY.txt",
    "tahot2.txt": _AMALG + "TAHOT Jos-Est - Translators Amalgamated Hebrew OT - STEPBible.org CC BY.txt",
    "tahot3.txt": _AMALG + "TAHOT Job-Sng - Translators Amalgamated Hebrew OT - STEPBible.org CC BY.txt",
    "tahot4.txt": _AMALG + "TAHOT Isa-Mal - Translators Amalgamated Hebrew OT - STEPBible.org CC BY.txt",
    "tbesg.txt": "Lexicons/TBESG - Translators Brief lexicon of Extended Strongs for Greek - STEPBible.org CC BY.txt",
    "tbesh.txt": "Lexicons/TBESH - Translators Brief lexicon of Extended Strongs for Hebrew - STEPBible.org CC BY.txt",
}
KJV_URL = "https://ebible.org/Scriptures/eng-kjv2006_usfm.zip"

# (USFM code, STEP code, name) in Bible order.
BOOKS = [
    ("GEN", "Gen", "Genesis"), ("EXO", "Exo", "Exodus"), ("LEV", "Lev", "Leviticus"),
    ("NUM", "Num", "Numbers"), ("DEU", "Deu", "Deuteronomy"), ("JOS", "Jos", "Joshua"),
    ("JDG", "Jdg", "Judges"), ("RUT", "Rut", "Ruth"), ("1SA", "1Sa", "1 Samuel"),
    ("2SA", "2Sa", "2 Samuel"), ("1KI", "1Ki", "1 Kings"), ("2KI", "2Ki", "2 Kings"),
    ("1CH", "1Ch", "1 Chronicles"), ("2CH", "2Ch", "2 Chronicles"), ("EZR", "Ezr", "Ezra"),
    ("NEH", "Neh", "Nehemiah"), ("EST", "Est", "Esther"), ("JOB", "Job", "Job"),
    ("PSA", "Psa", "Psalms"), ("PRO", "Pro", "Proverbs"), ("ECC", "Ecc", "Ecclesiastes"),
    ("SNG", "Sng", "Song of Solomon"), ("ISA", "Isa", "Isaiah"), ("JER", "Jer", "Jeremiah"),
    ("LAM", "Lam", "Lamentations"), ("EZK", "Ezk", "Ezekiel"), ("DAN", "Dan", "Daniel"),
    ("HOS", "Hos", "Hosea"), ("JOL", "Jol", "Joel"), ("AMO", "Amo", "Amos"),
    ("OBA", "Oba", "Obadiah"), ("JON", "Jon", "Jonah"), ("MIC", "Mic", "Micah"),
    ("NAM", "Nam", "Nahum"), ("HAB", "Hab", "Habakkuk"), ("ZEP", "Zep", "Zephaniah"),
    ("HAG", "Hag", "Haggai"), ("ZEC", "Zec", "Zechariah"), ("MAL", "Mal", "Malachi"),
    ("MAT", "Mat", "Matthew"), ("MRK", "Mrk", "Mark"), ("LUK", "Luk", "Luke"),
    ("JHN", "Jhn", "John"), ("ACT", "Act", "Acts"), ("ROM", "Rom", "Romans"),
    ("1CO", "1Co", "1 Corinthians"), ("2CO", "2Co", "2 Corinthians"), ("GAL", "Gal", "Galatians"),
    ("EPH", "Eph", "Ephesians"), ("PHP", "Php", "Philippians"), ("COL", "Col", "Colossians"),
    ("1TH", "1Th", "1 Thessalonians"), ("2TH", "2Th", "2 Thessalonians"), ("1TI", "1Ti", "1 Timothy"),
    ("2TI", "2Ti", "2 Timothy"), ("TIT", "Tit", "Titus"), ("PHM", "Phm", "Philemon"),
    ("HEB", "Heb", "Hebrews"), ("JAS", "Jas", "James"), ("1PE", "1Pe", "1 Peter"),
    ("2PE", "2Pe", "2 Peter"), ("1JN", "1Jn", "1 John"), ("2JN", "2Jn", "2 John"),
    ("3JN", "3Jn", "3 John"), ("JUD", "Jud", "Jude"), ("REV", "Rev", "Revelation"),
]
OT_COUNT = 39


def fetch_sources() -> None:
    CACHE.mkdir(exist_ok=True)
    todo = {name: STEP_RAW + urllib.parse.quote(path) for name, path in STEP_FILES.items()}
    todo["kjv.zip"] = KJV_URL
    for name, url in todo.items():
        target = CACHE / name
        if target.exists() and target.stat().st_size > 100_000:
            continue
        print(f"downloading {name} ...", flush=True)
        request = urllib.request.Request(url, headers={"User-Agent": "word-lookup-build"})
        with urllib.request.urlopen(request, timeout=300) as response:
            target.write_bytes(response.read())


# ---------------------------------------------------------------- dictionaries

_KEY_RE = re.compile(r"^[GH]\d{4}[A-Za-z]?$")


_CANTILLATION = re.compile("[\u0591-\u05AF\u05BD\u05C0\u05C3\\\\]")


def _hebrew(text: str) -> str:
    return _CANTILLATION.sub("", text).strip("\u05BE ").strip()


def _clean_definition(html: str) -> str:
    text = re.sub(r"<\s*br\s*/?\s*>", "\n", html, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    text = text.replace("__", "\n")
    lines = [" ".join(line.split()) for line in text.split("\n")]
    return "\n".join(line for line in lines if line).strip()


def load_lexicon(filename: str) -> tuple[dict[str, list[str]], dict[str, set[str]]]:
    """entries: dStrong -> [lemma, transliteration, short meaning, full definition];
    related: plain Strong number -> the plain numbers STEP files it under."""
    entries: dict[str, list[str]] = {}
    related: dict[str, set[str]] = collections.defaultdict(set)
    for line in (CACHE / filename).read_text(encoding="utf-8").splitlines():
        f = line.split("\t")
        if len(f) < 8:
            continue
        key = f[1].split("=")[0].strip()
        if not _KEY_RE.match(key):
            continue
        key = key[:5] + key[5:].upper()
        entry = [_hebrew(f[3]) if key[0] == "H" else f[3].strip(), f[4].strip(), f[6].strip(),
                 _clean_definition(f[7])]
        if key[0] == "H" and f[5].startswith("A:"):
            entry.append("A")  # Aramaic
        entries.setdefault(key, entry)
        root = f[2].strip()
        if _KEY_RE.match(root) and root[:5] != key[:5]:
            related[key[:5]].add(root[:5])
    return entries, related


# ------------------------------------------------------------ original words

_GREEK_PUNCT = re.compile(r"[,.;:·¶()\[\]⸀⸂⸃]")
_REF_RE = re.compile(r"^([1-3A-Z][A-Za-z]{2})\.(\d+)\.(\d+)[^#\t]*#\d+=(\S*)\t")


def load_originals() -> dict[tuple[str, int, int], list[dict]]:
    """Per verse, the original words in order: d (dStrong), form, tr, alts, kjv."""
    verses: dict[tuple[str, int, int], list[dict]] = collections.defaultdict(list)

    for name in ("tagnt1.txt", "tagnt2.txt"):
        for line in (CACHE / name).read_text(encoding="utf-8").splitlines():
            m = _REF_RE.match(line)
            if not m:
                continue
            f = line.split("\t")
            word = re.match(r"(.+?) \((.*)\)\s*$", f[1].strip())
            form, tr = (word.group(1), word.group(2)) if word else (f[1].strip(), "")
            strongs = re.findall(r"G\d{4}[A-Za-z]?", f[3].split("=")[0])
            if not strongs:
                continue
            alts = {s[:5] for s in re.findall(r"G\d{4}", f[12] if len(f) > 12 else "")}
            in_kjv = "k" in m.group(4).lower()
            for d in strongs:
                verses[(m.group(1), int(m.group(2)), int(m.group(3)))].append(
                    {"d": d.upper(), "form": _GREEK_PUNCT.sub("", form).strip(), "tr": tr.strip(),
                     "alts": alts, "kjv": in_kjv}
                )

    for name in ("tahot1.txt", "tahot2.txt", "tahot3.txt", "tahot4.txt"):
        for line in (CACHE / name).read_text(encoding="utf-8").splitlines():
            m = _REF_RE.match(line)
            if not m:
                continue
            f = line.split("\t")
            if len(f) < 5:
                continue
            heb, tr, tags = f[1].split("/"), f[2].split("/"), f[4].split("/")
            alts = {s[:5] for s in re.findall(r"H\d{4}", (f[9] if len(f) > 9 else ""))}
            roots = []
            for i, tag in enumerate(tags):
                found = re.search(r"H\d{4}[A-Za-z]?", tag)
                # H9xxx are prefixes, suffixes and punctuation, not words of their own.
                if found and found.group(0)[1] != "9":
                    roots.append((i, found.group(0)))
            # The whole word as written (prefixes and endings included), so the
            # pronunciation stays correct; the dictionary gives the bare word.
            whole, sound = _hebrew("".join(heb)), "".join(tr).strip()
            for _, d in roots:
                verses[(m.group(1), int(m.group(2)), int(m.group(3)))].append(
                    {"d": d[:5] + d[5:].upper(), "form": whole, "tr": sound, "alts": alts, "kjv": True}
                )
    return verses


# -------------------------------------------------------------- King James

_SKIP_LINE = re.compile(r"^\\(id|ide|h|toc\d|mt\d?|ms\d?|s\d?|r|d|cl|cp|rem|sp|qa)\b")
_WORD_RE = re.compile(r'\\\+?w ([^|\\]+)\|[^\\]*?strong="([^"]*)"[^\\]*\\\+?w\*')


def _plain(text: str) -> str:
    text = re.sub(r"\\\+?[a-z]+\d?\*", "", text)
    text = re.sub(r"\\\+?[a-z]+\d? ?", "", text)
    return text.replace("¶", "")


def load_kjv(usfm_code: str, archive: zipfile.ZipFile) -> dict[int, dict[int, list]]:
    """chapter -> verse -> pieces; a piece is plain text or (english, strong)."""
    name = next(n for n in archive.namelist() if usfm_code in n and n.endswith(".usfm"))
    chapters: dict[int, dict[int, str]] = collections.defaultdict(dict)
    chapter = verse = 0
    for raw in archive.read(name).decode("utf-8-sig").splitlines():
        line = raw.strip()
        if line.startswith("\\c "):
            chapter, verse = int(line.split()[1]), 0
            continue
        if not line or _SKIP_LINE.match(line):
            continue
        line = re.sub(r"\\f .*?\\f\*|\\x .*?\\x\*", "", line)
        m = re.match(r"\\v (\d+)\s*(.*)", line)
        if m:
            verse = int(m.group(1))
            chapters[chapter][verse] = m.group(2)
        elif verse:
            chapters[chapter][verse] += " " + line
    out: dict[int, dict[int, list]] = {}
    for ch, verses in chapters.items():
        out[ch] = {}
        for v, body in verses.items():
            pieces: list = []
            pos = 0
            for w in _WORD_RE.finditer(body):
                pieces.append(_plain(body[pos:w.start()]))
                strongs = re.findall(r"[GH]\d{4}", w.group(2))
                pieces.append((w.group(1).strip(), strongs) if strongs else w.group(1))
                pos = w.end()
            pieces.append(_plain(body[pos:]))
            # Tidy spacing in the plain text between words.
            tidy: list = []
            for piece in pieces:
                if isinstance(piece, str):
                    piece = re.sub(r"\s+", " ", piece)
                    if piece:
                        if tidy and isinstance(tidy[-1], str):
                            tidy[-1] = re.sub(r"\s+", " ", tidy[-1] + piece)
                        else:
                            tidy.append(piece)
                else:
                    tidy.append(piece)
            if tidy and isinstance(tidy[0], str):
                tidy[0] = tidy[0].lstrip()
            if tidy and isinstance(tidy[-1], str):
                tidy[-1] = tidy[-1].rstrip()
            out[ch][v] = [p for p in tidy if p != ""]
    return out


# ------------------------------------------------------------------- build

def build() -> None:
    fetch_sources()
    greek, greek_related = load_lexicon("tbesg.txt")
    hebrew, hebrew_related = load_lexicon("tbesh.txt")
    lexicon = {**greek, **hebrew}
    related = {**greek_related, **hebrew_related}
    by_base: dict[str, list[str]] = collections.defaultdict(list)
    for key in lexicon:
        by_base[key[:5]].append(key)

    def lex_key(d: str) -> str:
        if d in lexicon:
            return d
        options = by_base.get(d[:5])
        return options[0] if options else ""

    originals = load_originals()
    archive = zipfile.ZipFile(CACHE / "kjv.zip")
    (OUT / "books").mkdir(parents=True, exist_ok=True)

    index = []
    search_text = []  # plain verse text, for searching by words
    stats = collections.Counter()
    for number, (usfm, code, name) in enumerate(BOOKS):
        kjv = load_kjv(usfm, archive)
        words: list[list[str]] = []          # [lexicon key, form, transliteration]
        word_index: dict[tuple, int] = {}
        chapters_out: dict[str, dict[str, list]] = {}
        for ch in sorted(kjv):
            chapters_out[str(ch)] = {}
            for v in sorted(kjv[ch]):
                candidates = originals.get((code, ch, v), [])
                if not candidates:
                    stats["verses_without_original"] += 1
                    print(f"  no original text lined up for {name} {ch}:{v}")
                used: collections.Counter = collections.Counter()
                verse_out: list = []
                for piece in kjv[ch][v]:
                    if isinstance(piece, str):
                        verse_out.append(piece)
                        continue
                    english, strongs = piece
                    refs: list = []
                    for s in strongs:
                        stats["tagged"] += 1
                        hits = [c for c in candidates if c["d"][:5] == s]
                        how = "same number"
                        if not hits:
                            hits = [c for c in candidates if s in c["alts"]]
                            how = "alternative number"
                        if not hits:
                            hits = [c for c in candidates if c["d"][:5] in related.get(s, ())]
                            how = "filed under another number"
                        if hits:
                            preferred = [c for c in hits if c["kjv"]] or hits
                            pick = preferred[min(used[s], len(preferred) - 1)]
                            used[s] += 1
                            key = (lex_key(pick["d"]), pick["form"], pick["tr"])
                            if key not in word_index:
                                word_index[key] = len(words)
                                words.append(list(key))
                            refs.append(word_index[key])
                            stats["exact: " + how] += 1
                        elif lex_key(s):
                            refs.append(lex_key(s))  # dictionary form only
                            stats["dictionary only"] += 1
                        else:
                            stats["unknown number"] += 1
                    verse_out.append([english, *refs] if refs else english)
                chapters_out[str(ch)][str(v)] = verse_out
        data = {"code": code, "name": name, "words": words, "chapters": chapters_out}
        (OUT / "books" / f"{code}.json").write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
        )
        search_text.append({
            "code": code,
            "chapters": [
                ["".join(p if isinstance(p, str) else p[0] for p in chapters_out[str(ch)][str(v)])
                 for v in sorted(kjv[ch])]
                for ch in sorted(kjv)
            ],
        })
        index.append({
            "code": code, "name": name, "lang": "Hebrew" if number < OT_COUNT else "Greek",
            "verses": [max(kjv[ch]) for ch in sorted(kjv)],
        })

    for filename, entries in (("lex-greek.json", greek), ("lex-hebrew.json", hebrew)):
        (OUT / filename).write_text(
            json.dumps(entries, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
        )
    (OUT / "kjv-text.json").write_text(
        json.dumps({"books": search_text}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (OUT / "index.json").write_text(
        json.dumps({"books": index}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    tagged = stats["tagged"]
    print(f"\nbooks: {len(index)}   tagged English words: {tagged}")
    for key, count in sorted(stats.items(), key=lambda kv: -kv[1]):
        if key != "tagged":
            print(f"  {key:32} {count:8}  {100 * count / tagged:5.1f}%")
    total = sum(p.stat().st_size for p in OUT.rglob("*.json"))
    print(f"output: {total / 1e6:.1f} MB in {sum(1 for _ in OUT.rglob('*.json'))} files")


if __name__ == "__main__":
    sys.exit(build())
