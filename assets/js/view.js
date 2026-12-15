/* Runs synchronously in <head> so the right view is painted first (no flash).
 * The resume is the default: it's what recruiters and search engines should see.
 * The terminal shows only when asked for: ?terminal (or ?cmd), or the visitor last chose it.
 * ?site or any #hash deep link always shows the resume. */
(function () {
  var html = document.documentElement;
  var view = 'site';
  try {
    if (localStorage.getItem('cf:view') === 'terminal') view = 'terminal';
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
