const STORAGE_KEY = "lyrics_operator_api_base";
const TRANSLATE_KEY = "lyrics_operator_translate_base";
const LOCAL_IMPORT_KEY = "lyrics_operator_local_import";
const EW_DATA_KEY = "lyrics_operator_ew_data_dir";
const REMOVE_REPEATS_KEY = "lyrics_operator_remove_repeats";

const $ = (id) => document.getElementById(id);

let selectedLink = null;
let lastFetch = null;
let ewImportAvailable = false;
let ewDefaultDataDir = "";
let translatedActive = false;
let inputMode = "search";
/** Last title this app put in the "Check open database" title box (so user edits are never overwritten). */
let titleAutoFill = "";
let lastTitleResults = [];
/** Counts fetches so a slow reply for an earlier click cannot overwrite a later one. */
let fetchSeq = 0;

function initLocalImportFromQuery() {
  const q = new URLSearchParams(location.search).get("localImport");
  if (q) {
    localStorage.setItem(LOCAL_IMPORT_KEY, q.trim().replace(/\/$/, ""));
  }
}

/** Base URL for local import API (desktop or import_server.py). Empty = same origin. */
function localImportBase() {
  const saved = localStorage.getItem(LOCAL_IMPORT_KEY);
  if (saved) return saved.replace(/\/$/, "");
  const host = location.hostname;
  if (host !== "localhost" && host !== "127.0.0.1") return "";
  // Dev: UI on :3001, import on :3000 (serve_ui.py + import_server.py)
  if (location.port && location.port !== "3000") {
    return "http://127.0.0.1:3000";
  }
  return "";
}

function localImportUrl(path) {
  const base = localImportBase();
  return base ? `${base}${path}` : path;
}

/** Native pywebview bridge when running inside the desktop window. */
function desktopApi() {
  if (typeof window === "undefined") return null;
  const api = window.pywebview && window.pywebview.api;
  return api && typeof api.save_text === "function" ? api : null;
}

function isLocalHost() {
  const host = location.hostname;
  return host === "localhost" || host === "127.0.0.1";
}

/** Dev: separate localhost ports. Prod: same-origin paths behind the reverse proxy. */
function defaultApiBase() {
  return isLocalHost() ? "http://localhost:8000" : "/api";
}

function defaultTranslateBase() {
  return isLocalHost() ? "http://localhost:8100" : "/translate";
}

function apiBase() {
  const raw = $("api-base").value.trim().replace(/\/$/, "");
  return raw || defaultApiBase();
}

function saveApiBase() {
  localStorage.setItem(STORAGE_KEY, apiBase());
}

function translateBase() {
  const raw = $("translate-base").value.trim().replace(/\/$/, "");
  return raw || defaultTranslateBase();
}

function saveTranslateBase() {
  localStorage.setItem(TRANSLATE_KEY, translateBase());
}

/** The lyrics currently shown (translated when toggled on), used by copy/download/import. */
function activeLyricsText() {
  if (!lastFetch) return "";
  if (translatedActive && lastFetch.lyrics_translated) return lastFetch.lyrics_translated;
  return baseLyricsText();
}

/** Untranslated lyrics, with repeated sections removed when the checkbox is on. */
function baseLyricsText() {
  if (!lastFetch) return "";
  return pickRepeats(lastFetch);
}

function pickRepeats(item) {
  if ($("remove-repeats").checked && item.lyrics_no_repeats) return item.lyrics_no_repeats;
  return item.lyrics_plain || "";
}

function countLines(text) {
  return text.split("\n").filter((line) => line.trim()).length;
}

function onRemoveRepeatsChange() {
  localStorage.setItem(REMOVE_REPEATS_KEY, $("remove-repeats").checked ? "1" : "0");
  if (lastTitleResults.length) renderTitleResults(lastTitleResults);
  if (!lastFetch) return;
  // A translation belongs to the text it was made from; drop it so the two never mismatch.
  const hadTranslation = Boolean(lastFetch.lyrics_translated);
  lastFetch.lyrics_translated = null;
  translatedActive = false;
  renderLyrics();
  if (hadTranslation) {
    $("fetch-status").textContent = "Lyrics changed. Click Translate again.";
    $("fetch-status").className = "status";
  }
}

function renderLyrics() {
  const out = $("lyrics-output");
  out.textContent = activeLyricsText();
  out.classList.remove("empty");
  const btn = $("btn-translate");
  if (translatedActive) {
    btn.textContent = "Show original";
  } else if (lastFetch?.lyrics_translated) {
    btn.textContent = "Show translation";
  } else {
    btn.textContent = "Translate";
  }
}

function hostLabel(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (host.includes("azlyrics.com")) return { text: "AZLyrics", className: "host-az" };
    if (host === "genius.com") return { text: "Genius", className: "host-genius" };
    return { text: host, className: "" };
  } catch {
    return { text: "link", className: "" };
  }
}

async function checkHealth() {
  const badge = $("health-badge");
  badge.textContent = "…";
  badge.className = "badge badge-muted";
  try {
    const res = await fetch(`${apiBase()}/healthz`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const parts = ["ok"];
    if (data.genius_configured) parts.push("Genius");
    if (data.gemini_configured) parts.push("Gemini");
    badge.textContent = parts.join(" · ");
    badge.className = "badge badge-ok";
    badge.title = `Gemini: ${data.gemini_configured}, Genius: ${data.gemini_configured}`;
  } catch (err) {
    badge.textContent = "offline";
    badge.className = "badge badge-warn";
    badge.title = String(err.message || err);
  }
}

function formatApiError(detail) {
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object") {
    const parts = [detail.message, detail.error, detail.primary_error].filter(Boolean);
    return parts.join(" — ") || JSON.stringify(detail, null, 2);
  }
  return "Request failed";
}

async function apiPost(path, body) {
  const res = await fetch(`${apiBase()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(formatApiError(data.detail ?? data));
  }
  return data;
}

function renderLinks(links) {
  const list = $("links-list");
  list.innerHTML = "";
  if (!links.length) {
    list.innerHTML = '<li class="status">No lyric-site links found. Try a longer snippet.</li>';
    return;
  }
  for (const item of links) {
    const li = document.createElement("li");
    const blocked = item.fetchable === false;
    li.className = blocked ? "link-item blocked" : "link-item";
    const host = hostLabel(item.link);
    const inner = document.createElement("div");
    inner.className = "link-item-inner";
    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.className = "link-select-btn";
    selectBtn.innerHTML = `
      <span class="link-title">${escapeHtml(item.title || item.link)}</span>
      <span class="link-snippet">${escapeHtml(item.snippet || "")}</span>
      <span class="link-host ${host.className}">${escapeHtml(host.text)}</span>
      ${blocked ? '<span class="link-blocked-note">blocks the app · use Open</span>' : ""}
      ${item.untested && !blocked ? '<span class="link-untested-note">untested site · fetch may fail</span>' : ""}
    `;
    selectBtn.addEventListener("click", () => selectLink(item, li));
    const openA = document.createElement("a");
    openA.className = "link-open-btn";
    openA.href = item.link;
    openA.target = "_blank";
    openA.rel = "noopener";
    openA.textContent = "Open";
    inner.append(selectBtn, openA);
    li.appendChild(inner);
    list.appendChild(li);
  }
  clearSelection();
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function clearSelection() {
  selectedLink = null;
  const openSel = $("selected-open-url");
  openSel.classList.add("hidden");
  openSel.href = "#";
  $("selected-label").textContent = "No link selected.";
}

function selectLink(item, liEl) {
  document.querySelectorAll(".link-item").forEach((el) => el.classList.remove("selected"));
  liEl.classList.add("selected");
  selectedLink = item;
  const blocked = item.fetchable === false;
  const openSel = $("selected-open-url");
  openSel.href = item.link;
  openSel.classList.remove("hidden");
  $("selected-label").textContent = item.title || item.link;
  $("fetch-status").className = "status";
  if (blocked) {
    fetchSeq += 1; // abandon any fetch still in flight for a previous link
    resetLyricsPanel(INPUT_MODES.search.empty);
    $("fetch-status").textContent =
      "This site blocks the app. Open it in your browser, copy the lyrics, then use the Have the lyrics? tab. Or try Check open database.";
    return;
  }
  fetchLyrics(item.link);
}

async function runIdentify() {
  const snippet = $("snippet").value.trim();
  const status = $("identify-status");
  const btn = $("btn-identify");
  if (snippet.length < 2) {
    status.textContent = "Enter at least 2 characters.";
    status.className = "status error";
    return;
  }
  btn.disabled = true;
  status.textContent = "Searching…";
  status.className = "status";
  $("links-list").innerHTML = "";
  clearSelection();
  fetchSeq += 1;
  resetLyricsPanel(INPUT_MODES.search.empty);
  try {
    saveApiBase();
    const data = await apiPost("/v1/identify", {
      lyrics_snippet: snippet,
      max_results: Number($("max-results").value) || 25,
    });
    renderLinks(data.links || []);
    status.textContent = `${(data.links || []).length} link(s) · session ${data.session_id?.slice(0, 8) ?? ""}`;
    status.className = "status ok";
  } catch (err) {
    status.textContent = err.message;
    status.className = "status error";
  } finally {
    btn.disabled = false;
  }
}

function setLyricsMeta(title, author, provenance, url) {
  $("song-title").textContent = title || "Unknown Title";
  $("song-author").textContent = author ? `· ${author}` : "";
  const badge = $("provenance-badge");
  badge.textContent = provenanceLabel(provenance);
  badge.className = provenance?.fallback_used ? "badge badge-warn" : "badge badge-ok";
  const openUrl = $("open-url");
  if (url) {
    openUrl.href = url;
    openUrl.classList.remove("hidden");
  } else {
    openUrl.href = "#";
    openUrl.classList.add("hidden");
  }
}

function showLoadedLyrics(message) {
  renderLyrics();
  $("fetch-meta").classList.remove("hidden");
  $("fetch-actions").classList.remove("hidden");
  const status = $("fetch-status");
  status.textContent = message;
  status.className = "status ok";
}

const INPUT_MODES = {
  search: { flow: "search-flow", tab: "mode-search", empty: "Click a link to fetch its lyrics." },
  paste: { flow: "paste-flow", tab: "mode-paste", empty: "Paste lyrics on the left, then click Load lyrics." },
  title: { flow: "title-flow", tab: "mode-title", empty: "Search by title on the left, then click a version." },
};

function setInputMode(mode) {
  inputMode = INPUT_MODES[mode] ? mode : "search";
  fetchSeq += 1; // a fetch still in flight must not land in another tab
  const isSearch = inputMode === "search";
  for (const [name, ids] of Object.entries(INPUT_MODES)) {
    const active = name === inputMode;
    $(ids.flow).classList.toggle("hidden", !active);
    $(ids.tab).classList.toggle("active", active);
    $(ids.tab).setAttribute("aria-selected", String(active));
  }
  resetLyricsPanel(INPUT_MODES[inputMode].empty);
  $("fetch-status").textContent = "";
  $("fetch-status").className = "status";
  if (inputMode === "title") prefillTitleSearch();
  document.querySelector(".fetch-bar")?.classList.toggle("hidden", !isSearch);
  $("selected-label")?.classList.toggle("hidden", !isSearch);
}

/** Best-effort tidy of a search-result page title, e.g. "Sinach – Way Maker Lyrics | Zion Lyrics". */
function cleanLinkTitle(raw) {
  return (raw || "")
    .split(/\s[|•·]\s/)[0] // drop " | Site name"
    .replace(/\s[-–—]\s[^-–—]*\.(com|net|org|ng)\b.*$/i, "") // drop " - SITE.COM"
    .replace(/\s*\(?\blyrics\b.*$/i, "") // drop "Lyrics" and anything after it
    .replace(/\s+/g, " ")
    .trim();
}

/** Suggest a title from the selected link, unless the user has typed their own. */
function prefillTitleSearch() {
  const input = $("title-search-title");
  const userEdited = input.value.trim() !== "" && input.value !== titleAutoFill;
  if (userEdited || !selectedLink) return;
  const suggestion = cleanLinkTitle(selectedLink.title);
  if (!suggestion) return;
  input.value = suggestion;
  titleAutoFill = suggestion;
}

function renderTitleResults(results) {
  lastTitleResults = results;
  const selectedId = lastFetch?.title_result_id;
  const list = $("title-results");
  list.innerHTML = "";
  for (const item of results) {
    const li = document.createElement("li");
    li.className = item.id === selectedId ? "link-item selected" : "link-item";
    const inner = document.createElement("div");
    inner.className = "link-item-inner";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "link-select-btn";
    const details = [item.album, `${countLines(pickRepeats(item))} lines`].filter(Boolean).join(" · ");
    btn.innerHTML = `
      <span class="link-title">${escapeHtml(item.title)}</span>
      <span class="link-snippet">${escapeHtml(item.artist || "Unknown artist")}</span>
      <span class="link-host">${escapeHtml(details)}</span>
    `;
    btn.addEventListener("click", () => loadTitleResult(item, li));
    inner.appendChild(btn);
    li.appendChild(inner);
    list.appendChild(li);
  }
}

async function runTitleSearch() {
  const title = $("title-search-title").value.trim();
  const artist = $("title-search-artist").value.trim();
  const status = $("title-search-status");
  const btn = $("btn-title-search");
  if (title.length < 2) {
    status.textContent = "Enter the song title.";
    status.className = "status error";
    return;
  }
  btn.disabled = true;
  status.textContent = "Searching…";
  status.className = "status";
  $("title-results").innerHTML = "";
  lastTitleResults = [];
  resetLyricsPanel(INPUT_MODES.title.empty);
  try {
    saveApiBase();
    const data = await apiPost("/v1/lyrics/by-title", { title, artist });
    const results = data.results || [];
    renderTitleResults(results);
    if (results.length) {
      status.textContent = `${results.length} version(s). Click one to load it.`;
      status.className = "status ok";
    } else {
      status.textContent = artist
        ? "No match. Check the spelling, or try without the artist."
        : "No match. Check the spelling, or go back to the Know a line? tab.";
      status.className = "status error";
    }
  } catch (err) {
    status.textContent = err.message;
    status.className = "status error";
  } finally {
    btn.disabled = false;
  }
}

const BREAKS_NOTE = " Verse breaks were chosen automatically. Check them.";

async function loadTitleResult(item, liEl) {
  const seq = ++fetchSeq;
  document.querySelectorAll("#title-results .link-item").forEach((el) => el.classList.remove("selected"));
  liEl.classList.add("selected");
  if (item.lyrics_raw) {
    // This version has no verse breaks; have the server work them out (once per version).
    resetLyricsPanel("Loading…");
    $("fetch-status").textContent = "Working out the verse breaks…";
    $("fetch-status").className = "status";
    try {
      const data = await apiPost("/v1/lyrics/normalize", { lyrics_plain: item.lyrics_raw });
      item.lyrics_plain = data.lyrics_plain || item.lyrics_plain;
      item.lyrics_no_repeats = data.lyrics_no_repeats || item.lyrics_no_repeats;
      item.breaks_added = Boolean(data.breaks_added);
      item.lyrics_raw = "";
    } catch {
      // Keep the evenly split lyrics we already have.
    }
    if (seq !== fetchSeq) return;
  }
  lastFetch = {
    title: item.title || "Unknown Title",
    author: item.artist || "",
    lyrics_plain: item.lyrics_plain,
    lyrics_no_repeats: item.lyrics_no_repeats,
    lyrics_translated: null,
    url: null,
    title_result_id: item.id,
    provenance: { source: "lrclib", fallback_used: false },
  };
  translatedActive = false;
  setLyricsMeta(lastFetch.title, lastFetch.author, lastFetch.provenance, null);
  await checkLocalCapabilities();
  if (seq !== fetchSeq) return;
  showLoadedLyrics("Lyrics loaded. Check this is the version you want." + (item.breaks_added ? BREAKS_NOTE : ""));
  // Line counts in the list may have changed for this version.
  renderTitleResults(lastTitleResults);
}

async function loadPastedLyrics() {
  const lyrics = $("paste-lyrics").value.trim();
  const title = $("paste-title").value.trim();
  const author = $("paste-author").value.trim();
  const status = $("paste-status");
  const btn = $("btn-load-paste");

  if (lyrics.length < 2) {
    status.textContent = "Enter at least 2 characters of lyrics.";
    status.className = "status error";
    return;
  }

  btn.disabled = true;
  status.textContent = "Formatting for projection…";
  status.className = "status";

  try {
    saveApiBase();
    const data = await apiPost("/v1/lyrics/normalize", { lyrics_plain: lyrics });
    const normalized = data.lyrics_plain || lyrics;

    lastFetch = {
      title: title || "Unknown Title",
      author,
      lyrics_plain: normalized,
      lyrics_no_repeats: data.lyrics_no_repeats || "",
      lyrics_translated: null,
      url: null,
      provenance: { source: "pasted", fallback_used: false },
    };
    translatedActive = false;
    $("paste-lyrics").value = normalized;
    setLyricsMeta(lastFetch.title, lastFetch.author, lastFetch.provenance, null);
    showLoadedLyrics(
      "Lyrics loaded and formatted. Click Translate if needed." + (data.breaks_added ? BREAKS_NOTE : "")
    );
    await checkLocalCapabilities();
    status.textContent = "Loaded.";
    status.className = "status ok";
  } catch (err) {
    status.textContent = err.message;
    status.className = "status error";
  } finally {
    btn.disabled = false;
  }
}

function resetLyricsPanel(message) {
  lastFetch = null;
  translatedActive = false;
  $("fetch-meta").classList.add("hidden");
  $("fetch-actions").classList.add("hidden");
  const out = $("lyrics-output");
  out.textContent = message;
  out.classList.add("empty");
}

function provenanceLabel(prov) {
  if (!prov) return "unknown";
  let label = prov.source;
  if (prov.fallback_used) label += " (fallback)";
  if (prov.primary_error) label += ` · was: ${prov.primary_error}`;
  return label;
}

async function fetchLyrics(url) {
  const seq = ++fetchSeq;
  const status = $("fetch-status");
  status.textContent = "Fetching lyrics…";
  status.className = "status";
  resetLyricsPanel("Loading…");
  $("fetch-actions").classList.add("hidden");
  try {
    const data = await apiPost("/v1/lyrics/fetch", { url });
    if (seq !== fetchSeq) return; // a newer click took over
    lastFetch = { ...data, url, lyrics_translated: null };
    translatedActive = false;
    setLyricsMeta(data.title, data.author, data.provenance, url);
    await checkLocalCapabilities();
    showLoadedLyrics(
      (ewImportAvailable
        ? "Lyrics loaded. Review before importing to EasyWorship."
        : "Lyrics loaded. Use copy/download, or run import on Windows (desktop.py).") +
        (data.breaks_added ? BREAKS_NOTE : "")
    );
  } catch (err) {
    if (seq !== fetchSeq) return;
    status.textContent = err.message;
    status.className = "status error";
    resetLyricsPanel("Fetch failed. Try another link, or use Check open database.");
  }
}

function safeFilename(title) {
  const base = (title || "song")
    .replace(/[<>:"/\\|?*]/g, "")
    .trim()
    .slice(0, 80);
  return `${base || "song"}.txt`;
}

async function downloadEwFile() {
  if (!lastFetch) return;
  const status = $("fetch-status");
  const body = activeLyricsText();
  const filename = safeFilename(lastFetch.title);

  const api = desktopApi();
  if (api) {
    try {
      const res = await api.save_text(filename, body);
      if (res?.cancelled) return;
      if (res?.ok) {
        status.textContent = `Saved: ${res.path}`;
        status.className = "status ok";
      } else {
        status.textContent = res?.message || "Save failed.";
        status.className = "status error";
      }
    } catch (err) {
      status.textContent = String(err?.message || err);
      status.className = "status error";
    }
    return;
  }

  const blob = new Blob([body], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function copyViaTextarea(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-1000px";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

async function copyLyrics() {
  if (!lastFetch) return;
  const status = $("fetch-status");
  const text = activeLyricsText();
  if (!text) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else if (!copyViaTextarea(text)) {
      throw new Error("Clipboard not available.");
    }
    status.textContent = "Copied to clipboard.";
    status.className = "status ok";
  } catch {
    if (copyViaTextarea(text)) {
      status.textContent = "Copied to clipboard.";
      status.className = "status ok";
    } else {
      status.textContent = "Copy failed — select the text and press Ctrl+C.";
      status.className = "status error";
    }
  }
}

function setImportUi(available) {
  ewImportAvailable = available;
  const btn = $("btn-import");
  const ewConfig = $("ew-config");
  if (available) {
    btn.classList.remove("hidden");
    btn.disabled = false;
    ewConfig.classList.remove("hidden");
    $("hint-desktop").classList.remove("hidden");
    $("hint-cli").classList.add("hidden");
  } else {
    btn.classList.add("hidden");
    btn.disabled = true;
    ewConfig.classList.add("hidden");
    $("hint-desktop").classList.add("hidden");
    $("hint-cli").classList.remove("hidden");
  }
}

function savedEwDataDir() {
  return (localStorage.getItem(EW_DATA_KEY) || "").trim();
}

function effectiveEwDataDir() {
  const saved = savedEwDataDir();
  return saved || ewDefaultDataDir;
}

function saveEwDataDir(path) {
  const trimmed = (path || "").trim();
  if (trimmed) {
    localStorage.setItem(EW_DATA_KEY, trimmed);
  } else {
    localStorage.removeItem(EW_DATA_KEY);
  }
  $("ew-data-dir").value = trimmed;
}

function updateEwDataBadge(valid, message) {
  const badge = $("ew-data-badge");
  if (valid) {
    badge.textContent = "ok";
    badge.className = "badge badge-ok";
    badge.title = "Songs.db and SongWords.db found";
  } else {
    badge.textContent = "invalid";
    badge.className = "badge badge-warn";
    badge.title = message || "Invalid EasyWorship data folder";
  }
}

async function checkEwDataDir() {
  const badge = $("ew-data-badge");
  badge.textContent = "…";
  badge.className = "badge badge-muted";
  const dir = effectiveEwDataDir();
  if (!dir) {
    updateEwDataBadge(false, "No EasyWorship data directory configured.");
    return;
  }
  $("ew-data-dir").value = savedEwDataDir();
  $("ew-data-dir").placeholder = ewDefaultDataDir ? `default: ${ewDefaultDataDir}` : "default";
  try {
    const q = new URLSearchParams({ ew_data_dir: dir });
    const res = await fetch(`${localImportUrl("/local/capabilities")}?${q}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    updateEwDataBadge(Boolean(data.ew_data_dir_valid), data.ew_data_dir_message || "");
  } catch (err) {
    updateEwDataBadge(false, String(err.message || err));
  }
}

async function browseEwDataDir() {
  const api = desktopApi();
  if (!api?.pick_folder) {
    alert("Folder browse is only available in the desktop app.");
    return;
  }
  const result = await api.pick_folder();
  if (!result?.ok) return;
  if (result.cancelled) return;
  saveEwDataDir(result.path || "");
  await checkEwDataDir();
}

function resetEwDataDir() {
  saveEwDataDir("");
  checkEwDataDir();
}

async function checkLocalCapabilities() {
  const base = localImportBase();
  const host = location.hostname;
  if (!base && host !== "localhost" && host !== "127.0.0.1") {
    setImportUi(false);
    return;
  }
  const url = localImportUrl("/local/capabilities");
  try {
    const res = await fetch(url);
    if (!res.ok) {
      setImportUi(false);
      return;
    }
    const data = await res.json();
    setImportUi(Boolean(data.easyworship_import));
    if (data.easyworship_import) {
      ewDefaultDataDir = data.default_ew_data_dir || "";
      $("ew-data-dir").value = savedEwDataDir();
      $("ew-data-dir").placeholder = ewDefaultDataDir
        ? `default: ${ewDefaultDataDir}`
        : "default";
      await checkEwDataDir();
    }
  } catch {
    setImportUi(false);
  }
}

async function importToEasyWorship() {
  if (!lastFetch || !ewImportAvailable) return;
  const lyrics = activeLyricsText();
  if (!lyrics) return;

  const status = $("fetch-status");
  const btn = $("btn-import");
  btn.disabled = true;
  status.textContent = "Importing to EasyWorship…";
  status.className = "status";

  try {
    const res = await fetch(localImportUrl("/local/import"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lyrics_plain: lyrics,
        title: lastFetch.title || "",
        author: lastFetch.author || "",
        ew_data_dir: effectiveEwDataDir(),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const parts = [data.message || "Import failed."];
      if (data.output) parts.push(data.output);
      throw new Error(parts.join("\n"));
    }
    status.textContent =
      (data.message || "Import OK.") +
      " Refresh EasyWorship; run Rebuild Search Keys (Profiles > Utilities) for lyric search.";
    status.className = "status ok";
  } catch (err) {
    status.textContent = err.message;
    status.className = "status error";
  } finally {
    btn.disabled = false;
  }
}

async function checkTranslateHealth() {
  const badge = $("translate-badge");
  badge.textContent = "…";
  badge.className = "badge badge-muted";
  try {
    const res = await fetch(`${translateBase()}/healthz`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    badge.textContent = data.gemini_configured ? "ok" : "no key";
    badge.className = data.gemini_configured ? "badge badge-ok" : "badge badge-warn";
    badge.title = `model: ${data.model || "?"}`;
  } catch (err) {
    badge.textContent = "offline";
    badge.className = "badge badge-warn";
    badge.title = String(err.message || err);
  }
}

async function translateLyrics() {
  if (!lastFetch?.lyrics_plain) return;
  const status = $("fetch-status");
  const btn = $("btn-translate");

  // Already have a translation -> just toggle the view.
  if (lastFetch.lyrics_translated) {
    translatedActive = !translatedActive;
    renderLyrics();
    return;
  }

  btn.disabled = true;
  status.textContent = "Translating non-English lines…";
  status.className = "status";
  try {
    const res = await fetch(`${translateBase()}/v1/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lyrics_plain: baseLyricsText(), target_lang: "en" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(formatApiError(data.detail ?? data));
    }
    lastFetch.lyrics_translated = data.lyrics_translated || baseLyricsText();
    translatedActive = true;
    renderLyrics();
    status.textContent = data.lines_translated
      ? `Translated ${data.lines_translated} line(s).`
      : "No non-English lines found.";
    status.className = "status ok";
  } catch (err) {
    status.textContent = err.message;
    status.className = "status error";
  } finally {
    btn.disabled = false;
  }
}

function initExternalLinks() {
  document.addEventListener("click", (e) => {
    const api = desktopApi();
    if (!api?.open_external) return;
    const a = e.target.closest?.("a[href]");
    if (!a) return;
    const href = a.getAttribute("href");
    if (!href || href === "#" || !/^https?:/i.test(href)) return;
    e.preventDefault();
    api.open_external(href);
  });
}

function init() {
  initLocalImportFromQuery();
  setImportUi(false);
  initExternalLinks();
  $("api-base").value = localStorage.getItem(STORAGE_KEY) || defaultApiBase();
  $("translate-base").value = localStorage.getItem(TRANSLATE_KEY) || defaultTranslateBase();

  $("api-base").addEventListener("change", () => {
    saveApiBase();
    checkHealth();
  });
  $("translate-base").addEventListener("change", () => {
    saveTranslateBase();
    checkTranslateHealth();
  });

  $("remove-repeats").checked = localStorage.getItem(REMOVE_REPEATS_KEY) !== "0";
  $("remove-repeats").addEventListener("change", onRemoveRepeatsChange);
  $("btn-identify").addEventListener("click", runIdentify);
  $("mode-search").addEventListener("click", () => setInputMode("search"));
  $("mode-paste").addEventListener("click", () => setInputMode("paste"));
  $("mode-title").addEventListener("click", () => setInputMode("title"));
  $("btn-title-search").addEventListener("click", runTitleSearch);
  for (const id of ["title-search-title", "title-search-artist"]) {
    $(id).addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runTitleSearch();
      }
    });
  }
  $("btn-load-paste").addEventListener("click", loadPastedLyrics);
  $("paste-lyrics").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      loadPastedLyrics();
    }
  });
  $("snippet").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      runIdentify();
    }
  });
  $("btn-copy").addEventListener("click", copyLyrics);
  $("btn-download").addEventListener("click", downloadEwFile);
  $("btn-translate").addEventListener("click", translateLyrics);
  $("btn-import").addEventListener("click", importToEasyWorship);
  $("btn-ew-browse").addEventListener("click", browseEwDataDir);
  $("btn-ew-reset").addEventListener("click", resetEwDataDir);

  checkHealth();
  checkTranslateHealth();
  checkLocalCapabilities();
}

init();
