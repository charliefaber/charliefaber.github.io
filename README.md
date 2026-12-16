# charliefaber.com

Personal resume site, with a `C:\Faber>` terminal one click away. Plain GitHub Pages + Jekyll — no build step, no dependencies.

## Editing content

| What | Where |
| --- | --- |
| Resume (experience, education, skills, certs) | `_data/resume.yml` — feeds both the HTML site **and** the terminal's files |
| Blog posts | `_posts/YYYY-MM-DD-title.md` — appear on the site, in the RSS feed, and in `C:\Faber\blog` |
| Atlanta permit map | `atl-permits/` — the built site from the `atl-permit-heatmap` repo (`make site`, then copy `web/dist/` here, minus `lib/`); embedded in its blog post |
| PDF resume | `charlie-faber-resume.pdf` (keep the name: it's what Google shows). Set Title/Author in Word → File → Info → Properties before exporting. |
| Photo, preview card | `assets/img/charlie-faber-{320,640}.jpg`, `assets/img/og.jpg` (1200×630) |
| Hero numbers, availability line | `stats` and `availability` in `_data/resume.yml` |

## Structure

```
index.html              Home page: terminal + full site (Liquid renders _data/resume.yml)
_includes/              head.html (meta, SEO tags, CSP, fonts), footer, theme toggle, date formatting
_layouts/               Blog post / 404 chrome
assets/css/site.css     Full site (light/dark, print)
assets/css/terminal.css Terminal skin
assets/js/view.js       Picks site vs. terminal before first paint
assets/js/main.js       View switching; lazy-loads the terminal
assets/js/terminal/
  terminal.js           I/O: output, input, caret, history, tab completion, keys
  shell.js              Commands (cmd.exe names, Unix aliases)
  fs.js                 Virtual file system: resume files (read-only) + visitor files (localStorage)
  effects.js            Boot sequence, matrix, blue screen, screensaver, power-off
tests/                  node --test suite for the parsers and the file system
```

## URLs

- `/` — the resume by default (what recruiters and search engines see); a visitor who opens the terminal gets it again next time
- `/?site` or any `/#section` — always the resume
- `/?terminal` — straight to the terminal (also: the header button, the prompt above the name, or the ` key)

## Local preview

Needs only Docker Desktop (running). Uses the same Jekyll and plugins as GitHub Pages.

```sh
docker compose up          # then open http://localhost:4000
```

Saving any file rebuilds the site and refreshes the browser. In VS Code, `Simple Browser: Show` puts the preview beside the editor. The first run downloads Ruby and the gems (a few minutes); later runs start in seconds. Ctrl+C stops it.

With Ruby installed instead: `bundle exec jekyll serve --livereload`.

## Tests

```sh
node --test                # Node 22+, no install step; also runs in CI on every push
```
