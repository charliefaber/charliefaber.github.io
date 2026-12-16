// Switches between the terminal and the full site, and boots the terminal lazily.
import { initFlipboard } from './flipboard.js';

const html = document.documentElement;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let terminal; // Promise<Terminal>, created on first use so site-only visitors never pay for it

function loadTerminal() {
  terminal ??= (async () => {
    const [{ Terminal }, { createShell }] = await Promise.all([
      import('./terminal/terminal.js'),
      import('./terminal/shell.js'),
    ]);
    const $ = (id) => document.getElementById(id);
    const data = JSON.parse($('site-data').textContent);
    let shell;
    const term = new Terminal(
      { root: $('terminal'), screen: $('term-screen'), output: $('term-output'), input: $('term-input'), caret: $('term-caret'), prompt: $('term-prompt'), title: $('term-title') },
      { execute: (line, ctx) => shell.execute(line, ctx), complete: (...a) => shell.complete(...a) },
    );
    shell = createShell({ term, data, actions: { showSite: () => setView('site') } });
    term.task((signal) => shell.startup({ signal }), { blankAfter: false });
    return term;
  })();
  return terminal;
}

function setView(view, { remember = true } = {}) {
  if (remember) {
    try { localStorage.setItem('cf:view', view); } catch { /* ignore */ }
  }
  // Drop ?site / ?terminal so a refresh honors the remembered choice.
  if (location.search) history.replaceState(null, '', location.pathname + location.hash);

  const swap = () => {
    html.dataset.view = view;
    if (view === 'site') window.scrollTo(0, 0);
  };
  if (document.startViewTransition && !reduced()) document.startViewTransition(swap);
  else swap();

  if (view === 'terminal') loadTerminal().then((t) => t.autoFocus());
  else document.querySelector('.site-header .brand')?.focus({ preventScroll: true });
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (btn) { e.preventDefault(); setView(btn.dataset.action); }
});

// Quake-style: press ` on the site to drop into the terminal.
document.addEventListener('keydown', (e) => {
  if (e.key !== '`' || html.dataset.view !== 'site' || e.target.closest('input, textarea, [contenteditable]')) return;
  e.preventDefault();
  setView('terminal');
});

// Footer link "/?terminal" works without reloading when already on the page.
document.querySelectorAll('a[href="/?terminal"]').forEach((a) => a.setAttribute('data-action', 'terminal'));

if (html.dataset.view === 'terminal') loadTerminal().then((t) => t.autoFocus());

initFlipboard();

// Education cards with coursework flip over on click; only the face showing is reachable by keyboard and screen readers.
document.querySelectorAll('.flipcard').forEach((card) => {
  const [front, back] = card.querySelectorAll('.flipcard__face');
  const btn = card.querySelector('.flipcard__toggle');
  btn.addEventListener('click', () => {
    const flipped = card.classList.toggle('is-flipped');
    btn.setAttribute('aria-expanded', flipped);
    front.inert = flipped;
    back.inert = !flipped;
  });
});
