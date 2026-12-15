# charliefaber.com

Personal resume site with a `C:\Faber>` terminal on the front. Plain GitHub Pages + Jekyll — no build step, no dependencies.

## Editing content

| What | Where |
| --- | --- |
| Resume (experience, education, skills, certs) | `_data/resume.yml` — feeds both the HTML site **and** the terminal's files |
| Blog posts | `_posts/YYYY-MM-DD-title.md` — appear on the site, in the RSS feed, and in `C:\Faber\blog` |
| PDF resume | `resume.pdf` |

## Structure

```
index.html              Home page: terminal + full site (Liquid renders _data/resume.yml)
_includes/head.html     Meta, SEO tags, CSP, fonts
_layouts/               Blog post / 404 chrome
assets/css/site.css     Full site (light/dark, print)
assets/css/terminal.css Terminal skin
assets/js/view.js       Picks terminal vs. site before first paint
assets/js/main.js       View switching; lazy-loads the terminal
assets/js/terminal/
  terminal.js           I/O: output, input, caret, history, tab completion, keys
  shell.js              Commands (cmd.exe names, Unix aliases)
  fs.js                 Virtual file system: resume files (read-only) + visitor files (localStorage)
  effects.js            Boot sequence, matrix, blue screen, screensaver, power-off
```

## URLs

- `/` — terminal by default; the visitor's choice is remembered
- `/?site` or any `/#section` — straight to the resume (good for recruiters)
- `/?terminal` — straight to the terminal

## Local preview

Needs only Docker Desktop (running). Uses the same Jekyll and plugins as GitHub Pages.

```sh
docker compose up          # then open http://localhost:4000/?site
```

Saving any file rebuilds the site and refreshes the browser. In VS Code, `Simple Browser: Show` puts the preview beside the editor. The first run downloads Ruby and the gems (a few minutes); later runs start in seconds. Ctrl+C stops it.

With Ruby installed instead: `bundle exec jekyll serve --livereload`.
