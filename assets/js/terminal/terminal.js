// Terminal I/O: rendering output, the input line, caret, history, completion and key bindings.
// Knows nothing about commands — it calls `execute(line, ctx)` and `complete(...)`.

const MAX_LINES = 1500;
const HISTORY_KEY = 'cf:history';
const HISTORY_MAX = 100;

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const isTouch = () => matchMedia('(pointer: coarse)').matches;

export class AbortedError extends Error {
  constructor() { super('aborted'); this.name = 'AbortedError'; }
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortedError());
    const onAbort = () => { clearTimeout(t); reject(new AbortedError()); };
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode etc. */ }
  },
};
export { store };

/** Element factory: el('span', {className: 'x'}, 'text', child) */
export function el(tag, { dataset, ...props } = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  if (dataset) Object.assign(node.dataset, dataset);
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

export class Terminal {
  constructor(dom, { execute, complete }) {
    this.dom = dom;
    this.execute = execute;
    this.complete = complete;
    this.history = store.get(HISTORY_KEY, []);
    this.histIndex = this.history.length;
    this.draft = '';
    this.job = null;          // AbortController of the running command
    this.keyWaiters = [];     // resolvers waiting for "press any key"
    this.tab = null;          // tab-completion cycling state
    this.phase = 0;           // flips to restart the caret blink animation
    this.prompt = '';
    this.bind();
    this.renderCaret();
  }

  /* ---------------- output ---------------- */

  print(content = '', className = '') {
    const line = el('div', { className: className ? `line ${className}` : 'line' });
    if (typeof content === 'string') line.textContent = content;
    else line.append(...[content].flat().filter((c) => c != null));
    this.dom.output.append(line);
    this.trim();
    this.scrollToBottom();
    return line;
  }

  /** A clickable command inside output, e.g. `dir` names. */
  cmd(label, command = label, className = '') {
    return el('button', { type: 'button', className: `t-cmd ${className}`.trim(), textContent: label, title: command, dataset: { cmd: command } });
  }

  link(label, href) {
    const external = /^https?:/.test(href);
    return el('a', { className: 't-link', href, textContent: label, ...(external ? { target: '_blank', rel: 'noopener' } : {}) });
  }

  clear() { this.dom.output.replaceChildren(); }

  trim() {
    const out = this.dom.output;
    while (out.childElementCount > MAX_LINES) out.firstElementChild.remove();
  }

  scrollToBottom() {
    const s = this.dom.screen;
    s.scrollTop = s.scrollHeight;
    this.keepCursorVisible();
  }

  /**
   * Mobile keyboards can cover the bottom of the terminal even after it is resized (iOS doesn't
   * always report or apply the new size in time). Measure the cursor line against the area the
   * keyboard leaves visible, and if it is covered, pad the bottom of the screen and scroll it into view.
   */
  keepCursorVisible() {
    const vv = window.visualViewport;
    const s = this.dom.screen;
    if (!vv || Math.abs(vv.scale - 1) > 0.01) return;
    const visibleBottom = vv.offsetTop + vv.height;
    const pad = Math.max(0, Math.ceil(s.getBoundingClientRect().bottom - visibleBottom));
    s.style.setProperty('--kb-pad', `${pad}px`);
    const line = this.dom.input.closest('.term__input') ?? this.dom.input;
    const over = line.getBoundingClientRect().bottom - visibleBottom;
    if (over > 0) s.scrollTop += Math.ceil(over);
  }

  get lineCount() { return this.dom.output.childElementCount; }

  /* ---------------- prompt / title ---------------- */

  setPrompt(text) {
    this.prompt = text;
    this.dom.prompt.textContent = text;
  }

  setTitle(text) {
    this.dom.title.textContent = text;
    document.title = text;
  }

  /* ---------------- input ---------------- */

  /**
   * Focuses the input. Pass `fromTap` when called inside a click/tap handler: mobile browsers only
   * open the on-screen keyboard when focus moves during a user gesture, so an input that was already
   * focused programmatically is blurred first to make the keyboard appear.
   */
  focus({ fromTap = false } = {}) {
    const input = this.dom.input;
    if (fromTap && document.activeElement === input) input.blur();
    // preventScroll: don't yank the page when the user clicks into the output
    input.focus({ preventScroll: true });
    this.renderCaret();
  }

  /** Programmatic focus (after a command, on load). Skipped on touch devices unless the keyboard is already up. */
  autoFocus() {
    if (isTouch() && document.activeElement !== this.dom.input) return;
    this.focus();
  }

  get value() { return this.dom.input.value; }
  set value(v) {
    const input = this.dom.input;
    input.value = v;
    input.setSelectionRange(v.length, v.length);
    this.renderCaret();
  }

  renderCaret() {
    const { input, caret } = this.dom;
    const pos = input.selectionEnd ?? input.value.length;
    caret.style.setProperty('--col', pos);
    caret.style.setProperty('--scroll', `${input.scrollLeft}px`);
    caret.classList.toggle('is-selecting', input.selectionStart !== input.selectionEnd);
    this.phase ^= 1;
    caret.dataset.phase = this.phase;
  }

  bind() {
    const { input, screen, root } = this.dom;
    const caret = () => requestAnimationFrame(() => this.renderCaret());

    input.addEventListener('keydown', (e) => this.onKeyDown(e));
    input.addEventListener('input', () => {
      if (this.job) input.value = ''; // some mobile keyboards ignore beforeinput cancellation
      this.tab = null;
      caret();
    });
    // While a command runs, swallow typing without making the input read-only
    // (read-only would dismiss the mobile keyboard after every command).
    input.addEventListener('beforeinput', (e) => { if (this.job) e.preventDefault(); });
    for (const ev of ['keyup', 'click', 'focus', 'blur', 'select']) input.addEventListener(ev, caret);
    document.addEventListener('selectionchange', () => { if (document.activeElement === input) caret(); });

    // Click anywhere in the terminal focuses the input — unless the user is selecting text to copy.
    // `click` (not mouseup) so mobile browsers treat it as a user gesture and open the keyboard.
    screen.addEventListener('click', (e) => {
      if (e.target.closest('a, button')) return;
      if (!String(getSelection())) this.focus({ fromTap: true });
    });

    // Clickable commands in output and the quick-command chips.
    root.addEventListener('click', (e) => {
      const target = e.target.closest('[data-cmd]');
      if (!target) return;
      e.preventDefault();
      if (this.job) return;
      this.typeAndRun(target.dataset.cmd);
    });

    // "Press any key" also accepts a tap on mobile.
    root.addEventListener('pointerdown', () => this.resolveKey(''));

    // Fit the terminal to the visible viewport so the mobile keyboard never covers the prompt.
    // iOS Safari overlays the keyboard without shrinking 100dvh or fixed elements, so track the
    // visual viewport's height and offset instead.
    const vv = window.visualViewport;
    if (vv) {
      const fit = () => {
        const zoomed = Math.abs(vv.scale - 1) > 0.01; // leave pinch-zoom alone
        root.style.setProperty('--vv-height', zoomed ? '' : `${vv.height}px`);
        root.style.setProperty('--vv-top', zoomed ? '' : `${vv.offsetTop}px`);
        if (!zoomed && document.activeElement === this.dom.input) this.scrollToBottom();
      };
      // iOS can report the final keyboard size late, so check again once the animation settles.
      let settle;
      const onChange = () => { fit(); clearTimeout(settle); settle = setTimeout(fit, 350); };
      vv.addEventListener('resize', onChange);
      vv.addEventListener('scroll', onChange);
      input.addEventListener('focus', () => { clearTimeout(settle); settle = setTimeout(fit, 350); });
      fit();
    }
  }

  onKeyDown(e) {
    const ctrl = e.ctrlKey || e.metaKey;

    if (this.job) {
      e.preventDefault();
      if ((ctrl && e.key.toLowerCase() === 'c') || (e.key === 'Escape' && !this.keyWaiters.length)) {
        this.job.abort();
      } else if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
        this.resolveKey(e.key);
      }
      return;
    }

    if (e.key !== 'Tab') this.tab = null;

    if (ctrl && e.key.toLowerCase() === 'c') {
      // Let a real copy happen if text is selected; otherwise behave like a shell interrupt.
      if (String(getSelection()) || this.dom.input.selectionStart !== this.dom.input.selectionEnd) return;
      e.preventDefault();
      this.print(`${this.prompt}${this.value}^C`, 'echo');
      this.value = '';
      return;
    }
    if (ctrl && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      this.clear();
      return;
    }

    switch (e.key) {
      case 'Enter':
        e.preventDefault();
        this.submit();
        break;
      case 'ArrowUp':
        e.preventDefault();
        this.historyStep(-1);
        break;
      case 'ArrowDown':
        e.preventDefault();
        this.historyStep(1);
        break;
      case 'Tab':
        e.preventDefault();
        this.completeStep(e.shiftKey ? -1 : 1);
        break;
      case 'Escape': // cmd.exe: Esc clears the line
        e.preventDefault();
        this.value = '';
        break;
      case 'F3': // cmd.exe: F3 recalls the last command
        e.preventDefault();
        if (this.history.length) this.value = this.history.at(-1);
        break;
      case 'PageUp':
      case 'PageDown': {
        e.preventDefault();
        const s = this.dom.screen;
        s.scrollBy({ top: (e.key === 'PageUp' ? -1 : 1) * s.clientHeight * 0.9 });
        break;
      }
    }
  }

  historyStep(dir) {
    if (!this.history.length) return;
    if (this.histIndex === this.history.length) this.draft = this.value;
    const next = Math.min(this.history.length, Math.max(0, this.histIndex + dir));
    if (next === this.histIndex) return;
    this.histIndex = next;
    this.value = next === this.history.length ? this.draft : this.history[next];
  }

  pushHistory(line) {
    if (line.trim() && line !== this.history.at(-1)) {
      this.history.push(line);
      if (this.history.length > HISTORY_MAX) this.history.splice(0, this.history.length - HISTORY_MAX);
      store.set(HISTORY_KEY, this.history);
    }
    this.histIndex = this.history.length;
    this.draft = '';
  }

  clearHistory() {
    this.history = [];
    this.histIndex = 0;
    store.set(HISTORY_KEY, []);
  }

  /** cmd.exe-style completion: Tab cycles through matches, Shift+Tab goes back. */
  completeStep(dir) {
    const input = this.dom.input;
    if (!this.tab) {
      const caretPos = input.selectionStart;
      const before = input.value.slice(0, caretPos);
      const after = input.value.slice(caretPos);
      // Token under the caret: from the last unquoted space (or an opening quote).
      let start = 0;
      let quoted = false;
      for (let i = 0; i < before.length; i++) {
        if (before[i] === '"') { quoted = !quoted; if (quoted) start = i; }
        else if (before[i] === ' ' && !quoted) start = i + 1;
      }
      const token = before.slice(start).replace(/"/g, '');
      const head = before.slice(0, start);
      const matches = this.complete(token, head.trim());
      if (!matches.length) return;
      this.tab = { head, after, matches, i: dir > 0 ? -1 : 0 };
    }
    const t = this.tab;
    t.i = (t.i + dir + t.matches.length) % t.matches.length;
    let m = t.matches[t.i];
    if (m.includes(' ')) m = `"${m}"`;
    input.value = t.head + m + t.after;
    const pos = (t.head + m).length;
    input.setSelectionRange(pos, pos);
    this.renderCaret();
  }

  /* ---------------- running commands ---------------- */

  async submit() {
    const line = this.value;
    this.value = '';
    this.print(this.prompt + line, 'echo');
    this.pushHistory(line);
    await this.run(line);
  }

  /** Types a command visibly (like a human), then runs it. Used by clickable output. */
  async typeAndRun(command) {
    if (this.job) return;
    this.autoFocus();
    // On touch devices run instantly: a typing delay would expire the tap's user activation,
    // which browsers require for opening tabs (e.g. resume.pdf).
    if (!reducedMotion() && !isTouch()) {
      this.value = '';
      for (const ch of command) {
        this.value += ch;
        await sleep(12);
      }
    } else {
      this.value = command;
    }
    await this.submit();
  }

  run(line) {
    return this.task((signal) => this.execute(line, { signal }));
  }

  /** Runs any async work as a cancellable "job": input locked, Ctrl+C aborts. */
  async task(fn, { blankAfter = true } = {}) {
    const job = new AbortController();
    this.job = job;
    this.dom.root.classList.add('is-busy');
    const before = this.lineCount;
    try {
      await fn(job.signal);
    } catch (err) {
      if (err instanceof AbortedError || job.signal.aborted) this.print('^C');
      else { console.error(err); this.print(`Unexpected error: ${err.message}`, 'err'); }
    } finally {
      this.job = null;
      this.keyWaiters.forEach((w) => w.reject(new AbortedError()));
      this.keyWaiters = [];
      this.dom.root.classList.remove('is-busy');
      // cmd.exe leaves a blank line between output and the next prompt.
      if (blankAfter && this.lineCount > before) this.print('');
      this.scrollToBottom();
      this.autoFocus();
    }
  }

  /** Resolves with the next key pressed (or '' for a tap). Rejects if the job is aborted. */
  waitKey(signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new AbortedError());
      this.keyWaiters.push({ resolve, reject });
    });
  }

  resolveKey(key) {
    const w = this.keyWaiters.shift();
    w?.resolve(key);
  }
}
