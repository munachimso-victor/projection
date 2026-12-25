// The "now showing" note: which words are on the projector. It holds positions
// only (verse, word number, picked lines), never Bible text; each page looks the
// words up in its own copy of the data.
//
// note = { words: [{ ref: {book, chapter, verse}, wordIndex, choice, picks }], updatedAt }
// picks = [{ line }] for a whole definition line, or [{ line, start, end }] for part of one.

import { DATABASE_URL } from "../config.js?v=12";
import { getVerse } from "./data.js?v=12";

const CHANNEL = "word-lookup";
const STORAGE_KEY = "wordLookup.note";

export function definitionLines(entry) {
  return entry.full.split("\n");
}

/** The words a pick puts on screen. */
export function pickText(entry, pick) {
  const line = definitionLines(entry)[pick.line] ?? "";
  return pick.start === undefined ? line : line.slice(pick.start, pick.end);
}

/** One word of a loaded verse, as the slide shows it; null if it is not there. */
export function wordData(verse, item) {
  const piece = verse.pieces.find((p) => p.index === item.wordIndex);
  if (!piece) return null;
  const entry = piece.entries[Math.min(item.choice ?? 0, piece.entries.length - 1)];
  return {
    ref: `${verse.label} (KJV)`,
    english: piece.text,
    form: entry.form,
    sound: entry.sound,
    rtl: entry.rtl,
    lemma: entry.exact ? entry.lemma : "",
    lemmaSound: entry.lemmaSound,
    short: entry.short,
    lines: (item.picks ?? []).map((pick) => pickText(entry, pick)),
    meta: `${entry.language} · Strong's ${entry.strong}`,
  };
}

/** Everything a note puts on the slide, looked up from the data. */
export async function wordsFromNote(note) {
  const words = [];
  for (const item of note?.words ?? []) {
    const data = wordData(await getVerse(item.ref), item);
    if (data) words.push(data);
  }
  return words;
}

// ---- Carrying the note between pages. Two links are used together:
//  - same browser, same computer: instant, and works with no internet;
//  - the online database: reaches other devices and OBS's own browser.
// Each note carries the time it was made; the newest one wins.

const channel = "BroadcastChannel" in window ? new BroadcastChannel(CHANNEL) : null;
const base = DATABASE_URL.trim().replace(/\/+$/, "");

export const onlineLinkSetUp = Boolean(base);

function clean(note) {
  // The database leaves out empty lists, so put them back.
  return { updatedAt: note?.updatedAt ?? 0, words: (note?.words ?? []).map((w) => ({ ...w, picks: w.picks ?? [] })) };
}

function readLocal() {
  try {
    return clean(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return clean(null);
  }
}

async function readOnline(timeoutMs = 4000) {
  const res = await fetch(`${base}/screen/note.json`, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  if (!res.ok) throw new Error(`database answered ${res.status}`);
  return clean(await res.json());
}

/** What is on the screens right now: the newer of this browser's copy and the online one. */
export async function currentNote() {
  const local = readLocal();
  if (!base) return local;
  try {
    const online = await readOnline();
    return online.updatedAt > local.updatedAt ? online : local;
  } catch {
    return local;
  }
}

/**
 * Send a note to every screen. Pages in this browser get it at once.
 * Resolves to how the online link went:
 *   "off" (not set up), "no-passcode", "sent", "wrong-passcode" or "no-internet".
 */
export async function publishNote(note, passcode) {
  const text = JSON.stringify(note);
  try {
    localStorage.setItem(STORAGE_KEY, text);
  } catch {
    // Storage can be unavailable (private windows); the live channel still works.
  }
  channel?.postMessage(text);

  if (!base) return "off";
  if (!passcode) return "no-passcode";
  try {
    // The database's rules accept the write only when the passcode is right.
    const res = await fetch(`${base}/screen.json?print=silent`, {
      method: "PUT",
      body: JSON.stringify({ pass: passcode, note }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) return "sent";
    return res.status === 401 || res.status === 403 ? "wrong-passcode" : "no-internet";
  } catch {
    return "no-internet";
  }
}

/** Calls onNote with the current note now, and again whenever a newer one arrives. */
export function watchNote(onNote) {
  let shownAt = -1;
  const offer = (note) => {
    const next = clean(note);
    if (next.updatedAt < shownAt) return; // older than what is showing
    shownAt = next.updatedAt;
    onNote(next);
  };
  const offerText = (text) => {
    try {
      offer(text ? JSON.parse(text) : null);
    } catch {
      // ignore a note that cannot be read
    }
  };

  channel?.addEventListener("message", (event) => offerText(event.data));
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) offerText(event.newValue);
  });
  offer(readLocal());

  if (base) {
    // A standing connection: the database pushes each change. The browser
    // reconnects by itself after a drop and is then sent the current note again.
    const stream = new EventSource(`${base}/screen/note.json`);
    const onChange = (event) => {
      let change;
      try {
        change = JSON.parse(event.data);
      } catch {
        return;
      }
      if (event.type === "put" && change?.path === "/") offer(change.data);
      else readOnline().then(offer).catch(() => {}); // a partial change: fetch the whole note
    };
    stream.addEventListener("put", onChange);
    stream.addEventListener("patch", onChange);
  }
}
