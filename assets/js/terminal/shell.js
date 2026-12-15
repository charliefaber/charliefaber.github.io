// The command interpreter: a cmd.exe look-alike for C:\Faber, with Unix names as aliases.
import { el, sleep, store, reducedMotion, AbortedError } from './terminal.js';
import { buildFileSystem, formatPath, parseDay, isYear, fmtMonth } from './fs.js';
import * as fx from './effects.js';

const NOT_RECOGNIZED = (name) => `'${name}' is not recognized as an internal or external command,\noperable program or batch file.`;
const NO_FILE = 'The system cannot find the file specified.';
const NO_PATH = 'The system cannot find the path specified.';
const DENIED = 'Access is denied.';
const SERIAL = 'C0DE-F4BE';

// cmd.exe "color" palette (Campbell), with a brighter phosphor green for A.
const PALETTE = {
  0: '#0c0c0c', 1: '#0037da', 2: '#13a10e', 3: '#3a96dd', 4: '#c50f1f', 5: '#881798', 6: '#c19c00', 7: '#cccccc',
  8: '#767676', 9: '#3b78ff', a: '#33ff66', b: '#61d6d6', c: '#e74856', d: '#b4009e', e: '#f9f1a5', f: '#f2f2f2',
};
const THEMES = {
  green: ['#000000', '#33ff66'],
  amber: ['#0a0700', '#ffb000'],
  classic: ['#0c0c0c', '#cccccc'],
  blue: ['#0037da', '#f2f2f2'],
  paper: ['#f4f1e8', '#1d2b1f'],
};
const DEFAULT_COLORS = THEMES.green;

const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const num = (n) => n.toLocaleString('en-US');
const fmtDate = (d) => d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
const fmtTime = (d) => d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
const weekday = (d) => d.toLocaleDateString('en-US', { weekday: 'short' });

/** Splits on whitespace, honoring "double quotes". */
export function tokenize(str) {
  const out = [];
  const re = /"([^"]*)"?|(\S+)/g;
  let m;
  while ((m = re.exec(str))) out.push(m[1] ?? m[2]);
  return out;
}

/** Splits `a & b && c | d` outside quotes. Returns [{ op, text }] for chains; pipes stay inside text. */
function splitOutsideQuotes(str, sepRe) {
  const parts = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '"') quoted = !quoted;
    if (!quoted) {
      const m = str.slice(i).match(sepRe);
      if (m) { parts.push({ text: cur, op: m[0].trim() }); cur = ''; i += m[0].length - 1; continue; }
    }
    cur += ch;
  }
  parts.push({ text: cur, op: null });
  return parts;
}

export function createShell({ term, data, actions }) {
  const r = data.resume;
  const fs = buildFileSystem(data);
  const bootTime = new Date();
  const state = {
    cwd: [...fs.home],
    echo: true,
    env: {
      USERNAME: 'charlie', USERDOMAIN: 'FABER', COMPUTERNAME: 'FABER-PC', OS: 'Faber_OS',
      USERPROFILE: 'C:\\Faber', HOMEDRIVE: 'C:', HOMEPATH: '\\Faber', PROMPT: '$P$G',
      PATH: 'C:\\Faber;C:\\Windows\\system32', PATHEXT: '.COM;.EXE;.BAT;.TXT;.PDF',
      COMSPEC: 'C:\\Windows\\system32\\cmd.exe', PROCESSOR_ARCHITECTURE: 'AMD64',
      NUMBER_OF_PROCESSORS: String(navigator.hardwareConcurrency || 4),
      ROLE: r.role, EMAIL: r.email,
    },
    colors: store.get('cf:colors', DEFAULT_COLORS),
    crt: store.get('cf:crt', true),
  };

  const cwdPath = () => formatPath(state.cwd);
  const dynamicEnv = () => ({
    CD: cwdPath(), DATE: `${weekday(new Date())} ${fmtDate(new Date())}`, TIME: new Date().toLocaleTimeString('en-GB'),
    RANDOM: String((Math.random() * 32768) | 0), ERRORLEVEL: '0',
  });
  const getEnv = (name) => {
    const key = name.toUpperCase();
    return dynamicEnv()[key] ?? Object.entries(state.env).find(([k]) => k.toUpperCase() === key)?.[1];
  };
  const expand = (s) => s.replace(/%([^%\s]+)%/g, (m, name) => getEnv(name) ?? m);

  /* ---------- prompt & appearance ---------- */

  function renderPrompt() {
    if (!state.echo) return term.setPrompt('');
    const now = new Date();
    const codes = { P: cwdPath(), G: '>', L: '<', B: '|', Q: '=', S: ' ', $: '$', N: 'C', D: `${weekday(now)} ${fmtDate(now)}`, T: now.toLocaleTimeString('en-GB'), V: `Faber OS [Version ${fx.VERSION}]`, _: '\n' };
    term.setPrompt((state.env.PROMPT || '$P$G').replace(/\$(.)/g, (m, c) => codes[c.toUpperCase()] ?? ''));
  }

  function applyAppearance() {
    const [bg, fg] = state.colors;
    term.dom.root.style.setProperty('--t-bg', bg);
    term.dom.root.style.setProperty('--t-fg', fg);
    term.dom.root.classList.toggle('crt', !!state.crt);
  }

  function setColors(pair) {
    state.colors = pair;
    store.set('cf:colors', pair);
    applyAppearance();
  }

  /* ---------- output plumbing (supports `| findstr` capture) ---------- */

  const screenIO = {
    print: (c, cls) => term.print(c, cls),
    cmd: (...a) => term.cmd(...a),
    link: (...a) => term.link(...a),
    interactive: true,
  };
  function captureIO() {
    const lines = [];
    return {
      lines,
      print: (c = '') => { lines.push(...(typeof c === 'string' ? c : el('span', {}, c).textContent).split('\n')); },
      cmd: (label) => label,
      link: (label) => label,
      interactive: false,
    };
  }

  /* ---------- commands ---------- */

  const commands = new Map();
  const aliases = new Map();
  /** def(name, summary, usage, run, { aliases, hidden, group }) */
  const def = (name, summary, usage, run, opts = {}) => {
    const c = { name, summary, usage, run, group: 'cmd', ...opts };
    commands.set(name, c);
    for (const a of opts.aliases || []) aliases.set(a, { to: name, map: null });
  };
  /** Unix alias that rewrites arguments, e.g. ls -la → dir /a */
  const alias = (name, to, map = null) => aliases.set(name, { to, map });

  def('help', 'Provides help information for commands.', 'HELP [command]\n\n    command - displays help information on that command.', (args, { io }) => {
    if (args[0]) return showHelp(args[0], io);
    const row = (c) => io.print([io.cmd(c.name.toUpperCase(), c.name), ' '.repeat(Math.max(1, 14 - c.name.length)), c.summary]);
    io.print('For more information on a specific command, type HELP command-name');
    for (const c of commands.values()) if (c.group === 'cmd' && !c.hidden) row(c);
    io.print('');
    io.print('PORTFOLIO COMMANDS', 'accent');
    for (const c of commands.values()) if (c.group === 'portfolio' && !c.hidden) row(c);
    io.print('');
    io.print('Unix habits welcome: ls, cat, clear, pwd, man, open, history, neofetch... all work as aliases.', 'dim');
    io.print('Keys: Tab complete · ↑/↓ history · F3 last command · Esc clear line · Ctrl+C cancel · Ctrl+L clear', 'dim');
  });

  function showHelp(name, io) {
    const c = lookup(name);
    if (!c) return io.print(`This command is not supported by the help utility.  Try "${name} /?".`);
    io.print(`${c.summary}\n\n${c.usage}`);
  }

  def('cd', 'Displays the name of or changes the current directory.', 'CD [drive:][path]\nCD [..]\n\n  ..   Specifies that you want to change to the parent directory.\n\nType CD without parameters to display the current drive and directory.', (args, { io, rest }) => {
    const target = rest.replace(/^\/d\s*/i, '').trim();
    if (!target) return io.print(cwdPath());
    const res = fs.resolve(state.cwd, target);
    if (res?.locked || res?.node?.locked) return io.print(DENIED);
    if (!res?.node) return io.print(NO_PATH);
    if (res.node.type !== 'dir') return io.print('The directory name is invalid.');
    state.cwd = res.segs;
  }, { aliases: ['chdir'] });
  alias('pwd', 'cd', () => []);

  def('dir', 'Displays a list of files and subdirectories in a directory.', 'DIR [drive:][path] [/A] [/B] [/W]\n\n  /A  Displays hidden files too.\n  /B  Uses bare format (no heading information or summary).\n  /W  Uses wide list format.', (args, { io }) => {
    const flags = args.filter((a) => a.startsWith('/')).map((a) => a.toLowerCase());
    const target = args.find((a) => !a.startsWith('/')) ?? '';
    const res = fs.resolve(state.cwd, target);
    if (res?.locked || res?.node?.locked) return io.print(DENIED);
    if (!res?.node) return io.print('File Not Found');
    const listing = res.node.type === 'dir' ? res.node : null;
    const segs = listing ? res.segs : res.segs.slice(0, -1);
    const all = flags.some((f) => f.startsWith('/a'));
    const entries = (listing ? [...listing.children.values()] : [res.node])
      .filter((n) => all || !n.hidden)
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    const rel = (n) => (target && listing ? `${target.replace(/[\\/]+$/, '')}\\${n.name}` : n.name);
    const open = (n) => (n.type === 'dir' ? `cd ${quote(rel(n))}` : n.binary ? `start ${quote(rel(n))}` : `type ${quote(rel(n))}`);

    if (flags.includes('/b')) { entries.forEach((n) => io.print(io.cmd(n.name, open(n)))); return; }

    io.print(' Volume in drive C is FABER');
    io.print(` Volume Serial Number is ${SERIAL}`);
    io.print('');
    io.print(` Directory of ${formatPath(segs)}`);
    io.print('');

    if (flags.includes('/w')) {
      const names = entries.map((n) => (n.type === 'dir' ? `[${n.name}]` : n.name));
      if (listing && segs.length) names.unshift('[.]', '[..]');
      const width = Math.max(...names.map((n) => n.length), 0) + 2;
      const perRow = Math.max(1, Math.floor(76 / width));
      for (let i = 0; i < names.length; i += perRow) {
        io.print(names.slice(i, i + perRow).map((label) => {
          const n = entries.find((e) => label === e.name || label === `[${e.name}]`);
          return n ? [io.cmd(label, open(n)), ' '.repeat(width - label.length)] : pad(label, width);
        }).flat());
      }
    } else {
      const stamp = (d) => `${fmtDate(d)}  ${fmtTime(d)}`;
      if (listing && segs.length) {
        io.print(`${stamp(listing.mtime)}    <DIR>          .`);
        io.print(`${stamp(listing.mtime)}    <DIR>          ..`);
      }
      for (const n of entries) {
        const meta = n.type === 'dir' ? `${stamp(n.mtime)}    <DIR>          ` : `${stamp(n.mtime)} ${lpad(num(n.size), 17)} `;
        io.print([meta, io.cmd(n.name, open(n))]);
      }
    }
    const files = entries.filter((n) => n.type === 'file');
    const dirs = entries.length - files.length + (listing && segs.length ? 2 : 0);
    io.print(`${lpad(files.length, 16)} File(s) ${lpad(num(files.reduce((s, f) => s + f.size, 0)), 14)} bytes`);
    io.print(`${lpad(dirs, 16)} Dir(s) ${lpad(num(1337 * 1024 ** 2), 15)} bytes free`);
  });
  alias('ls', 'dir', (args) => {
    const f = args.filter((a) => a.startsWith('-')).join('');
    return [...args.filter((a) => !a.startsWith('-')), ...(f.includes('l') ? [] : ['/w']), ...(f.includes('a') ? ['/a'] : [])];
  });
  alias('ll', 'dir', (args) => args.filter((a) => !a.startsWith('-')));

  def('type', 'Displays the contents of a text file or files.', 'TYPE [drive:][path]filename', (args, { io }) => {
    if (!args.length) return io.print('The syntax of the command is incorrect.');
    for (const name of args.filter((a) => !a.startsWith('-'))) {
      const res = fs.resolve(state.cwd, name);
      if (!res?.node) { io.print(NO_FILE); continue; }
      if (res.node.type === 'dir' || res.locked) { io.print(DENIED); continue; }
      if (args.length > 1) io.print(`\n${name}\n\n`);
      if (res.node.binary) {
        io.print('%PDF-1.7\n%âãÏÓ\n1 0 obj <</Type /Catalog /Pages 2 0 R>> ÿØÿà\u0000JFIF ... [binary data]', 'dim');
        io.print(['Tip: run ', io.cmd(`start ${res.node.name}`), ' to open it.']);
        continue;
      }
      io.print(res.node.content);
    }
  }, { aliases: ['more'] });
  alias('cat', 'type');
  alias('less', 'type');
  alias('notepad', 'type');

  def('tree', 'Graphically displays the folder structure of a drive or path.', 'TREE [drive:][path] [/F] [/A]\n\n   /F   Display the names of the files in each folder.\n   /A   Use ASCII instead of extended characters.', (args, { io }) => {
    const flags = args.map((a) => a.toLowerCase());
    const withFiles = flags.includes('/f');
    const ascii = flags.includes('/a');
    const res = fs.resolve(state.cwd, args.find((a) => !a.startsWith('/')) ?? '');
    if (!res?.node || res.node.type !== 'dir' || res.node.locked) return io.print(`Invalid path - ${args[0] ?? ''}`);
    const [T, L, V, H] = ascii ? ['+', '\\', '|', '-'] : ['├', '└', '│', '─'];
    const out = [`Folder PATH listing for volume FABER`, `Volume serial number is ${SERIAL}`, formatPath(res.segs).toUpperCase()];
    const walk = (node, prefix) => {
      const kids = [...node.children.values()].filter((n) => !n.hidden).sort((a, b) => a.name.localeCompare(b.name));
      const dirs = kids.filter((n) => n.type === 'dir');
      if (withFiles) {
        const files = kids.filter((n) => n.type === 'file');
        files.forEach((f) => out.push(`${prefix}${dirs.length ? V : ' '}   ${f.name}`));
        if (files.length) out.push(`${prefix}${dirs.length ? V : ''}`);
      }
      dirs.forEach((d, i) => {
        const last = i === dirs.length - 1;
        out.push(`${prefix}${last ? L : T}${H.repeat(3)}${d.name}`);
        if (!d.locked) walk(d, prefix + (last ? '    ' : `${V}   `));
      });
    };
    walk(res.node, '');
    if (out.length === 3) out.push('No subfolders exist');
    io.print(out.join('\n'), 'box');
  });

  def('cls', 'Clears the screen.', 'CLS', () => term.clear());
  alias('clear', 'cls');

  def('echo', 'Displays messages, or turns command-echoing on or off.', 'ECHO [ON | OFF]\nECHO [message]\nECHO.            prints an empty line', (args, { io, rest }) => {
    const text = rest;
    if (!text.trim()) return io.print(`ECHO is ${state.echo ? 'on' : 'off'}.`);
    if (/^(on|off)$/i.test(text.trim())) { state.echo = /on/i.test(text); return; }
    io.print(text);
  });

  def('ver', 'Displays the Faber OS version.', 'VER', (args, { io }) => io.print(`\nFaber OS [Version ${fx.VERSION}]`));
  alias('uname', 'ver');
  alias('winver', 'ver');

  def('whoami', 'Displays the current user.', 'WHOAMI', (a, { io }) => io.print('faber\\charlie'));
  def('hostname', 'Prints the name of the current host.', 'HOSTNAME', (a, { io }) => io.print('FABER-PC'));

  def('date', 'Displays the date.', 'DATE [/T]', (args, { io }) => {
    const now = new Date();
    if (args[0] && args[0].toLowerCase() !== '/t') return io.print('A required privilege is not held by the client.');
    io.print(args[0] ? `${weekday(now)} ${fmtDate(now)}` : `The current date is: ${weekday(now)} ${fmtDate(now)}`);
  });
  def('time', 'Displays the system time.', 'TIME [/T]', (args, { io }) => {
    const now = new Date();
    if (args[0] && args[0].toLowerCase() !== '/t') return io.print('A required privilege is not held by the client.');
    io.print(args[0] ? fmtTime(now) : `The current time is: ${now.toLocaleTimeString('en-GB')}.${String(now.getMilliseconds()).slice(0, 2).padStart(2, '0')}`);
  });

  def('title', 'Sets the window title for the command prompt window.', 'TITLE [string]', (a, { rest }) => term.setTitle(rest.trim() || 'C:\\Faber\\cmd.exe'));

  def('color', 'Sets the default console foreground and background colors.', 'COLOR [attr]\n\n  attr  Two hex digits: the first is the background, the second the foreground.\n\n    0 = Black       8 = Gray\n    1 = Blue        9 = Light Blue\n    2 = Green       A = Light Green\n    3 = Aqua        B = Light Aqua\n    4 = Red         C = Light Red\n    5 = Purple      D = Light Purple\n    6 = Yellow      E = Light Yellow\n    7 = White       F = Bright White\n\nExample: "COLOR 0E" — light yellow on black. COLOR with no argument restores the default.', (args, { io }) => {
    if (!args[0]) return setColors(DEFAULT_COLORS);
    const m = /^([0-9a-f])([0-9a-f])$/i.exec(args[0]);
    if (!m) return showHelp('color', io);
    const [bg, fg] = [m[1].toLowerCase(), m[2].toLowerCase()];
    if (bg === fg) return; // cmd.exe silently refuses identical colors
    setColors([PALETTE[bg], PALETTE[fg]]);
  });

  def('prompt', 'Changes the command prompt.', 'PROMPT [text]\n\n  $P  Current drive and path    $G  > (greater-than sign)\n  $D  Current date              $T  Current time\n  $N  Current drive             $V  Version number\n  $_  Carriage return/linefeed  $$  $ (dollar sign)\n\nType PROMPT without parameters to reset the prompt to $P$G (C:\\Faber>).', (a, { rest }) => {
    state.env.PROMPT = rest.trim() || '$P$G';
  });

  def('set', 'Displays or sets environment variables.', 'SET [variable=[string]]', (args, { io, rest }) => {
    const eq = rest.indexOf('=');
    if (eq > 0) {
      const name = rest.slice(0, eq).trim();
      const value = rest.slice(eq + 1);
      if (value) state.env[name] = value; else delete state.env[name];
      return;
    }
    const prefix = rest.trim().toUpperCase();
    const all = { ...state.env };
    const rows = Object.entries(all).filter(([k]) => k.toUpperCase().startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b));
    if (!rows.length) return io.print(`Environment variable ${rest.trim()} not defined`);
    rows.forEach(([k, v]) => io.print(`${k}=${v}`));
  });
  alias('env', 'set');
  alias('printenv', 'set');
  alias('export', 'set');

  def('doskey', 'Recalls command history.', 'DOSKEY /HISTORY\nDOSKEY /REINSTALL   clears the history', (args, { io }) => {
    const f = (args[0] || '').toLowerCase();
    if (f === '/history') return term.history.forEach((h) => io.print(h));
    if (f === '/reinstall') return term.clearHistory();
    showHelp('doskey', io);
  });
  alias('history', 'doskey', (args) => (args[0] === '-c' ? ['/reinstall'] : ['/history']));

  def('start', 'Opens a file, URL or a new window.', 'START [file | url | github | email | resume]\n\nExamples:\n  start resume.pdf\n  start github\n  start https://charliefaber.com', (args, { io, rest }) => {
    const target = rest.trim().replace(/^"|"$/g, '');
    if (!target) { window.open('/?terminal', '_blank', 'noopener'); return; }
    const shortcuts = {
      github: `https://github.com/${r.github}`,
      email: `mailto:${r.email}`, mail: `mailto:${r.email}`,
      resume: r.resume_pdf, cv: r.resume_pdf,
      site: '/?site', blog: '/#blog',
    };
    let url = shortcuts[target.toLowerCase()];
    if (!url && /^(https?:|mailto:)/i.test(target)) url = target;
    if (!url) {
      const res = fs.resolve(state.cwd, target);
      if (!res?.node) return io.print(`The system cannot find the file ${target}.`);
      if (res.node.url) url = res.node.url;
      else if (res.node.type === 'file') return io.print(res.node.content);
      else return run(`cd ${quote(target)}`, { io });
    }
    if (/\.pdf$/i.test(url)) url += '#page=1'; // open PDFs at the top of page 1
    io.print(['Opening ', io.link(url.replace(/^mailto:|^https?:\/\//, '').replace('#page=1', ''), url), '...']);
    if (url.startsWith('mailto:')) { location.href = url; return; }
    const win = window.open(url, '_blank');
    if (win) win.opener = null;
    else location.assign(url); // popup blocked (common on mobile): open in this tab instead
  });
  alias('open', 'start');
  alias('xdg-open', 'start');
  alias('explorer', 'start');

  def('systeminfo', 'Displays machine-specific properties and configuration.', 'SYSTEMINFO', (a, { io }) => {
    const first = r.experience.at(-1);
    const rows = [
      ['Host Name', 'FABER-PC'],
      ['OS Name', 'Faber OS'],
      ['OS Version', `${fx.VERSION} Build ${fx.VERSION.split('.').at(-1)}`],
      ['OS Manufacturer', r.name],
      ['Registered Owner', r.name],
      ['Registered Organization', r.experience[0].company],
      ['Original Install Date', `${parseDay(first.start).toLocaleDateString('en-US')}, 9:00:00 AM`],
      ['System Boot Time', bootTime.toLocaleString('en-US')],
      ['System Model', r.role],
      ['System Type', 'x64-based Engineer'],
      ['Processor(s)', `${state.env.NUMBER_OF_PROCESSORS} Processor(s) Installed (yours, not mine).`],
      ['Time Zone', Intl.DateTimeFormat().resolvedOptions().timeZone],
      ['Hotfix(s)', `${r.certifications.length} Hotfix(s) Installed.`],
      ...r.certifications.map((c, i) => ['', `[${String(i + 1).padStart(2, '0')}]: ${c}`]),
      ['Network Card(s)', `1 NIC(s) Installed: github.com/${r.github}`],
    ];
    rows.forEach(([k, v]) => io.print(`${pad(k ? `${k}:` : '', 27)}${v}`));
  });

  def('winfetch', 'Shows a summary card (like neofetch).', 'WINFETCH', (a, { io }) => {
    const years = Math.floor((Date.now() - parseDay(r.experience.at(-1).start)) / 3.15576e10);
    const mins = Math.max(1, Math.round((Date.now() - bootTime) / 60000));
    const ms = (r.education.find((e) => /master/i.test(e.degree)) || r.education[0]);
    const art = [
      '  ██████╗ ███████╗',
      ' ██╔════╝ ██╔════╝',
      ' ██║      █████╗  ',
      ' ██║      ██╔══╝  ',
      ' ╚██████╗ ██║     ',
      '  ╚═════╝ ╚═╝     ',
    ].join('\n');
    const info = [
      ['', 'charlie@FABER-PC'],
      ['', '----------------'],
      ['OS', `Faber OS ${fx.VERSION} x64`],
      ['Host', location.host || 'charliefaber.com'],
      ['Kernel', 'Jekyll + vanilla JS (0 deps)'],
      ['Uptime', `${mins} min${mins > 1 ? 's' : ''}`],
      ['Shell', 'cmd.exe (C:\\Faber>)'],
      ['Role', `${r.role} @ ${r.experience[0].company}`],
      ['Experience', `${years}+ years`],
      ['Education', `${ms.degree.replace('Master of Science in Computer Science', 'M.S. CS')}${ms.focus ? ` (${ms.focus})` : ''}, ${ms.school.replace('Georgia Institute of Technology', 'Georgia Tech')}`],
      ['Certs', `${r.certifications.length}× Salesforce`],
      ['Location', r.location],
      ['Resolution', `${screen.width}x${screen.height}`],
    ];
    const infoEl = el('div', { className: 'fetch__info' }, info.map(([k, v]) => el('div', {}, k ? el('span', { className: 'accent' }, `${k}: `) : null, v)));
    const swatches = el('div', { className: 'fetch__swatches', ariaHidden: 'true' }, Object.values(PALETTE).map((c) => {
      const s = el('span');
      s.style.background = c; // CSSOM, allowed by the CSP (unlike inline style attributes)
      return s;
    }));
    if (!io.interactive) { io.print(info.map(([k, v]) => (k ? `${k}: ${v}` : v)).join('\n')); return; }
    io.print(el('div', { className: 'fetch' }, el('pre', { className: 'fetch__art box accent', ariaHidden: 'true' }, art), el('div', {}, infoEl, swatches)));
  }, { group: 'portfolio', aliases: ['neofetch', 'fastfetch', 'screenfetch'] });

  def('ping', 'Sends packets to charliefaber.com and measures the real round trip.', 'PING [-n count] host', async (args, { io, signal }) => {
    const n = Math.max(1, Math.min(20, Number(args[args.findIndex((a) => /^[-/]n$/i.test(a)) + 1]) || 4));
    const host = args.filter((a, i) => !/^[-/]/.test(a) && !/^[-/]n$/i.test(args[i - 1] || ''))[0] || location.hostname || 'charliefaber.com';
    const local = /^(localhost|127\.0\.0\.1|charliefaber\.(com|github\.io))$/i.test(host) || host === location.hostname;
    if (!local) return io.print(`Ping request could not find host ${host}. Please check the name and try again.`);
    io.print(`\nPinging ${host} with 32 bytes of data:`);
    const times = [];
    const stats = () => {
      io.print(`\nPing statistics for ${host}:\n    Packets: Sent = ${times.length}, Received = ${times.length}, Lost = 0 (0% loss),`);
      if (times.length) io.print(`Approximate round trip times in milli-seconds:\n    Minimum = ${Math.min(...times)}ms, Maximum = ${Math.max(...times)}ms, Average = ${Math.round(times.reduce((a, b) => a + b) / times.length)}ms`);
    };
    try {
      for (let i = 0; i < n; i++) {
        const t0 = performance.now();
        await fetch(`/favicon.svg?ping=${Date.now()}`, { method: 'HEAD', cache: 'no-store', signal });
        const ms = Math.max(1, Math.round(performance.now() - t0));
        times.push(ms);
        io.print(`Reply from ${host}: bytes=32 time=${ms}ms TTL=57`);
        if (i < n - 1) await sleep(1000, signal);
      }
    } catch (e) {
      if (signal.aborted) { stats(); throw new AbortedError(); }
      io.print('Request timed out.');
    }
    stats();
  });

  def('cmd', 'Starts a new instance of the command interpreter.', 'CMD', (a, { io }) => banner(io));

  def('exit', 'Quits the terminal and shows the full website.', 'EXIT', () => actions.showSite(), { aliases: ['logout', 'quit'] });

  def('shutdown', 'Shuts down or restarts the computer.', 'SHUTDOWN [/s | /r]\n\n  /s  Shutdown the computer.\n  /r  Full shutdown and restart the computer.', async (args, { io, signal }) => {
    const restart = args.some((a) => /^[-/]r$/i.test(a));
    io.print(restart ? 'Restarting...' : "You're about to be signed off.");
    await sleep(600, signal);
    await fx.powerOff(term, signal, { restart });
    await startup({ forceBoot: true, signal });
  });
  alias('reboot', 'shutdown', () => ['/r']);
  alias('restart', 'shutdown', () => ['/r']);
  alias('poweroff', 'shutdown', () => ['/s']);

  // Write operations — the résumé is read-only.
  for (const name of ['del', 'erase', 'md', 'mkdir', 'rd', 'rmdir', 'copy', 'xcopy', 'move', 'ren', 'rename', 'attrib']) {
    def(name, 'Read-only file system.', `${name.toUpperCase()} [...]`, (args, ctx) => (isNuke(name, args) ? nuke(ctx) : ctx.io.print(DENIED)), { hidden: true });
  }
  alias('rm', 'del');
  alias('touch', 'copy');
  alias('cp', 'copy');
  alias('mv', 'move');

  def('format', 'Formats a disk.', 'FORMAT volume', async (args, ctx) => {
    const { io, signal } = ctx;
    io.print(`\nWARNING, ALL DATA ON NON-REMOVABLE DISK\nDRIVE ${(args[0] || 'C:').toUpperCase()} WILL BE LOST!`);
    const line = io.print('Proceed with Format (Y/N)? ');
    const key = await term.waitKey(signal);
    line.textContent += key.length === 1 ? key.toUpperCase() : '';
    if (key.toLowerCase() === 'y') return nuke(ctx);
    io.print('Format cancelled. Good call.');
  }, { hidden: true });

  // --- Portfolio shortcuts ---
  def('about', 'Who is Charlie?', 'ABOUT', (a, ctx) => run('type C:\\Faber\\about.txt', ctx), { group: 'portfolio' });
  def('resume', 'Opens the PDF résumé.', 'RESUME', (a, ctx) => run('start resume', ctx), { group: 'portfolio', aliases: ['cv'] });
  def('experience', 'Shows professional experience.', 'EXPERIENCE', (a, ctx) => run('type C:\\Faber\\resume\\experience.txt', ctx), { group: 'portfolio' });
  def('contact', 'Shows how to reach me.', 'CONTACT', (a, ctx) => run('type C:\\Faber\\contact.txt', ctx), { group: 'portfolio' });
  def('email', 'Composes an email to Charlie.', 'EMAIL', (a, ctx) => run('start email', ctx), { group: 'portfolio', aliases: ['mail'] });
  def('github', 'Opens GitHub.', 'GITHUB', (a, ctx) => run('start github', ctx), { group: 'portfolio' });
  def('blog', 'Lists blog posts.', 'BLOG', (a, { io }) => {
    if (!data.posts.length) return io.print('No posts yet.');
    data.posts.forEach((p) => io.print([`${p.date}  `, io.link(p.title, p.url)]));
  }, { group: 'portfolio' });
  def('theme', 'Changes terminal colors by name.', `THEME [${Object.keys(THEMES).join(' | ')}]\n\nSee also: COLOR`, (args, { io }) => {
    const t = THEMES[(args[0] || '').toLowerCase()];
    if (!t) return io.print(['Themes: ', ...Object.keys(THEMES).flatMap((n) => [io.cmd(n, `theme ${n}`), ' '])]);
    setColors(t);
  }, { group: 'portfolio' });
  def('crt', 'Toggles the CRT scanline effect.', 'CRT [on | off]', (args) => {
    state.crt = args[0] ? /on/i.test(args[0]) : !state.crt;
    store.set('cf:crt', state.crt);
    applyAppearance();
  }, { group: 'portfolio' });
  def('matrix', 'Wake up, Neo...', 'MATRIX', async (a, { io, signal }) => {
    if (reducedMotion()) return io.print('The Matrix is disabled because you prefer reduced motion. Respect.');
    await fx.matrix(term, signal);
  }, { group: 'portfolio', aliases: ['cmatrix'] });
  def('site', 'Leaves the terminal for the full website.', 'SITE', () => actions.showSite(), { group: 'portfolio', aliases: ['gui', 'bypass'] });

  // --- Things people try ---
  def('git', 'Version control for a career.', 'GIT [status | log]', (args, { io }) => {
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'status') return io.print("On branch main\nYour branch is up to date with 'origin/main'.\n\nnothing to commit, working tree clean");
    if (sub === 'log') {
      [...r.experience].forEach((j, i) => {
        const hash = [...`${j.company}${j.start}`].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(7, '0').slice(0, 7);
        io.print([el('span', { className: 'accent' }, `commit ${hash}${i === 0 ? ' (HEAD -> main)' : ''}`)]);
        const promoted = r.experience[i + 1]?.company === j.company;
        const when = isYear(j.start) ? fmtMonth(j.start) : parseDay(j.start).toDateString();
        io.print(`Author: ${r.name} <${r.email}>\nDate:   ${when}\n\n    feat: ${promoted ? `promote to ${j.role}` : `join ${j.company} as ${j.role}`}\n`);
      });
      return;
    }
    io.print("usage: git [status | log]\n(This is a résumé, not a repo. But it's version-controlled anyway.)");
  }, { hidden: true });

  const EGGS = {
    sudo: 'sudo? This is cmd. You need "Run as administrator", and Charlie has the only key.',
    su: 'sudo? This is cmd. You need "Run as administrator", and Charlie has the only key.',
    runas: DENIED,
    vim: "'vim' is not recognized... which is probably for the best — nobody ever gets out.",
    vi: "'vi' is not recognized... which is probably for the best — nobody ever gets out.",
    emacs: "'emacs' is not recognized. Try 'type' — it's a great operating system, lacking only a decent editor.",
    nano: "'nano' is not recognized. The résumé is read-only anyway.",
    hello: "Hi there! Type 'help' to see what I can do.", hi: "Hi there! Type 'help' to see what I can do.",
    xyzzy: 'Nothing happens.',
    hire: "Excellent decision. Run 'email' and let's talk.",
    coffee: "Error 418: I'm a teapot.",
  };

  /* ---------- the dangerous-looking stuff ---------- */

  function isNuke(name, args) {
    const a = args.join(' ').toLowerCase();
    return (/(-rf|-fr|\/s)/.test(a) && /(^|\s)(\/|\*|c:\\?|\\|~)(\s|$)/.test(a)) || /^c:\\?$/.test(a.trim());
  }
  async function nuke({ io, signal }) {
    const all = [];
    const walk = (node, segs) => node.children.forEach((c) => (c.type === 'dir' ? walk(c, [...segs, c.name]) : all.push(formatPath([...segs, c.name]))));
    walk(fs.get(fs.home), fs.home);
    for (const p of all) { io.print(`Deleted file - ${p}`, 'err'); await sleep(reducedMotion() ? 0 : 110, signal); }
    await sleep(500, signal);
    io.print('');
    io.print("Just kidding. The résumé is read-only — and backed up in git. Nice try, though.", 'accent');
  }

  /* ---------- dispatch ---------- */

  const quote = (s) => (s.includes(' ') ? `"${s}"` : s);

  function lookup(name) {
    const n = name.toLowerCase();
    if (commands.has(n)) return commands.get(n);
    const a = aliases.get(n);
    return a ? commands.get(a.to) : null;
  }

  async function runSimple(text, ctx) {
    let line = expand(text).trim();
    if (!line) return;
    // cmd.exe quirks: "cd.." "cd\" "dir/w" work without a space.
    line = line.replace(/^(cd|chdir|dir|tree|type)(?=[\\/.])(?!\.\w)/i, '$1 ');
    if (/^[a-z]:$/i.test(line)) return line.toUpperCase() === 'C:' ? undefined : ctx.io.print('The system cannot find the drive specified.');

    const [first, ...args] = tokenize(line);
    const name = first.toLowerCase();
    let rest = line.slice(line.toLowerCase().indexOf(name) + name.length).replace(/^ /, '');
    if (name.startsWith('echo.') || name === 'echo.') return ctx.io.print(line.slice(5));

    const a = aliases.get(name);
    const command = commands.get(a ? a.to : name);
    let finalArgs = args;
    if (a?.map) { finalArgs = a.map(args); rest = finalArgs.join(' '); }

    if (command) {
      if (finalArgs[0] === '/?') return showHelp(command.name, ctx.io);
      return command.run(finalArgs, { ...ctx, rest });
    }
    if (EGGS[name]) return ctx.io.print(EGGS[name]);

    // Typing a file name "opens" it, like cmd.exe does.
    const res = fs.resolve(state.cwd, first);
    if (res?.node?.type === 'file') return run(`start ${quote(first)}`, ctx);

    ctx.io.print(NOT_RECOGNIZED(first));
  }

  const FILTERS = {
    findstr: (lines, args) => {
      const flags = args.filter((a) => a.startsWith('/')).map((a) => a.toLowerCase());
      const pat = args.filter((a) => !a.startsWith('/')).join(' ');
      const inv = flags.includes('/v');
      // Case-insensitive even without /I: friendlier for visitors.
      return lines.filter((l) => l.toLowerCase().includes(pat.toLowerCase()) !== inv);
    },
    sort: (lines, args) => { const s = [...lines].sort((a, b) => a.localeCompare(b)); return args.includes('/r') || args.includes('/R') ? s.reverse() : s; },
    more: (lines) => lines,
  };
  FILTERS.find = FILTERS.findstr;
  FILTERS.grep = (lines, args) => FILTERS.findstr(lines, args.map((a) => (a === '-v' ? '/v' : a === '-i' ? '/i' : a)));

  async function runPipeline(text, ctx) {
    if (/(^|[^>])>{1,2}\s*\S/.test(text.replace(/"[^"]*"/g, ''))) return ctx.io.print(DENIED); // redirection writes
    const stages = splitOutsideQuotes(text, /^\|(?!\|)/).map((p) => p.text);
    if (stages.length === 1) return runSimple(text, ctx);
    const cap = captureIO();
    await runSimple(stages[0], { ...ctx, io: cap });
    let lines = cap.lines;
    for (const stage of stages.slice(1)) {
      const [fname, ...fargs] = tokenize(expand(stage));
      const filter = FILTERS[(fname || '').toLowerCase()];
      if (!filter) return ctx.io.print(NOT_RECOGNIZED(fname || ''));
      lines = filter(lines, fargs);
    }
    if (lines.length) ctx.io.print(lines.join('\n'));
  }

  async function run(text, ctx) {
    for (const { text: part } of splitOutsideQuotes(text, /^\s*&&?\s*/)) {
      await runPipeline(part, ctx);
      if (ctx.signal?.aborted) throw new AbortedError();
    }
  }

  async function execute(line, { signal }) {
    await run(line, { io: screenIO, signal });
    renderPrompt();
  }

  /* ---------- completion ---------- */

  function complete(token, head) {
    if (!head) {
      const names = [...commands.keys(), ...aliases.keys()].filter((n) => n.startsWith(token.toLowerCase()) && !lookup(n).hidden);
      return [...new Set([...names.sort(), ...fs.completions(state.cwd, token)])];
    }
    const cmdName = tokenize(head)[0]?.toLowerCase();
    if (['theme'].includes(cmdName)) return Object.keys(THEMES).filter((t) => t.startsWith(token.toLowerCase()));
    if (['help', 'man'].includes(cmdName)) return [...commands.keys()].filter((n) => n.startsWith(token.toLowerCase()));
    return fs.completions(state.cwd, token, { dirsOnly: ['cd', 'chdir', 'tree'].includes(cmdName) });
  }

  /* ---------- startup ---------- */

  function banner(io = screenIO) {
    io.print(`Faber OS [Version ${fx.VERSION}]`);
    io.print(`(c) ${r.name}. All rights reserved.`);
    io.print('');
    io.print(`Welcome! I'm ${r.name.split(' ')[0]}, ${r.role} at ${r.experience[0].company}.`);
    io.print(['Type ', io.cmd('help'), ' for commands, ', io.cmd('winfetch'), ' for the summary, or ', io.cmd('exit'), ' for the full site.']);
  }

  async function startup({ forceBoot = false, signal } = {}) {
    let seen = false;
    try { seen = sessionStorage.getItem('cf:booted') === '1'; sessionStorage.setItem('cf:booted', '1'); } catch { /* ignore */ }
    if (forceBoot || !seen) {
      // Any key skips the boot animation.
      const skip = new AbortController();
      signal?.addEventListener('abort', () => skip.abort(), { once: true });
      term.waitKey(skip.signal).then(() => skip.abort(), () => {});
      await fx.boot(term, skip.signal, { certs: r.certifications.length });
      term.keyWaiters = [];
    }
    if (signal?.aborted) throw new AbortedError();
    banner();
    renderPrompt();
  }

  applyAppearance();
  renderPrompt();

  return {
    execute,
    complete,
    startup,
    renderPrompt,
  };
}
