// Visual effects: boot sequence, matrix rain, CRT power-off. All respect prefers-reduced-motion.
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
