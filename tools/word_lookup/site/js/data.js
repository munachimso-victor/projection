// Bible data: loading, reference parsing and word lookup. No network calls
// other than the app's own data files.

const DATA = "data/";
let indexPromise = null;
const bookCache = new Map();
const lexCache = new Map();

async function getJson(path) {
  const res = await fetch(DATA + path);
  if (!res.ok) throw new Error(`Could not load ${path}`);
  return res.json();
}

export function loadIndex() {
  indexPromise ??= getJson("index.json").then((data) => data.books);
  return indexPromise;
}

function loadBook(code) {
  if (!bookCache.has(code)) bookCache.set(code, getJson(`books/${code}.json`));
  return bookCache.get(code);
}

function loadLexicon(letter) {
  const file = letter === "G" ? "lex-greek.json" : "lex-hebrew.json";
  if (!lexCache.has(file)) lexCache.set(file, getJson(file));
  return lexCache.get(file);
}

/** Start loading the dictionaries and the search text so the first use is instant. */
export function warmUp() {
  loadSearchText().catch(() => {});
  loadLexicon("G").catch(() => {});
  loadLexicon("H").catch(() => {});
}

// ---------------------------------------------------------------- references

// Short forms people type. Full names and their beginnings work without being listed.
const ALIASES = {
  gn: "Gen", ex: "Exo", lv: "Lev", nm: "Num", nu: "Num", dt: "Deu",
  jsh: "Jos", josh: "Jos", jdg: "Jdg", judg: "Jdg", jg: "Jdg", ru: "Rut", rth: "Rut",
  "1sm": "1Sa", "2sm": "2Sa", "1kgs": "1Ki", "2kgs": "2Ki", "1kg": "1Ki", "2kg": "2Ki",
  "1chr": "1Ch", "2chr": "2Ch", ezr: "Ezr", ne: "Neh", es: "Est", jb: "Job",
  ps: "Psa", psa: "Psa", psalm: "Psa", psalms: "Psa", pss: "Psa", pr: "Pro", prv: "Pro",
  ec: "Ecc", eccl: "Ecc", qoh: "Ecc", song: "Sng", sos: "Sng", sng: "Sng", ss: "Sng",
  songofsongs: "Sng", canticles: "Sng", is: "Isa", jr: "Jer", la: "Lam",
  ezk: "Ezk", eze: "Ezk", ezek: "Ezk", dn: "Dan", hs: "Hos", jl: "Jol", jol: "Jol",
  am: "Amo", ob: "Oba", jnh: "Jon", jon: "Jon", mc: "Mic", na: "Nam", nah: "Nam",
  hb: "Hab", zp: "Zep", zeph: "Zep", hg: "Hag", zc: "Zec", zech: "Zec", ml: "Mal",
  mt: "Mat", matt: "Mat", mk: "Mrk", mrk: "Mrk", mr: "Mrk", lk: "Luk", lu: "Luk",
  jn: "Jhn", jhn: "Jhn", joh: "Jhn", jo: "Jhn", ac: "Act", rm: "Rom", ro: "Rom",
  "1co": "1Co", "2co": "2Co", ga: "Gal", ep: "Eph", php: "Php", phil: "Php", pp: "Php",
  phm: "Phm", philem: "Phm", phlm: "Phm", cl: "Col", "1th": "1Th", "2th": "2Th",
  "1ti": "1Ti", "2ti": "2Ti", "1tm": "1Ti", "2tm": "2Ti", ti: "Tit", hbr: "Heb",
  jas: "Jas", jms: "Jas", jm: "Jas", "1pt": "1Pe", "2pt": "2Pe", "1pe": "1Pe", "2pe": "2Pe",
  "1jn": "1Jn", "2jn": "2Jn", "3jn": "3Jn", "1jo": "1Jn", "2jo": "2Jn", "3jo": "3Jn",
  "1jhn": "1Jn", "2jhn": "2Jn", "3jhn": "3Jn", jd: "Jud", jud: "Jud", jude: "Jud",
  rv: "Rev", re: "Rev", revelations: "Rev", apocalypse: "Rev",
};
const ORDINALS = { i: "1", ii: "2", iii: "3", "1st": "1", "2nd": "2", "3rd": "3", first: "1", second: "2", third: "3" };

function findBook(key, books) {
  if (ALIASES[key]) return books.find((b) => b.code === ALIASES[key]);
  const names = books.map((b) => [b, b.name.toLowerCase().replace(/\s+/g, "")]);
  return (
    names.find(([, n]) => n === key)?.[0] ??
    names.find(([b]) => b.code.toLowerCase() === key)?.[0] ??
    names.find(([, n]) => n.startsWith(key))?.[0] ??
    null
  );
}

/**
 * "John 3:16", "jn 3 16", "1 cor 13:4", "Psalm 23:1" -> { book, chapter, verse }.
 * Throws an Error with a plain message when it cannot be understood.
 */
export async function parseReference(text) {
  const books = await loadIndex();
  let s = text.toLowerCase().trim().replace(/[.,;:_\-–—]+/g, " ");
  s = s.replace(/^([1-3])\s*(?=[a-z])/, "$1 ").replace(/([a-z])(\d)/g, "$1 $2").replace(/(\d)([a-z])/g, "$1 $2");
  const parts = s.split(/\s+/).filter(Boolean);
  if (!parts.length) throw new Error("Type a verse, for example John 3:16.");

  let prefix = "";
  if (ORDINALS[parts[0]] && parts.length > 1 && /^[a-z]/.test(parts[1])) prefix = ORDINALS[parts.shift()];
  else if (/^[1-3]$/.test(parts[0]) && parts.length > 1 && /^[a-z]/.test(parts[1])) prefix = parts.shift();

  const words = [];
  while (parts.length && /^[a-z]+$/.test(parts[0])) words.push(parts.shift());
  if (!words.length) throw new Error("Start with the book name, for example John 3:16.");
  const book = findBook(prefix + words.join(""), books);
  if (!book) {
    const name = text.trim().replace(/\s*\d.*$/, "");
    throw new Error(
      name
        ? `I don't know the book "${name}".`
        : "Nothing found. Type a verse like John 3:16, or words from the verse (write numbers as words: three, not 3)."
    );
  }

  const numbers = parts.filter((p) => /^\d+$/.test(p)).map(Number);
  let chapter;
  let verse;
  if (book.verses.length === 1) {
    // One-chapter books: "Jude 3" means verse 3.
    chapter = 1;
    verse = numbers.length >= 2 ? numbers[1] : numbers[0] ?? 1;
  } else {
    chapter = numbers[0] ?? 1;
    verse = numbers[1] ?? 1;
  }
  if (chapter < 1 || chapter > book.verses.length) {
    throw new Error(`${book.name} has ${book.verses.length} chapter${book.verses.length === 1 ? "" : "s"}.`);
  }
  if (verse < 1 || verse > book.verses[chapter - 1]) {
    throw new Error(`${book.name} ${chapter} has ${book.verses[chapter - 1]} verses.`);
  }
  return { book: book.code, chapter, verse };
}

/** The verse before (-1) or after (+1), crossing chapters and books. Null at either end of the Bible. */
export async function stepReference(ref, direction) {
  const books = await loadIndex();
  let b = books.findIndex((x) => x.code === ref.book);
  let { chapter, verse } = ref;
  verse += direction;
  if (verse < 1) {
    chapter -= 1;
    if (chapter < 1) {
      b -= 1;
      if (b < 0) return null;
      chapter = books[b].verses.length;
    }
    verse = books[b].verses[chapter - 1];
  } else if (verse > books[b].verses[chapter - 1]) {
    chapter += 1;
    verse = 1;
    if (chapter > books[b].verses.length) {
      b += 1;
      if (b >= books.length) return null;
      chapter = 1;
    }
  }
  return { book: books[b].code, chapter, verse };
}

export async function referenceLabel(ref) {
  const books = await loadIndex();
  const book = books.find((b) => b.code === ref.book);
  return book.verses.length === 1 ? `${book.name} ${ref.verse}` : `${book.name} ${ref.chapter}:${ref.verse}`;
}

// --------------------------------------------------------------------- words

/** "G0025" -> "G25", "H7225G" -> "H7225" */
export function strongLabel(key) {
  const m = /^([GH])0*(\d+)/.exec(key);
  return m ? m[1] + m[2] : key;
}

function makeEntry(key, lex, form, sound) {
  const [lemma, lemmaSound, short, full, flag] = lex[key] ?? ["", "", "", ""];
  const greek = key[0] === "G";
  return {
    key,
    strong: strongLabel(key),
    language: greek ? "Greek" : flag === "A" ? "Aramaic" : "Hebrew",
    rtl: !greek,
    // The word exactly as written in this verse; missing when only the dictionary form is known.
    form: form || lemma,
    sound: form ? sound : lemmaSound,
    exact: Boolean(form),
    lemma,
    lemmaSound,
    short,
    full: full || short,
  };
}

/**
 * A verse ready to show: { ref, label, pieces }.
 * A piece is { text } (plain) or { text, index, entries: [entry, ...] } (clickable).
 */
export async function getVerse(ref) {
  const book = await loadBook(ref.book);
  const raw = book.chapters[ref.chapter]?.[ref.verse];
  if (!raw) throw new Error("That verse is not in the King James text.");
  const letters = new Set();
  for (const piece of raw) {
    if (Array.isArray(piece)) {
      for (const r of piece.slice(1)) letters.add((typeof r === "number" ? book.words[r][0] : r)[0]);
    }
  }
  const lex = {};
  for (const letter of letters) Object.assign(lex, await loadLexicon(letter));

  let index = 0;
  const pieces = raw.map((piece) => {
    if (!Array.isArray(piece)) return { text: piece };
    const entries = piece.slice(1).map((r) => {
      if (typeof r === "number") {
        const [key, form, sound] = book.words[r];
        return makeEntry(key, lex, form, sound);
      }
      return makeEntry(r, lex, "", "");
    });
    return { text: piece[0], index: index++, entries };
  });
  return { ref, label: await referenceLabel(ref), pieces };
}

// -------------------------------------------------------------------- search

let searchPromise = null;

function normalise(text) {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

function loadSearchText() {
  searchPromise ??= Promise.all([getJson("kjv-text.json"), loadIndex()]).then(([data, books]) => {
    const verses = [];
    data.books.forEach((book, b) => {
      const single = books[b].verses.length === 1;
      book.chapters.forEach((chapter, c) => {
        chapter.forEach((text, v) => {
          verses.push({
            ref: { book: book.code, chapter: c + 1, verse: v + 1 },
            label: single ? `${books[b].name} ${v + 1}` : `${books[b].name} ${c + 1}:${v + 1}`,
            text,
            // Padded with spaces so " word" finds a word start and " word " a whole word.
            plain: ` ${normalise(text)} `,
          });
        });
      });
    });
    return verses;
  });
  return searchPromise;
}

/**
 * Verses containing every typed word (a typed word also matches the start of a
 * longer one: "love" finds "loved" and "loveth"). Best matches first:
 * the exact phrase, then the words in order, then whole words, then the rest.
 * Returns { total, results: [{ ref, label, text, words }] }.
 */
export async function searchVerses(query, limit = 60) {
  const verses = await loadSearchText();
  const words = normalise(query).split(" ").filter(Boolean);
  if (!words.length) return { total: 0, results: [], words };
  const phrase = ` ${words.join(" ")}`;
  const starts = words.map((w) => ` ${w}`);
  const wholes = words.map((w) => ` ${w} `);
  const buckets = [[], [], [], []];
  for (const verse of verses) {
    const p = verse.plain;
    if (!starts.every((w) => p.includes(w))) continue;
    if (p.includes(`${phrase} `)) buckets[0].push(verse);
    else if (p.includes(phrase)) buckets[1].push(verse);
    else if (wholes.every((w) => p.includes(w))) buckets[2].push(verse);
    else buckets[3].push(verse);
  }
  const all = buckets.flat();
  return { total: all.length, results: all.slice(0, limit), words };
}
