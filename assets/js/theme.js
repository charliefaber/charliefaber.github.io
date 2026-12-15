/* Dark by default; light only if the visitor chose it. Runs synchronously in
 * <head> so the right palette is painted first (no flash), then wires the
 * header toggle on every page. Colors picked in the terminal (COLOR, THEME)
 * tint the site too. */
(function () {
  var html = document.documentElement;
  var KEY = 'cf:theme';
  var COLORS = { dark: '#070a08', light: '#f7f8f6' };
  var TERM_DEFAULT = '#000000,#33ff66'; // the terminal's own green: keep the site's designed palette

  function rgb(hex) { var n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
  function hex(c) { return '#' + c.map(function (v) { return (v | 256).toString(16).slice(1); }).join(''); }
  function luminance(c) {
    var l = c.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  }
  function contrast(a, b) {
    var x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }

  /** The terminal's [bg, fg] from storage, or null for the default or anything malformed. */
  function terminalColors() {
    var pair;
    try { pair = JSON.parse(localStorage.getItem('cf:colors')); } catch (e) { return null; }
    if (!Array.isArray(pair) || !pair.every(function (c) { return /^#[0-9a-f]{6}$/i.test(c); })) return null;
    return pair.join(',').toLowerCase() === TERM_DEFAULT ? null : pair;
  }

  function chroma(c) { return Math.max.apply(null, c) - Math.min.apply(null, c); }
  function mix(a, b, t) { return a.map(function (v, i) { return Math.round(v + (b[i] - v) * t); }); }

  /**
   * Tints the site with the more colorful of the terminal's two colors (the text for green or amber,
   * the background for blue) on a neutral page: an accent nudged toward white (or black) until it
   * reads as text on the page and its cards (WCAG AA, with margin). Returns the page background.
   */
  function applyTerminalColors(theme) {
    var pair = terminalColors();
    if (!pair) { html.removeAttribute('data-accent'); return COLORS[theme]; }
    var fg = rgb(pair[1]);
    var tbg = rgb(pair[0]);
    var source = chroma(tbg) > chroma(fg) ? tbg : fg;
    var dark = theme === 'dark';
    var bg = dark ? [10, 10, 10] : [248, 248, 248]; // neutral, so the color stays an accent
    var toward = dark ? [255, 255, 255] : [0, 0, 0];
    var accent = source;
    for (var t = 0.1; contrast(accent, bg) < 5 && t <= 1; t += 0.1) accent = mix(source, toward, t);
    html.style.setProperty('--term-bg', hex(bg)); // CSSOM, allowed by the CSP (unlike inline style attributes)
    html.style.setProperty('--term-accent', hex(accent));
    html.style.setProperty('--term-on-accent', contrast(accent, [0, 0, 0]) > contrast(accent, [255, 255, 255]) ? '#000' : '#fff');
    html.setAttribute('data-accent', '');
    return hex(bg);
  }

  function apply(theme) {
    html.setAttribute('data-theme', theme);
    var bg = applyTerminalColors(theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', bg);
    var label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    var btns = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-label', label);
      btns[i].setAttribute('title', label);
    }
  }

  var theme = 'dark';
  try { if (localStorage.getItem(KEY) === 'light') theme = 'light'; } catch (e) { /* storage blocked */ }
  apply(theme);

  document.addEventListener('DOMContentLoaded', function () { apply(html.getAttribute('data-theme')); });
  // Sent by the terminal (shell.js) after COLOR or THEME.
  document.addEventListener('cf:colors', function () { apply(html.getAttribute('data-theme')); });
  document.addEventListener('click', function (e) {
    if (!e.target.closest || !e.target.closest('[data-theme-toggle]')) return;
    var next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (err) { /* ignore */ }
    apply(next);
  });
})();
