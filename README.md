# charliefaber.com

Personal résumé site with a `C:\Faber>` terminal on the front. Plain GitHub Pages + Jekyll — no build step, no dependencies.

## Editing content

| What | Where |
| --- | --- |
| Résumé (experience, education, skills, certs) | `_data/resume.yml` — feeds both the HTML site **and** the terminal's files |
| Blog posts | `_posts/YYYY-MM-DD-title.md` — appear on the site, in the RSS feed, and in `C:\Faber\blog` |
| PDF résumé | `resume.pdf` |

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
  fs.js                 Virtual file system built from the résumé data
  effects.js            Boot sequence, matrix, power-off
```

## URLs

- `/` — terminal by default; the visitor's choice is remembered
- `/?site` or any `/#section` — straight to the résumé (good for recruiters)
- `/?terminal` — straight to the terminal

## Local preview

```sh
bundle exec jekyll serve   # requires Ruby + the github-pages gem
```
