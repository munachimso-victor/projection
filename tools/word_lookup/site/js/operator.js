import { getVerse, parseReference, searchVerses, stepReference, warmUp } from "./data.js?v=12";
import { currentNote, definitionLines, pickText, publishNote, wordData } from "./note.js?v=12";
import { deleteSlide, listSlides, saveSlide } from "./saved.js?v=12";
import { keepFitted, renderSlide } from "./slide.js?v=12";

const $ = (id) => document.getElementById(id);
const LAST_REF_KEY = "wordLookup.lastRef";

const state = {
  verse: null,      // result of getVerse
  wordIndex: null,  // selected clickable word
  choice: 0,        // which original word, when an English word has more than one
  picks: [],        // definition lines on screen: { line } or { line, start, end } for part of a line
  kept: [],         // words kept on screen while another is added: { ref, label, wordIndex, choice, picks, data }
};

function setStatus(message, kind = "") {
  const el = $("ref-status");
  el.textContent = message;
  el.className = `status ${kind}`.trim();
}

function selectedPiece() {
  return state.verse?.pieces.find((p) => p.index === state.wordIndex) ?? null;
}

function selectedEntry() {
  const piece = selectedPiece();
  return piece ? piece.entries[Math.min(state.choice, piece.entries.length - 1)] : null;
}

function renderVerse() {
  const box = $("verse");
  box.replaceChildren();
  $("verse-label").textContent = state.verse ? `${state.verse.label} (KJV)` : "";
  $("verse-hint").classList.toggle("hidden", !state.verse);
  if (!state.verse) return;
  for (const piece of state.verse.pieces) {
    if (piece.entries) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "word";
      btn.textContent = piece.text;
      btn.dataset.index = piece.index;
      if (piece.index === state.wordIndex) btn.classList.add("selected");
      else if (state.kept.some((k) => sameRef(k.ref, state.verse.ref) && k.wordIndex === piece.index)) btn.classList.add("kept");
      btn.addEventListener("click", () => selectWord(piece.index));
      box.append(btn);
    } else {
      box.append(document.createTextNode(piece.text));
    }
  }
}

function renderEntry() {
  const piece = selectedPiece();
  const entry = selectedEntry();
  $("entry").classList.toggle("hidden", !entry);
  if (!entry) return;

  const choices = $("entry-choices");
  choices.replaceChildren();
  choices.classList.toggle("hidden", piece.entries.length < 2);
  piece.entries.forEach((e, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = `${e.form} · ${e.strong}`;
    btn.className = i === state.choice ? "active" : "";
    btn.addEventListener("click", () => {
      state.choice = i;
      state.picks = [];
      render();
    });
    choices.append(btn);
  });

  const form = $("entry-form");
  form.textContent = entry.form;
  form.dir = entry.rtl ? "rtl" : "ltr";
  form.lang = entry.rtl ? "he" : "grc";
  $("entry-sound").textContent = entry.sound;
  $("entry-short").textContent = entry.short;
  $("entry-meta").textContent = `${entry.language} · Strong's ${entry.strong}`;
  $("entry-lemma").textContent = entry.exact
    ? entry.lemma && entry.lemma !== entry.form
      ? `Dictionary form: ${entry.lemma} (${entry.lemmaSound})`
      : ""
    : "This is the dictionary form. The exact spelling in this verse is not in the data.";
  renderDefinition(entry);
}

function renderDefinition(entry) {
  const box = $("entry-full");
  box.replaceChildren();
  definitionLines(entry).forEach((text, i) => {
    const row = document.createElement("div");
    row.className = "def-line";
    row.dataset.line = i;
    row.setAttribute("role", "button");
    row.tabIndex = 0;
    const whole = state.picks.some((p) => p.line === i && p.start === undefined);
    const part = state.picks.some((p) => p.line === i && p.start !== undefined);
    if (whole) row.classList.add("picked");
    else if (part) row.classList.add("part-picked");
    row.textContent = text;
    const toggle = () => {
      // Dragging to highlight words also ends in a click; leave that alone.
      if (!window.getSelection().isCollapsed) return;
      const at = state.picks.findIndex((p) => p.line === i && p.start === undefined);
      if (at >= 0) state.picks.splice(at, 1);
      else state.picks.push({ line: i });
      render();
    };
    row.addEventListener("click", toggle);
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggle();
      }
    });
    box.append(row);
  });
  $("btn-clear-picks").disabled = !state.picks.length;
}

function addSelection() {
  const sel = window.getSelection();
  const row = sel.isCollapsed ? null : sel.anchorNode?.parentElement?.closest(".def-line");
  if (!row || row !== sel.focusNode?.parentElement?.closest(".def-line")) {
    setStatus("Highlight some words inside one line of the definition first.", "error");
    return;
  }
  const start = Math.min(sel.anchorOffset, sel.focusOffset);
  const end = Math.max(sel.anchorOffset, sel.focusOffset);
  if (!row.textContent.slice(start, end).trim()) return;
  state.picks.push({ line: Number(row.dataset.line), start, end });
  sel.removeAllRanges();
  setStatus("");
  render();
}

const MAX_WORDS = 4;

function sameRef(a, b) {
  return a.book === b.book && a.chapter === b.chapter && a.verse === b.verse;
}

/** The word being worked on, as a note item; null when none is selected. */
function currentItem() {
  if (!state.verse || state.wordIndex === null) return null;
  return { ref: state.verse.ref, wordIndex: state.wordIndex, choice: state.choice, picks: state.picks };
}

/** The word being worked on, as the slide shows it; null when none is selected. */
function currentWordData() {
  const item = currentItem();
  return item ? wordData(state.verse, item) : null;
}

/** Every word the projector shows right now: the kept ones, then the current one. */
function slideData() {
  const current = currentWordData();
  return [...state.kept.map((k) => k.data), ...(current ? [current] : [])];
}

function renderOnScreen() {
  const list = $("on-screen");
  list.replaceChildren();
  const row = (data, note, onRemove) => {
    const item = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = `${data.english} · ${data.ref.replace(" (KJV)", "")}${note}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.addEventListener("click", onRemove);
    item.append(text, remove);
    list.append(item);
  };
  state.kept.forEach((k, i) => row(k.data, "", () => { state.kept.splice(i, 1); render(); }));
  const current = currentWordData();
  if (current) row(current, state.kept.length ? " (working on this one)" : "", () => { state.wordIndex = null; state.picks = []; render(); });
}

const PASSCODE_KEY = "wordLookup.passcode";
const LINK_TEXT = {
  off: ["This laptop only", "The online link is not set up, so only pages in this browser follow."],
  "no-passcode": ["Enter the passcode", "Until you do, only pages in this browser follow."],
  sent: ["Online: all screens follow", ""],
  "wrong-passcode": ["Wrong passcode", "Screens on other devices are not following. Type the passcode again."],
  "no-internet": ["No internet: this laptop only", "Pages in this browser still follow. Other screens catch up when the internet is back."],
};

let lastSent = "";
let ready = false; // nothing is sent until the page has picked up what is already showing

function showLink(result) {
  const [label, tip] = LINK_TEXT[result];
  const status = $("link-status");
  status.textContent = label;
  status.title = tip;
  status.dataset.state = result;
  const needsPasscode = result === "no-passcode" || result === "wrong-passcode";
  $("passcode").classList.toggle("hidden", !needsPasscode);
  $("btn-passcode").classList.toggle("hidden", !needsPasscode);
}

function noteWords() {
  const current = currentItem();
  return [...state.kept.map(({ ref, wordIndex, choice, picks }) => ({ ref, wordIndex, choice, picks })), ...(current ? [current] : [])];
}

let sendTurn = 0;

/** Tell every screen what to show, whenever it changes (or again, when forced). */
function sendNote(force = false) {
  if (!ready) return;
  const words = noteWords();
  const body = JSON.stringify(words);
  if (body === lastSent && !force) return;
  lastSent = body;
  const turn = ++sendTurn;
  publishNote({ words, updatedAt: Date.now() }, localStorage.getItem(PASSCODE_KEY) ?? "").then((result) => {
    if (turn === sendTurn) showLink(result); // only the latest send decides what the badge says
  });
}

// ------------------------------------------------------------ saved slides

function defaultSlideName() {
  const words = slideData();
  const refs = [...new Set(words.map((w) => w.ref.replace(" (KJV)", "")))];
  return `${words.map((w) => w.english).join(" + ")} · ${refs.join(", ")}`;
}

function renderSaved() {
  const slides = listSlides();
  const list = $("saved-list");
  list.replaceChildren();
  $("saved-empty").classList.toggle("hidden", slides.length > 0);
  for (const slide of slides) {
    const item = document.createElement("li");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "saved-open";
    const name = document.createElement("span");
    name.className = "saved-name";
    name.textContent = slide.name;
    const when = document.createElement("span");
    when.className = "saved-when";
    when.textContent = new Date(slide.savedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
    open.append(name, when);
    open.title = "Put this slide on the screen";
    open.addEventListener("click", () => loadSaved(slide).catch((err) => setStatus(err.message, "error")));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Delete";
    remove.addEventListener("click", () => {
      if (!window.confirm(`Delete the saved slide "${slide.name}"?`)) return;
      deleteSlide(slide.id);
      renderSaved();
    });
    item.append(open, remove);
    list.append(item);
  }
}

function onSaveSlide(event) {
  event.preventDefault();
  const words = noteWords();
  if (!words.length) return;
  const name = $("save-name").value.trim() || defaultSlideName();
  saveSlide(name, words);
  $("save-name").value = "";
  setStatus(`Saved as "${name}".`);
  renderSaved();
}

/** Put a set of words on the screen, with the last one open for changes. */
async function showWords(words) {
  const items = words.map((w) => ({ ...w, picks: [...(w.picks ?? [])] }));
  const last = items.pop();
  const kept = [];
  for (const item of items) {
    const verse = await getVerse(item.ref);
    const data = wordData(verse, item);
    if (data) kept.push({ ...item, label: verse.label, data });
  }
  await showReference(last.ref);
  state.kept = kept;
  state.wordIndex = last.wordIndex;
  state.choice = last.choice ?? 0;
  state.picks = last.picks;
  render();
}

async function loadSaved(slide) {
  await showWords(slide.words);
  setStatus(`Showing the saved slide "${slide.name}".`);
}

function renderPreview() {
  const words = slideData();
  sendNote();
  renderSlide($("preview-slide"), words);
  $("preview-empty").classList.toggle("hidden", words.length > 0);
  $("btn-save").disabled = !words.length;
  $("save-name").placeholder = words.length ? defaultSlideName() : "Name for this slide";
  renderOnScreen();
}

/** Keep the current word on screen and free the page to pick another one. */
function keepWord() {
  const data = currentWordData();
  if (!data) return;
  if (state.kept.length + 1 >= MAX_WORDS) {
    setStatus(`The slide holds up to ${MAX_WORDS} words. Remove one first.`, "error");
    return;
  }
  state.kept.push({
    ref: state.verse.ref, label: state.verse.label, wordIndex: state.wordIndex,
    choice: state.choice, picks: state.picks, data,
  });
  state.wordIndex = null;
  state.choice = 0;
  state.picks = [];
  setStatus("Kept on screen. Now click another word, in this verse or in another one.");
  render();
}

function render() {
  renderVerse();
  renderEntry();
  renderPreview();
  $("btn-prev").disabled = $("btn-next").disabled = !state.verse;
}

function selectWord(index) {
  // Clicking a word that is being kept brings it back for changes, lines and all.
  const at = state.kept.findIndex((k) => sameRef(k.ref, state.verse.ref) && k.wordIndex === index);
  const kept = at >= 0 ? state.kept.splice(at, 1)[0] : null;
  // ...and the word that was being worked on takes its place, so nothing leaves the screen.
  if (kept && state.wordIndex !== null) {
    const data = currentWordData();
    state.kept.splice(at, 0, { ref: state.verse.ref, label: state.verse.label, wordIndex: state.wordIndex, choice: state.choice, picks: state.picks, data });
  }
  state.wordIndex = index;
  state.choice = kept ? kept.choice : 0;
  state.picks = kept ? kept.picks : [];
  setStatus("");
  render();
}

async function showReference(ref) {
  const verse = await getVerse(ref);
  state.verse = verse;
  state.wordIndex = null;
  state.choice = 0;
  state.picks = [];
  $("ref-input").value = verse.label;
  localStorage.setItem(LAST_REF_KEY, verse.label);
  searchSeq += 1;
  hideResults();
  setStatus("");
  render();
}

function hideResults() {
  $("results").classList.add("hidden");
  $("results").replaceChildren();
}

/** Verse text with the typed words marked. */
function highlighted(text, words) {
  const frag = document.createDocumentFragment();
  const pattern = new RegExp(`\\b(${words.map((w) => w.replace(/[^a-z0-9]/g, "")).filter(Boolean).join("|")})`, "gi");
  let pos = 0;
  for (const m of text.matchAll(pattern)) {
    frag.append(text.slice(pos, m.index));
    const mark = document.createElement("mark");
    mark.textContent = m[0];
    frag.append(mark);
    pos = m.index + m[0].length;
  }
  frag.append(text.slice(pos));
  return frag;
}

let searchSeq = 0;

async function runSearch(query) {
  const seq = ++searchSeq;
  const { total, results, words } = await searchVerses(query);
  if (seq !== searchSeq) return 0; // a newer search has started
  const list = $("results");
  list.replaceChildren();
  for (const hit of results) {
    const item = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "result";
    const ref = document.createElement("span");
    ref.className = "result-ref";
    ref.textContent = hit.label;
    const text = document.createElement("span");
    text.className = "result-text";
    text.append(highlighted(hit.text, words));
    btn.append(ref, text);
    btn.addEventListener("click", () => showReference(hit.ref).catch((err) => setStatus(err.message, "error")));
    item.append(btn);
    list.append(item);
  }
  list.classList.toggle("hidden", !results.length);
  if (!total) setStatus("No verse has those words. Check the spelling, or type fewer words.", "error");
  else if (total > results.length) setStatus(`Showing the first ${results.length} of ${total} verses. Add a word to narrow it down.`);
  else setStatus(`${total} verse${total === 1 ? "" : "s"}. Click one to open it.`);
  return total;
}

async function onSubmit(event) {
  event.preventDefault();
  const text = $("ref-input").value.trim();
  try {
    if (!text) throw new Error("Type a verse, for example John 3:16, or some words from it.");
    if (!/\d/.test(text)) {
      await runSearch(text); // words only: search the Bible text
      return;
    }
    let ref;
    try {
      ref = await parseReference(text);
    } catch (err) {
      // Not a reference after all ("3 days and 3 nights"): try it as words.
      if ((await searchVerses(text, 1)).total) {
        await runSearch(text);
        return;
      }
      throw err;
    }
    await showReference(ref);
  } catch (err) {
    hideResults();
    setStatus(err.message, "error");
  }
}

let typingTimer = 0;

/** Search while typing, once it is clearly words and not a reference. */
function onTyping() {
  clearTimeout(typingTimer);
  const text = $("ref-input").value.trim();
  if (/\d/.test(text) || text.replace(/[^a-z]/gi, "").length < 4) {
    searchSeq += 1;
    hideResults();
    return;
  }
  typingTimer = setTimeout(() => runSearch(text).catch(() => {}), 180);
}

async function onStep(direction) {
  if (!state.verse) return;
  try {
    const next = await stepReference(state.verse.ref, direction);
    if (next) await showReference(next);
  } catch (err) {
    setStatus(err.message, "error");
  }
}

function setShape(shape) {
  $("preview").className = `preview ${shape}`;
  renderPreview();
  $("shape-wide").classList.toggle("active", shape === "wide");
  $("shape-square").classList.toggle("active", shape === "square");
}

$("ref-form").addEventListener("submit", onSubmit);
$("ref-input").addEventListener("input", onTyping);
$("btn-prev").addEventListener("click", () => onStep(-1));
$("btn-next").addEventListener("click", () => onStep(1));
$("btn-add-selection").addEventListener("click", addSelection);
$("btn-clear-picks").addEventListener("click", () => { state.picks = []; render(); });
$("btn-clear").addEventListener("click", () => {
  state.kept = [];
  state.wordIndex = null;
  state.picks = [];
  setStatus("");
  render();
});
$("btn-keep").addEventListener("click", keepWord);
$("save-form").addEventListener("submit", onSaveSlide);
$("shape-wide").addEventListener("click", () => setShape("wide"));
$("shape-square").addEventListener("click", () => setShape("square"));

$("link-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const value = $("passcode").value.trim();
  if (!value) return;
  localStorage.setItem(PASSCODE_KEY, value);
  $("passcode").value = "";
  sendNote(true);
});
// When the internet comes back, bring the other screens up to date.
window.addEventListener("online", () => sendNote(true));

warmUp();
keepFitted($("preview-slide"));
renderSaved();
render();

/** Start from what the screens are showing, so reopening this page never blanks them. */
async function start() {
  try {
    const note = await currentNote();
    if (note.words.length) await showWords(note.words);
    else {
      const last = localStorage.getItem(LAST_REF_KEY);
      if (last) await showReference(await parseReference(last));
    }
  } catch {
    // Start empty if the last state cannot be restored.
  }
  ready = true;
  sendNote(true);
}
const started = start();

// For automated checks.
window.wordLookup = { state, started, slideData, showReference, parseReference, selectWord, getVerse, searchVerses };
