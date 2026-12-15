// Visual effects: boot sequence, matrix rain, blue screen, screensaver, CRT power-off.
// The animated ones respect prefers-reduced-motion.
import { sleep, reducedMotion, AbortedError } from './terminal.js';

export const VERSION = '2.0.2612';

export async function boot(term, signal, { certs = 0 } = {}) {
  if (reducedMotion()) return;
  const lines = [
    ['FaberBIOS v2.0  (C) 2017-2026 Charlie Faber', 120],
    ['', 40],
    ['CPU: Human, caffeinated @ 3.2 GHz', 90],
  ];
  try {
    for (const [text, ms] of lines) { term.print(text); await sleep(ms, signal); }
    const mem = term.print('Memory Test: 0K');
    for (let k = 0; k <= 640; k += 64) { mem.textContent = `Memory Test: ${k}K`; await sleep(18, signal); }
    mem.textContent += ' OK';
    await sleep(120, signal);
    term.print('');
    for (const [name, note] of [['experience.sys', ''], ['education.sys', ''], ['certifications.sys', ` (${certs})`], ['curiosity.sys', '']]) {
      const l = term.print(`Loading ${name.padEnd(20, '.')} `);
      await sleep(110, signal);
      l.textContent += `OK${note}`;
    }
    term.print('');
    term.print('Starting Faber OS...');
    await sleep(450, signal);
  } catch (e) {
    if (!(e instanceof AbortedError)) throw e; // any key skips the boot
  } finally {
    term.clear();
  }
}

/** Digital rain over the terminal until a key/tap. */
export async function matrix(term, signal) {
  const root = term.dom.root;
  const canvas = document.createElement('canvas');
  canvas.className = 'term__matrix';
  canvas.setAttribute('aria-hidden', 'true');
  root.append(canvas);
  const ctx = canvas.getContext('2d');
  const color = getComputedStyle(root).getPropertyValue('--t-fg').trim() || '#33ff66';
  const bg = getComputedStyle(root).getPropertyValue('--t-bg').trim() || '#000';
  const size = 16;
  const glyphs = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄ0123456789CFABER<>/\\:'.split('');
  let drops = [];
  const resize = () => {
    canvas.width = root.clientWidth;
    canvas.height = root.clientHeight;
    drops = Array.from({ length: Math.ceil(canvas.width / size) }, () => Math.random() * -50);
  };
  resize();
  addEventListener('resize', resize);

  let raf;
  let last = 0;
  const frame = (t) => {
    raf = requestAnimationFrame(frame);
    if (t - last < 50) return;
    last = t;
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.font = `${size}px monospace`;
    drops.forEach((y, i) => {
      ctx.fillText(glyphs[(Math.random() * glyphs.length) | 0], i * size, y * size);
      drops[i] = y * size > canvas.height && Math.random() > 0.975 ? 0 : y + 1;
    });
  };
  raf = requestAnimationFrame(frame);
  try {
    await term.waitKey(signal);
  } finally {
    cancelAnimationFrame(raf);
    removeEventListener('resize', resize);
    canvas.remove();
  }
}

/** A full-screen overlay (canvas or element) that stays until a key, tap or `until` resolves. */
async function overlay(term, signal, node, { until = null } = {}) {
  node.setAttribute('aria-hidden', 'true');
  term.dom.root.append(node);
  try {
    await (until ? Promise.race([term.waitKey(signal), until]) : term.waitKey(signal));
  } finally {
    node.remove();
  }
}

/** The blue screen of death (Konami code). Resolves on any key. */
export async function bsod(term, signal, { certs = 0 } = {}) {
  const text = [
    '',
    'A problem has been detected and Faber OS has been shut down to prevent damage',
    'to your hiring pipeline.',
    '',
    'CHARLIE_IS_AVAILABLE_FOR_HIRE',
    '',
    "If this is the first time you've seen this Stop error screen, email Charlie.",
    'If this screen appears again, follow these steps:',
    '',
    `Check to make sure any new engineer is properly qualified. ${certs} Salesforce`,
    'certifications should be enough. If problems continue, schedule an interview',
    'and disable any recruiting process that takes longer than three rounds.',
    '',
    'Technical information:',
    '',
    '*** STOP: 0x0000C0DE (0xFABE2017, 0x00000009, 0x0000CAFE, 0x00000000)',
    '',
    '***  FABER.SYS - Address FABE2017 base at FABE0000, DateStamp 5a1c0de5',
    '',
    '',
    'Press any key to restart_',
  ].join('\n');
  const screen = document.createElement('pre');
  screen.className = 'term__bsod';
  screen.textContent = text;
  await overlay(term, signal, screen);
}

/** Idle screensaver: the prompt bounces around the screen until a key, tap or mouse move. */
export async function screensaver(term, signal) {
  const root = term.dom.root;
  const canvas = document.createElement('canvas');
  canvas.className = 'term__matrix';
  const ctx = canvas.getContext('2d');
  const colors = ['#33ff66', '#61d6d6', '#f9f1a5', '#e74856', '#b4009e', '#3b78ff', '#ffb000', '#f2f2f2'];
  const label = 'C:\\Faber>';
  const font = 'bold 40px "Share Tech Mono", Consolas, monospace';
  let w = 0;
  let h = 0;
  const resize = () => { w = canvas.width = root.clientWidth; h = canvas.height = root.clientHeight; };
  resize();
  addEventListener('resize', resize);
  ctx.font = font;
  const tw = ctx.measureText(label).width;
  const th = 40;
  let x = Math.random() * Math.max(1, w - tw);
  let y = th + Math.random() * Math.max(1, h - th);
  let dx = 2;
  let dy = 2;
  let color = 0;

  // A mouse that moves more than a little wakes it up, like a real screensaver.
  let start = null;
  let wake;
  const woken = new Promise((resolve) => { wake = resolve; });
  const onMove = (e) => {
    start ??= [e.clientX, e.clientY];
    if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 12) wake();
  };
  root.addEventListener('pointermove', onMove);

  let raf;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    x += dx;
    y += dy;
    let bounced = false;
    if (x <= 0 || x + tw >= w) { dx = -dx; x = Math.max(0, Math.min(x, w - tw)); bounced = true; }
    if (y - th <= 0 || y + 8 >= h) { dy = -dy; y = Math.max(th, Math.min(y, h - 8)); bounced = true; }
    if (bounced) color = (color + 1) % colors.length;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.font = font;
    ctx.fillStyle = colors[color];
    ctx.fillText(label, x, y);
  };
  raf = requestAnimationFrame(frame);
  try {
    await overlay(term, signal, canvas, { until: woken });
  } finally {
    cancelAnimationFrame(raf);
    removeEventListener('resize', resize);
    root.removeEventListener('pointermove', onMove);
  }
}

/** CRT power-off; resolves after a key (or automatically when `restart`). */
export async function powerOff(term, signal, { restart = false } = {}) {
  const root = term.dom.root;
  root.classList.add('is-off');
  try {
    await sleep(reducedMotion() ? 50 : 700, signal);
    if (restart) await sleep(900, signal);
    else await term.waitKey(signal);
  } finally {
    root.classList.remove('is-off');
    term.clear();
  }
}
