/* Runs synchronously in <head> so the right view is painted first (no flash).
 * Priority: ?terminal / ?site query > #hash deep link (→ site) > remembered choice > terminal. */
(function () {
  var html = document.documentElement;
  var view = 'terminal';
  try {
    if (localStorage.getItem('cf:view') === 'site') view = 'site';
  } catch (e) { /* storage blocked: use default */ }
  var q = location.search;
  if (location.hash.length > 1 || /[?&]site\b/.test(q)) view = 'site';
  if (/[?&](terminal|cmd)\b/.test(q)) view = 'terminal';
  html.setAttribute('data-view', view);

  // Fetch the terminal modules in parallel with the page only when they'll be needed.
  if (view === 'terminal') {
    ['terminal/terminal.js', 'terminal/shell.js', 'terminal/fs.js', 'terminal/effects.js'].forEach(function (f) {
      var l = document.createElement('link');
      l.rel = 'modulepreload';
      l.href = '/assets/js/' + f;
      document.head.appendChild(l);
    });
  }
})();
