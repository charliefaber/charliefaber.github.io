// Headline numbers count up from 0 like a split-flap board the first time they scroll into view.
// The real value stays in the HTML (no-JS, print and screen readers get it as is); only the visual is rebuilt.
const TICKS = 18;        // board updates per number
const TICK_MS = 85;      // time between updates
const STAGGER_MS = 140;  // delay between one stat and the next

const fmt = (n) => n.toLocaleString('en-US');

/** One character position: a static top and bottom half, plus two moving flaps during a change. */
function makeCell(ch) {
  const cell = document.createElement('span');
  cell.className = 'flap';
  cell.innerHTML = '<span class="flap__top"></span><span class="flap__bot"></span>';
  cell.firstChild.textContent = cell.lastChild.textContent = ch;
  cell.dataset.ch = ch;
  return cell;
}

function flip(cell, ch) {
  const from = cell.dataset.ch;
  if (from === ch) return;
  cell.classList.remove('is-hot');
  void cell.offsetWidth; // restart the glow
  cell.classList.add('is-hot', 'is-flipping');
  cell.querySelectorAll('.flap__fold, .flap__drop').forEach((el) => el.remove()); // finish any flip still running
  cell.dataset.ch = ch;
  const [top, bot] = cell.children;
  top.textContent = ch;   // revealed as the old top half folds away
  bot.textContent = from; // covered when the new bottom half lands
  const fold = document.createElement('span');
  fold.className = 'flap__fold';
  fold.textContent = from;
  const drop = document.createElement('span');
  drop.className = 'flap__drop';
  drop.textContent = ch;
  drop.addEventListener('animationend', () => {
    bot.textContent = ch;
    cell.classList.remove('is-flipping');
    fold.remove();
    drop.remove();
  });
  cell.append(fold, drop);
}

/** Swaps a stat's text for a board showing 0 and returns a function that runs the count-up. */
function build(strong) {
  const m = strong.textContent.trim().match(/^(\D*)(\d[\d,]*)(\D*)$/);
  if (!m) return () => {};
  const [, prefix, digits, suffix] = m;
  const target = Number(digits.replace(/,/g, ''));
  const final = fmt(target);

  const board = document.createElement('span');
  board.className = 'flapboard';
  board.setAttribute('aria-hidden', 'true');
  if (prefix) board.append(prefix);
  const cells = [...final].map((c) => {
    if (c !== ',') return makeCell('0');
    const sep = document.createElement('span');
    sep.className = 'flapboard__sep';
    return sep;
  });
  board.append(...cells);
  if (suffix) board.append(suffix);

  const label = document.createElement('span');
  label.className = 'sr-only';
  label.textContent = strong.textContent;
  strong.replaceChildren(board, label);

  // Fixed-width register: positions the count hasn't reached show as dim zeros.
  const show = (n) => {
    const s = fmt(n);
    const lead = final.length - s.length;
    cells.forEach((c, i) => {
      const isLead = i < lead;
      const ch = isLead ? (final[i] === ',' ? ',' : '0') : s[i - lead];
      c.classList.toggle('is-lead', isLead);
      if (c.classList.contains('flap')) flip(c, ch);
      else c.textContent = ch;
    });
  };

  show(0);
  return (delay) => {
    for (let k = 1; k <= TICKS; k++) {
      const value = Math.round(target * (1 - (1 - k / TICKS) ** 3)); // ease-out: fast at first, settling at the end
      setTimeout(() => show(value), delay + k * TICK_MS);
    }
  };
}

export function initFlipboard(root = document) {
  const stats = [...root.querySelectorAll('.stats strong')];
  if (!stats.length || matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
  const starts = stats.map(build);
  // Fires when the stats first become visible: on load, after scrolling, or when leaving the terminal view.
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    starts.forEach((start, i) => start(i * STAGGER_MS));
  }, { threshold: 0.4 });
  io.observe(stats[0].closest('.stats'));
}
