# Word Lookup

Shows the Hebrew or Greek word behind a word in a King James verse, for live projection.

Status: steps 1 to 3 of 6 are done. Working on one computer: verse lookup and word search,
clickable words, picking definition lines, several words on one slide, and the projector page
(`view.html`) with bundled fonts. Still to come: keeping pages on different devices (and OBS)
in step, offline use, and hosting.

## Run it on this computer

```bash
cd tools/word_lookup/site
python3 -m http.server 3002 --bind 127.0.0.1
```

Then open http://127.0.0.1:3002/ in Chrome or Edge. That is the operator page. The projector
page is http://127.0.0.1:3002/view.html; open it in a second window of the same browser.

## Rebuild the data

Only needed if the source data changes. The built files in `site/data` are part of the repo.

```bash
python3 tools/word_lookup/builder/build_data.py
```

It downloads the sources once into `builder/.cache` (about 120 MB, not committed) and writes
one file per Bible book plus two dictionaries into `site/data` (about 21 MB).

## Where the data comes from

- Hebrew and Greek words, pronunciation and dictionaries: STEPBible.org (Tyndale House,
  Cambridge), CC BY 4.0. https://github.com/STEPBible/STEPBible-Data
- King James Version text with Strong's numbers: eBible.org `eng-kjv2006`, public domain.

Every English word that carries a Strong's number is linked to the word with that number
in the same verse of the original text: 99.8% link to the exact word as written; the rest
show the dictionary form.

## Fonts

Shipped in `site/fonts`, both under the SIL Open Font License 1.1 and unmodified:
Gentium Plus (SIL International) for Greek, Noto Serif Hebrew (The Noto Project Authors) for Hebrew.
