// Saved slides: kept in this browser on this computer, to reuse another day.
// A saved slide holds positions only (verse, word number, picked lines), like the note.

const KEY = "wordLookup.savedSlides";

/** Newest first. */
export function listSlides() {
  try {
    const slides = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(slides) ? slides : [];
  } catch {
    return [];
  }
}

function store(slides) {
  localStorage.setItem(KEY, JSON.stringify(slides));
}

export function saveSlide(name, words) {
  const slide = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name, savedAt: Date.now(), words };
  store([slide, ...listSlides()]);
  return slide;
}

export function deleteSlide(id) {
  store(listSlides().filter((slide) => slide.id !== id));
}
