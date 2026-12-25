// The projected slide: draws one word and sizes the text to fill the space.
// Used by the operator's preview and (next step) by the projector page.

function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function wordBlock(data) {
  const block = el("div", "slide-word");
  block.append(el("div", "slide-ref", data.ref), el("div", "slide-english", data.english));

  const original = el("div", "slide-original", data.form);
  original.dir = data.rtl ? "rtl" : "ltr";
  block.append(original);
  if (data.sound) block.append(el("div", "slide-sound", data.sound));

  if (data.lemma && data.lemma !== data.form) {
    const from = el("div", "slide-lemma");
    const word = el("span", "slide-lemma-word", data.lemma);
    word.dir = data.rtl ? "rtl" : "ltr";
    from.append("from ", word, data.lemmaSound ? ` (${data.lemmaSound})` : "");
    block.append(from);
  }

  if (data.short) block.append(el("div", "slide-short", data.short));
  if (data.lines?.length) {
    const list = el("ul", "slide-lines");
    for (const line of data.lines) list.append(el("li", "", line));
    block.append(list);
  }
  block.append(el("div", "slide-meta", data.meta));
  return block;
}

/**
 * Draw one or more words on a slide element.
 * words: [{ ref, english, form, sound, rtl, lemma, lemmaSound, short, lines: [text], meta }]
 * An empty list blanks the slide (it becomes see-through).
 */
export function renderSlide(slide, words) {
  slide.classList.add("slide");
  slide.classList.toggle("slide-empty", !words?.length);
  slide.replaceChildren();
  if (!words?.length) return;
  const content = el("div", "slide-content");
  content.style.setProperty("--words", words.length);
  for (const word of words) content.append(wordBlock(word));
  slide.append(content);
  fitSlide(slide);
}

/**
 * Make the text as large as fits the slide: fill the space, shrink when there is
 * more to show. Several words are tried side by side, stacked, and two to a row; the arrangement
 * that allows the larger text wins.
 */
export function fitSlide(slide) {
  const content = slide.querySelector(".slide-content");
  if (!content) return;
  const style = getComputedStyle(slide);
  const roomW = slide.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const roomH = slide.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  if (roomW <= 0 || roomH <= 0) return;

  const fits = (size) => {
    content.style.fontSize = `${size}px`;
    if (content.offsetHeight > roomH || content.scrollWidth > roomW + 1) return false;
    // No word may spill out of its own share of the slide.
    // (Hebrew runs right to left, so the original word is measured on its own.)
    const spills = (node) => node.scrollWidth > node.clientWidth + 1;
    return ![...content.children].some(spills) && ![...content.querySelectorAll(".slide-original")].some(spills);
  };
  const largest = () => {
    let low = 2;
    let high = roomH / 2;
    for (let i = 0; i < 14; i += 1) {
      const mid = (low + high) / 2;
      if (fits(mid)) low = mid;
      else high = mid;
    }
    return Math.floor(low * 10) / 10;
  };

  const count = content.children.length;
  const layouts = count > 2 ? ["columns", "rows", "pairs"] : count > 1 ? ["columns", "rows"] : ["single"];
  let best = { layout: layouts[0], size: 0 };
  for (const layout of layouts) {
    content.dataset.layout = layout;
    const size = largest();
    if (size > best.size) best = { layout, size };
  }
  content.dataset.layout = best.layout;
  content.style.fontSize = `${best.size}px`;
}

/** Keep a slide fitted when its box changes size or the fonts finish loading. */
export function keepFitted(slide) {
  new ResizeObserver(() => fitSlide(slide)).observe(slide);
  document.fonts?.ready.then(() => fitSlide(slide));
  // The Hebrew and Greek fonts load on first use, after the first draw.
  document.fonts?.addEventListener("loadingdone", () => fitSlide(slide));
}
