import { watchNote, wordsFromNote } from "./note.js?v=12";
import { keepFitted, renderSlide } from "./slide.js?v=12";
import { warmUp } from "./data.js?v=12";

const slide = document.getElementById("slide");
let latest = 0;

async function show(note) {
  const turn = ++latest;
  let words = [];
  try {
    words = await wordsFromNote(note);
  } catch {
    words = []; // if the data cannot be read, show nothing rather than something wrong
  }
  if (turn === latest) renderSlide(slide, words); // a newer note may have arrived meanwhile
}

warmUp();
renderSlide(slide, []);
keepFitted(slide);
watchNote(show);
