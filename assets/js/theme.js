/* Dark by default; light only if the visitor chose it. Runs synchronously in
 * <head> so the right palette is painted first (no flash), then wires the
 * header toggle on every page. */
(function () {
  var html = document.documentElement;
  var KEY = 'cf:theme';
  var COLORS = { dark: '#070a08', light: '#f7f8f6' };

  function apply(theme) {
    html.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', COLORS[theme]);
    var btns = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      btns[i].setAttribute('title', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    }
  }

  var theme = 'dark';
  try { if (localStorage.getItem(KEY) === 'light') theme = 'light'; } catch (e) { /* storage blocked */ }
  apply(theme);

  document.addEventListener('DOMContentLoaded', function () { apply(html.getAttribute('data-theme')); });
  document.addEventListener('click', function (e) {
    if (!e.target.closest || !e.target.closest('[data-theme-toggle]')) return;
    var next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (err) { /* ignore */ }
    apply(next);
  });
})();
