// The command interpreter: a cmd.exe look-alike for C:\Faber, with Unix names as aliases.
import { el, sleep, store, reducedMotion, AbortedError } from './terminal.js';
import { buildFileSystem, formatPath, parseDay, isYear, fmtMonth, FsError, MSG, within, makeFile, wrap } from './fs.js';
import * as fx from './effects.js';

const NOT_RECOGNIZED = (name) => `'${name}' is not recognized as an internal or external command,\noperable program or batch file.`;
const NO_FILE = 'The system cannot find the file specified.';
const NO_PATH = 'The system cannot find the path specified.';
const DENIED = 'Access is denied.';
const SYNTAX = 'The syntax of the command is incorrect.';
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
    if (!quoted && !(ch === '&' && str[i - 1] === '>')) {
      const m = str.slice(i).match(sepRe);
      if (m) { parts.push({ text: cur, op: m[0].trim() }); cur = ''; i += m[0].length - 1; continue; }
    }
    cur += ch;
  }
  parts.push({ text: cur, op: null });
  return parts;
}

/**
 * Pulls `> file`, `>> file`, `2>nul` and `2>&1` out of a command, outside quotes.
 * Returns { text, target, append, errNull }; target is null without a redirect, '' when one has no
 * file name. errNull is set by 2>nul (hide error messages); other stream-2 redirects are ignored.
 */
export function splitRedirect(str) {
  let text = '';
  let target = null;
  let append = false;
  let errNull = false;
  let quoted = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '"') quoted = !quoted;
    if (quoted || ch !== '>') { text += ch; continue; }
    const fd = /(^|\s)([12])$/.exec(text)?.[2] ?? '1';
    if (/(^|\s)[12]$/.test(text)) text = text.slice(0, -1);
    const app = str[i + 1] === '>';
    i += app ? 2 : 1;
    if (str[i] === '&') { i += 1; continue; } // 2>&1: the number goes too
    while (str[i] === ' ') i++;
    let name = '';
    if (str[i] === '"') {
      const end = str.indexOf('"', i + 1);
      name = str.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? str.length : end;
    } else {
      while (i < str.length && !/[\s<>|&]/.test(str[i])) name += str[i++];
      i--;
    }
    if (fd === '2') { errNull ||= /^nul$/i.test(name); continue; }
    target = name;
    append = app;
  }
  return { text, target, append, errNull };
}

export function createShell({ term, data, actions }) {
  const r = data.resume;
  const fs = buildFileSystem(data, { storage: store });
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
    hinted: false, // explained once that resume files are read-only
    ran: 0, // commands run this visit (for the "governor limit")
    killed: new Set(), // processes ended with taskkill this visit
  };

  /* ---------- easter-egg achievements (kept in this browser) ---------- */

  // id: [name, what you did, hint while it's still hidden]
  const ACHIEVEMENTS = {
    hidden: ['Hidden File', 'Found secrets.txt.', 'Some files hide from a plain DIR.'],
    recycle: ['Dumpster Diver', 'Read the first resume draft in the Recycle Bin.', 'Windows never really deletes anything. Look at the top of C:\\.'],
    editor: ['Editor Wars', 'Reached for a text editor.', 'Reach for your favorite editor.'],
    sudo: ['Power Hungry', 'Asked for admin rights.', 'Ask for more privileges.'],
    nuke: ['Scorched Earth', 'Tried to wipe the drive.', 'Run something you should never run on a real machine.'],
    shutdown: ['Power Cycle', 'Turned it off and on again.', 'Have you tried turning it off and on again?'],
    matrix: ['Red Pill', 'Saw the code.', 'Wake up, Neo.'],
    colors: ['Interior Decorator', 'Changed the colors.', 'Not a fan of green?'],
    git: ['Version Controlled', 'Read the career history in git.', 'Careers have commit histories too.'],
    tracert: ['Career Path', 'Traced the route to Charlie.', 'Trace the route to charliefaber.'],
    soql: ['SOQL Speaker', 'Queried the resume in SOQL.', 'Speak Salesforce: SELECT something FROM somewhere.'],
    governor: ['Governor Limit', 'Ran more than 100 commands in one visit.', 'Keep exploring. Salesforce would stop you eventually.'],
    konami: ['Up Up Down Down', 'Entered the Konami code.', 'An old cheat code still works here.'],
    clippy: ['It Looks Like...', 'Met an old friend from Office.', 'Summon an old Office assistant.'],
    tasks: ['Task Manager', 'Listed the running processes.', 'What is Charlie running?'],
    kill: ['Imposter No More', 'Ended a process that had to go.', 'Some processes deserve to be ended.'],
    ipconfig: ['No Place Like Home', 'Checked the IP address.', "What's this machine's IP address?"],
    defrag: ['Defragmented', 'Defragmented the skills.', 'Old disks needed tidying up.'],
    win: ['GUI Person', 'Started Windows from the prompt.', 'Some people prefer windows to prompts.'],
    xmas: ['Festive', 'Decorated the tree.', 'TREE has a seasonal switch.'],
    screensaver: ['AFK', 'Let the screensaver kick in.', 'Walk away for a couple of minutes.'],
    nightowl: ['Night Owl', 'Visited after midnight.', 'Come back after midnight.'],
    deep: ['Deep Thought', 'Knew the answer.', "What's the answer to everything?"],
    ceiling: ['Glass Ceiling', 'Tried to climb above C:\\.', 'Try to go higher than the top.'],
    xyzzy: ['Adventurer', 'Said the magic word.', 'A magic word from an old adventure game.'],
    hire: ['Good Judgment', 'Typed the best command there is.', 'One verb says it all.'],
    teapot: ["I'm a Teapot", 'Asked for coffee.', 'Ask for a hot drink.'],
  };
  const EGG_KEY = 'cf:eggs';
  const found = new Set(store.get(EGG_KEY, []).filter((id) => ACHIEVEMENTS[id]));
  const unlocked = []; // waiting to be announced after the command's output

  function unlock(id) {
    if (!ACHIEVEMENTS[id] || found.has(id)) return;
    found.add(id);
    store.set(EGG_KEY, [...found]);
    unlocked.push([id, found.size]);
  }

  /** Announces new achievements on screen, even when the command's output was redirected. */
  function announce() {
    const total = Object.keys(ACHIEVEMENTS).length;
    for (const [id, n] of unlocked.splice(0)) {
      term.print(`[Achievement unlocked: ${ACHIEVEMENTS[id][0]} — ${n}/${total}]`, 'accent');
      if (n === 1) term.print(['Type ', term.cmd('secrets'), ' to see what else is hidden.'], 'dim');
      if (n === total) term.print('You found every one. You should definitely email Charlie.', 'accent');
    }
  }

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
  // Error messages, which cmd.exe writes to stderr: they stay on screen when output is redirected or piped.
  const STDERR = /^(The system cannot find|Access is denied|The syntax of the command|The filename, directory name|A duplicate file name|There is not enough space|The process cannot access|The directory (is not empty|name is invalid)|Could Not Find|File Not Found|File not found|'.*' is not recognized|FINDSTR: |A subdirectory or file|The file cannot be copied|Cannot (perform|move)|Invalid number of parameters|rm: |\(Resume files are read-only|ERROR: |(MALFORMED_QUERY|INVALID_TYPE|INVALID_FIELD): |Unable to resolve)/;
  const isErr = (c) => typeof c === 'string' && STDERR.test(c);

  function captureIO(stderr = null) {
    const lines = [];
    return {
      lines,
      print: (c = '', cls) => {
        if (stderr && isErr(c)) return stderr.print(c, cls);
        lines.push(...(typeof c === 'string' ? c : el('span', {}, c).textContent).split('\n')); },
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
    io.print('Unix habits welcome: ls, cat, cp, mv, rm, mkdir, touch, grep, pwd, history... all work as aliases.', 'dim');
    io.print('Redirect output with > and >>, pipe with |, chain with &. Your files stay in this browser.', 'dim');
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
    // cmd.exe quietly stays at C:\ when .. would climb higher; we say something.
    const { segs, parts } = fs.parse(state.cwd, target);
    let depth = segs.length;
    const tooHigh = parts.some((p) => (p === '..' ? --depth < 0 : (depth++, false)));
    state.cwd = res.segs;
    if (tooHigh) {
      unlock('ceiling');
      io.print("You can't go higher than C:\\. Charlie has tried.");
    }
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

  def('type', 'Displays the contents of a text file or files.', 'TYPE [drive:][path]filename\n\nWildcards work: TYPE *.txt', (args, { io }) => {
    if (!args.length) return io.print(SYNTAX);
    const names = args.filter((a) => !a.startsWith('-'));
    for (const name of names) {
      if (/^nul$/i.test(name)) continue; // TYPE NUL > file makes an empty file
      const list = /[*?]/.test(name) ? fs.glob(state.cwd, name).filter((m) => m.node.type === 'file') : [fs.resolve(state.cwd, name)];
      if (!list[0]?.node) { io.print(NO_FILE); continue; }
      for (const res of list) {
        if (res.node.type === 'dir' || res.locked) { io.print(DENIED); continue; }
        if (names.length > 1 || list.length > 1) io.print(`\n${list.length > 1 ? res.node.name : name}\n\n`);
        if (res.node.binary) {
          io.print('%PDF-1.7\n%âãÏÓ\n1 0 obj <</Type /Catalog /Pages 2 0 R>> ÿØÿà\u0000JFIF ... [binary data]', 'dim');
          io.print(['Tip: run ', io.cmd(`start ${res.node.name}`), ' to open it.']);
          continue;
        }
        io.print(res.node.content);
        unlock(res.node.egg);
      }
    }
  }, { aliases: ['more'] });
  alias('cat', 'type');
  alias('less', 'type');
  alias('notepad', 'type');

  def('tree', 'Graphically displays the folder structure of a drive or path.', 'TREE [drive:][path] [/F] [/A]\n\n   /F   Display the names of the files in each folder.\n   /A   Use ASCII instead of extended characters.', (args, { io }) => {
    const flags = args.map((a) => a.toLowerCase());
    if (flags.includes('/xmas')) return xmasTree(io);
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
    if (new Date().getMonth() === 11 && io.interactive) io.print(["(It's December. Try ", io.cmd('TREE /XMAS', 'tree /xmas'), '.)'], 'dim');
  });

  /** TREE /XMAS: a different kind of tree, with randomly hung ornaments. */
  function xmasTree(io) {
    unlock('xmas');
    const ornaments = [['o', 'xmas-r'], ['@', 'xmas-y'], ['*', 'xmas-b'], ['+', 'xmas-r'], ['o', 'xmas-y']];
    const rows = [[['          ', ''], ['★', 'xmas-star']]];
    for (let i = 0; i < 8; i++) {
      const row = [[' '.repeat(9 - i) + '/', '']];
      for (let j = 0; j < 2 * i + 1; j++) {
        const [ch, cls] = Math.random() < 0.3 ? ornaments[(Math.random() * ornaments.length) | 0] : [i === 7 ? '_' : ' ', ''];
        row.push([ch, cls]);
      }
      row.push(['\\', '']);
      rows.push(row);
    }
    rows.push([['         |_|', '']]);
    rows.push([['', '']]);
    rows.push([['  Happy holidays from C:\\Faber>', 'accent']]);
    if (!io.interactive) return io.print(rows.map((r) => r.map(([t]) => t).join('')).join('\n'));
    const span = ([t, cls]) => (cls ? el('span', { className: cls }, t) : t);
    io.print(rows.flatMap((r, i) => [...(i ? ['\n'] : []), ...r.map(span)]), 'box');
  }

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
    unlock('colors');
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
      else if (res.node.type === 'file') { unlock(res.node.egg); return io.print(res.node.content); }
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
    unlock('shutdown');
    io.print(restart ? 'Restarting...' : "You're about to be signed off.");
    await sleep(600, signal);
    await fx.powerOff(term, signal, { restart });
    await startup({ forceBoot: true, signal });
  });
  alias('reboot', 'shutdown', () => ['/r']);
  alias('restart', 'shutdown', () => ['/r']);
  alias('poweroff', 'shutdown', () => ['/s']);

  /* ---------- writing: resume files are read-only; what a visitor makes is theirs ---------- */

  const flagsOf = (args) => args.filter((a) => a.startsWith('/')).map((a) => a.toLowerCase());
  const namesOf = (args) => args.filter((a) => !a.startsWith('/'));
  const noDashes = (args) => args.filter((a) => !/^-./.test(a));
  const busy = (segs) => within(state.cwd, segs); // can't remove or move the folder you're in
  const isFile = (m) => m.node.type === 'file';
  const copied = (n, what = 'file(s) copied') => `${lpad(n, 9)} ${what}.`;

  /** Runs a file-system change; prints cmd's message on failure. Returns the result, or false. */
  function fsTry(io, fn, label = '') {
    try {
      return fn() ?? true;
    } catch (e) {
      if (!(e instanceof FsError)) throw e;
      io.print(label ? `${label}\n${e.message}` : e.message);
      if (e.readOnly && !state.hinted) {
        state.hinted = true;
        io.print('(Resume files are read-only. Files and folders you make are yours to change.)', 'dim');
      }
      return false;
    }
  }

  /** Y/N question on screen, even when the command's output is redirected. */
  async function confirm(question, signal) {
    const line = term.print(question);
    const key = await term.waitKey(signal);
    line.textContent += key.length === 1 ? key.toUpperCase() : '';
    return key.toLowerCase() === 'y';
  }

  def('md', 'Creates a directory.', 'MKDIR [drive:]path\nMD [drive:]path\n\nAlso creates any missing folders along the path.', (args, { io }) => {
    const names = namesOf(args);
    if (!names.length) return io.print(SYNTAX);
    names.forEach((n) => fsTry(io, () => fs.mkdir(state.cwd, n)));
  });
  alias('mkdir', 'md', noDashes);

  def('rd', 'Removes a directory.', 'RMDIR [/S] [/Q] [drive:]path\nRD [/S] [/Q] [drive:]path\n\n    /S      Removes all directories and files in the specified directory\n            in addition to the directory itself.\n    /Q      Quiet mode, do not ask if ok to remove a directory tree with /S', async (args, ctx) => {
    const { io, signal } = ctx;
    if (isNuke('rd', args)) return nuke(ctx);
    const flags = flagsOf(args);
    const names = namesOf(args);
    if (!names.length) return io.print(SYNTAX);
    for (const name of names) {
      const res = fs.resolve(state.cwd, name);
      if (res?.locked || res?.node?.locked) { io.print(DENIED); continue; }
      if (!res?.node) { io.print(NO_FILE); continue; }
      if (res.node.type !== 'dir') { io.print('The directory name is invalid.'); continue; }
      if (busy(res.segs)) { io.print(MSG.BUSY); continue; }
      if (res.node.children.size && !flags.includes('/s')) { io.print('The directory is not empty.'); continue; }
      if (flags.includes('/s') && !flags.includes('/q') && !(await confirm(`${name}, Are you sure (Y/N)? `, signal))) continue;
      fsTry(io, () => fs.remove(res.segs));
    }
  });
  alias('rmdir', 'rd', noDashes);

  def('del', 'Deletes one or more files.', 'DEL [/Q] names\nERASE [/Q] names\n\n  names   Files to delete. Wildcards (* and ?) work; a folder means the files in it.\n  /Q      Quiet mode: no question before deleting everything with *.', async (args, ctx) => {
    const { io, signal } = ctx;
    if (isNuke('del', args)) return nuke(ctx);
    const quiet = flagsOf(args).includes('/q');
    const names = namesOf(args);
    if (!names.length) return io.print(SYNTAX);
    for (const name of names) {
      const one = fs.resolve(state.cwd, name);
      if (one?.locked || one?.node?.locked) { io.print(DENIED); continue; }
      const pattern = one?.node?.type === 'dir' ? `${name.replace(/[\\/]+$/, '')}\\*` : name;
      const matches = fs.glob(state.cwd, pattern).filter(isFile);
      const where = formatPath(fs.absolute(state.cwd, pattern));
      if (!matches.length) { io.print(`Could Not Find ${where}`); continue; }
      if (/(^|[\\/])\*(\.\*)?$/.test(pattern) && !quiet && !(await confirm(`${where}, Are you sure (Y/N)? `, signal))) continue;
      for (const m of matches) fsTry(io, () => fs.remove(m.segs), matches.length > 1 ? formatPath(m.segs) : '');
    }
  }, { aliases: ['erase'] });
  // rm: files go through DEL; folders need -r, like Unix.
  alias('rm', 'del', (args) => {
    if (isNuke('del', args)) return args;
    const recursive = /r/i.test(args.filter((a) => /^-./.test(a)).join(''));
    const names = noDashes(args);
    if (!names.length) return { line: 'del' };
    return {
      line: names.map((n) => {
        const node = fs.resolve(state.cwd, n)?.node;
        if (node?.type === 'dir') return recursive ? `rd /s /q ${quote(n)}` : `echo rm: cannot remove '${n}': Is a directory`;
        return `del /q ${quote(n)}`;
      }).join(' & '),
    };
  });

  def('copy', 'Copies one or more files to another location.', 'COPY [/Y] source [destination]\n\n  source       File(s) to copy. Wildcards work. NUL makes an empty file.\n  destination  A folder, or a name for the new file. Default: the current folder.\n  /Y           Overwrite without asking.\n\nCOPY /B file +,,   updates a file\'s timestamp (what touch does).', async (args, ctx) => {
    const { io, signal } = ctx;
    const flags = flagsOf(args);
    const overwrite = flags.includes('/y');
    const silent = flags.includes('/silent'); // used by touch
    const [src, dest] = namesOf(args);
    if (!src) return io.print(SYNTAX);

    if (dest === '+,,') {
      const res = fs.resolve(state.cwd, src);
      if (!res?.node || res.node.type !== 'file') return io.print(NO_FILE);
      if (fsTry(io, () => fs.touch(res.segs)) && !silent) io.print(copied(1));
      return;
    }

    let sources;
    if (/^nul$/i.test(src)) {
      if (!dest) return io.print(SYNTAX);
      sources = [{ node: makeFile('nul', '') }];
    } else {
      const res = fs.resolve(state.cwd, src);
      sources = fs.glob(state.cwd, res?.node?.type === 'dir' ? `${src.replace(/[\\/]+$/, '')}\\*` : src).filter(isFile);
      if (!sources.length) return io.print(NO_FILE);
    }

    const d = dest ? fs.resolve(state.cwd, dest) : { segs: [...state.cwd], node: fs.get(state.cwd) };
    if (d?.locked || d?.node?.locked) return io.print(DENIED);
    let count = 0;
    if (d?.node?.type === 'dir') {
      // Into a folder, each under its own name.
      for (const s of sources) {
        const existing = d.node.children.get(s.node.name.toLowerCase());
        if (existing === s.node) { io.print('The file cannot be copied onto itself.'); continue; }
        if (existing?.type === 'file' && !overwrite && !(await confirm(`Overwrite ${formatPath([...d.segs, existing.name])}? (Yes/No): `, signal))) continue;
        if (fsTry(io, () => fs.add(d.segs, fs.clone(s.node), { replace: true }))) count++;
      }
    } else {
      // One new file; several sources are joined, like COPY a+b c.
      if (d?.node && sources.some((s) => s.node === d.node)) return io.print('The file cannot be copied onto itself.');
      if (d?.node && !overwrite && !(await confirm(`Overwrite ${formatPath(d.segs)}? (Yes/No): `, signal))) return io.print(copied(0));
      const only = sources.length === 1 ? sources[0].node : null;
      const content = sources.map((s) => s.node.content).join('\n');
      if (fsTry(io, () => fs.writeFile(state.cwd, dest, content, { props: only?.binary ? only : null }))) count = 1;
    }
    if (!silent) io.print(copied(count));
  });
  // touch: an empty file, or a newer timestamp on one that exists.
  alias('touch', 'copy', (args) => {
    const names = noDashes(args);
    if (!names.length) return { line: 'copy' };
    return { line: names.map((n) => (fs.resolve(state.cwd, n)?.node ? `copy /silent /b ${quote(n)} +,,` : `copy /silent nul ${quote(n)}`)).join(' & ') };
  });

  def('xcopy', 'Copies files and whole folders.', 'XCOPY source [destination] [/S] [/E] [/Y]\n\n  source       A file, or a folder to copy with everything in it.\n  destination  An existing folder to copy into, or a new name.\n  /S /E        Includes subfolders (otherwise only the folder\'s own files).\n  /Y           Overwrite without asking.', async (args, ctx) => {
    const { io, signal } = ctx;
    const flags = flagsOf(args);
    const [src, dest] = namesOf(args);
    if (!src) return io.print('Invalid number of parameters');
    const res = fs.resolve(state.cwd, src);
    if (!res?.node || res.locked || res.node.locked) return io.print(`File not found - ${src}`);
    if (res.node.type === 'file') return run(`copy${flags.includes('/y') ? ' /y' : ''} ${quote(src)}${dest ? ` ${quote(dest)}` : ''}`, ctx);

    let dirSegs;
    let name;
    const d = dest ? fs.resolve(state.cwd, dest) : null;
    if (d?.locked || d?.node?.locked) return io.print(DENIED);
    if (!dest || d?.node?.type === 'dir') { dirSegs = d?.segs ?? [...state.cwd]; name = res.node.name; } else {
      const t = fsTry(io, () => fs.target(state.cwd, dest));
      if (!t) return;
      ({ dirSegs, name } = t);
    }
    if (within([...dirSegs, name], res.segs)) return io.print('Cannot perform a cyclic copy');
    const existing = fs.get([...dirSegs, name]);
    if (existing && !flags.includes('/y') && !(await confirm(`Overwrite ${formatPath([...dirSegs, existing.name])}? (Yes/No): `, signal))) return io.print(copied(0, 'File(s) copied'));
    const tree = fs.clone(res.node, { deep: flags.includes('/s') || flags.includes('/e') });
    tree.name = name;
    const files = (n) => (n.type === 'file' ? 1 : [...n.children.values()].reduce((s, c) => s + files(c), 0));
    if (fsTry(io, () => fs.add(dirSegs, tree, { replace: true }))) io.print(`${files(tree)} File(s) copied`);
  });
  alias('cp', 'copy', (args) => {
    const rest = noDashes(args);
    return /[ra]/i.test(args.filter((a) => /^-./.test(a)).join('')) ? { to: 'xcopy', args: [...rest, '/s', '/y'] } : ['/y', ...rest];
  });

  def('move', 'Moves or renames files and folders.', 'MOVE [/Y] source destination\n\n  source       A file or folder to move. Wildcards work for files.\n  destination  A folder to move into, or a new name.\n  /Y           Overwrite without asking.', async (args, ctx) => {
    const { io, signal } = ctx;
    const overwrite = flagsOf(args).includes('/y');
    const [src, dest] = namesOf(args);
    if (!src || !dest) return io.print(SYNTAX);
    const sources = fs.glob(state.cwd, src);
    if (!sources.length) return io.print(NO_FILE);
    const d = fs.resolve(state.cwd, dest);
    if (d?.locked || d?.node?.locked) return io.print(DENIED);
    let files = 0;
    let dirs = 0;
    for (const s of sources) {
      if (busy(s.segs)) { io.print(MSG.BUSY); continue; }
      let dirSegs;
      let name;
      if (d?.node?.type === 'dir' && d.node !== s.node) { dirSegs = d.segs; name = s.node.name; } else if (sources.length > 1) {
        return io.print('Cannot move multiple files to a single file.');
      } else {
        const t = fsTry(io, () => fs.target(state.cwd, dest));
        if (!t) return;
        ({ dirSegs, name } = t);
      }
      const existing = fs.get([...dirSegs, name]);
      if (existing && existing !== s.node && existing.type === 'file' && !overwrite
        && !(await confirm(`Overwrite ${formatPath([...dirSegs, existing.name])}? (Yes/No): `, signal))) continue;
      if (fsTry(io, () => fs.move(s.segs, dirSegs, name, { replace: true }))) { if (s.node.type === 'dir') dirs++; else files++; }
    }
    if (files || !dirs) io.print(copied(files, 'file(s) moved'));
    if (dirs) io.print(copied(dirs, 'dir(s) moved'));
  });
  alias('mv', 'move', (args) => ['/y', ...noDashes(args)]);

  def('ren', 'Renames a file or folder.', 'RENAME [drive:][path]name newname\nREN [drive:][path]name newname\n\nThe new name cannot include a path; use MOVE for that.', (args, { io }) => {
    const [src, name] = namesOf(args);
    if (!src || !name || /[\\/]/.test(name)) return io.print(SYNTAX);
    const res = fs.resolve(state.cwd, src);
    if (!res?.node || res.locked) return io.print(NO_FILE);
    if (busy(res.segs)) return io.print(MSG.BUSY);
    const parent = res.segs.slice(0, -1);
    const existing = fs.get([...parent, name]);
    if (existing && existing !== res.node) return io.print(MSG.DUPLICATE);
    fsTry(io, () => fs.move(res.segs, parent, name));
  }, { aliases: ['rename'] });

  def('attrib', 'Displays or changes file attributes.', 'ATTRIB [+R | -R] [+H | -H] [path]\n\n  R   Read-only. Resume files are always read-only (and S, system).\n  H   Hidden: DIR skips it, DIR /A shows it.', (args, { io }) => {
    const changes = args.filter((a) => /^[+-][rh]$/i.test(a));
    const names = args.filter((a) => !/^[+-][rh]$/i.test(a) && !a.startsWith('/'));
    const matches = fs.glob(state.cwd, names[0] ?? '*', { hidden: true }).filter((m) => names[0] || isFile(m));
    if (!matches.length) return io.print(`File not found - ${names[0] ?? formatPath([...state.cwd, '*'])}`);
    for (const m of matches) {
      if (changes.length) { fsTry(io, () => fs.setAttrs(m.segs, changes)); continue; }
      const n = m.node;
      io.print(`${n.system ? ' ' : 'A'}    ${n.system ? 'S' : ' '}${n.hidden ? 'H' : ' '}${n.system || n.readonly ? 'R' : ' '}       ${formatPath(m.segs)}`);
    }
  });

  def('findstr', 'Searches for text in files.', 'FINDSTR [/V] [/N] string [files...]\n\n  /V  Prints only lines that do NOT contain the string.\n  /N  Prints the line number before each line.\n\nAlways case-insensitive. Also works after a pipe:  dir | findstr txt', (args, { io }) => {
    const flags = flagsOf(args);
    const [pattern, ...files] = namesOf(args);
    if (!pattern || !files.length) return io.print('FINDSTR: Bad command line');
    const targets = files.flatMap((n) => fs.glob(state.cwd, n).filter(isFile));
    if (!targets.length) return io.print(`FINDSTR: Cannot open ${files[0]}`);
    const p = pattern.toLowerCase();
    for (const m of targets) {
      String(m.node.content ?? '').split('\n').forEach((l, i) => {
        if (l.toLowerCase().includes(p) === flags.includes('/v')) return;
        io.print(`${targets.length > 1 ? `${m.node.name}:` : ''}${flags.includes('/n') ? `${i + 1}:` : ''}${l}`);
      });
    }
  }, { aliases: ['find'] });
  alias('grep', 'findstr', (args) => args.map((a) => ({ '-v': '/v', '-n': '/n', '-i': '/i' }[a] ?? a)));

  def('format', 'Formats a disk.', 'FORMAT volume', async (args, ctx) => {
    const { io, signal } = ctx;
    io.print(`\nWARNING, ALL DATA ON NON-REMOVABLE DISK\nDRIVE ${(args[0] || 'C:').toUpperCase()} WILL BE LOST!`);
    if (await confirm('Proceed with Format (Y/N)? ', signal)) return nuke(ctx);
    io.print('Format cancelled. Good call.');
  }, { hidden: true });

  // --- Portfolio shortcuts ---
  def('about', 'Who is Charlie?', 'ABOUT', (a, ctx) => run('type C:\\Faber\\about.txt', ctx), { group: 'portfolio' });
  def('resume', 'Opens the PDF resume.', 'RESUME', (a, ctx) => run('start resume', ctx), { group: 'portfolio', aliases: ['cv'] });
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
    if (t !== DEFAULT_COLORS) unlock('colors');
  }, { group: 'portfolio' });
  def('crt', 'Toggles the CRT scanline effect.', 'CRT [on | off]', (args) => {
    state.crt = args[0] ? /on/i.test(args[0]) : !state.crt;
    store.set('cf:crt', state.crt);
    applyAppearance();
  }, { group: 'portfolio' });
  def('matrix', 'Wake up, Neo...', 'MATRIX', async (a, { io, signal }) => {
    unlock('matrix');
    if (reducedMotion()) return io.print('The Matrix is disabled because you prefer reduced motion. Respect.');
    await fx.matrix(term, signal);
  }, { group: 'portfolio', aliases: ['cmatrix'] });
  def('site', 'Leaves the terminal for the full website.', 'SITE', () => actions.showSite(), { group: 'portfolio', aliases: ['gui', 'bypass'] });

  // --- Things people try ---
  def('git', 'Version control for a career.', 'GIT [status | log | blame | commit | push]', (args, { io }) => {
    const sub = (args[0] || '').toLowerCase();
    const one = {
      status: "On branch main\nYour branch is up to date with 'origin/main'.\n\nnothing to commit, working tree clean",
      blame: "Charlie. It's always Charlie.",
      commit: 'Already committed. Ask The Knot.',
      push: args.some((a) => /^(-f|--force)$/i.test(a)) ? ' ! [rejected]        main -> main (force push)\nerror: be kind to your coworkers.' : 'Everything up-to-date',
    }[sub];
    if (one || sub === 'log') unlock('git');
    if (one) return io.print(one);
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
    io.print("usage: git [status | log | blame | commit | push]\n(This is a resume, not a repo. But it's version-controlled anyway.)");
  }, { hidden: true });

  const CLIPPY = [' __', '/  \\', '|  |', '@  @', '|  |', '|| |/', '|| ||', '|\\_/|', '\\___/'];
  def('clippy', 'Summons an old friend.', 'CLIPPY [message]\n\nWith a message, Clippy says it. Without one, Clippy offers help.', async (args, ctx) => {
    const { io, signal } = ctx;
    unlock('clippy');
    let said = ctx.rest.trim();
    if (/^\/cow\b/i.test(said)) {
      said = said.replace(/^\/cow\s*/i, '');
      io.print("'cowsay' is not recognized. This is a Windows shop, so Clippy will take it from here.", 'dim');
    }
    const lines = wrap(said || "It looks like you're trying to hire an engineer. Would you like help?", 32).split('\n');
    const w = Math.max(...lines.map((l) => l.length));
    const bubble = [` ${'_'.repeat(w + 2)}`, `/${' '.repeat(w + 2)}\\`, ...lines.map((l) => `| ${l.padEnd(w)} |`), `\\${'_'.repeat(w + 2)}/`];
    const rows = Array.from({ length: Math.max(CLIPPY.length, bubble.length) }, (_, i) => `${(CLIPPY[i] ?? '').padEnd(6)}${i === Math.min(3, bubble.length - 2) ? '<-' : '  '}${bubble[i] ?? ''}`.trimEnd());
    io.print(rows.join('\n'), 'box');
    if (said) return;
    if (await confirm('Yes/No (Y/N)? ', signal)) return run('email', ctx);
    io.print('Clippy will remember this.');
  }, { hidden: true });
  alias('cowsay', 'clippy', (args) => ['/cow', ...args]);

  def('tracert', 'Traces the route to a host.', 'TRACERT [host]', async (args, { io, signal }) => {
    const host = args.find((a) => !/^[-/]/.test(a)) || 'charliefaber';
    const here = location.hostname || 'charliefaber.com';
    if (!/^(charlie|faber|charliefaber|localhost|127\.0\.0\.1)(\.(com|github\.io))?$/i.test(host) && host !== here) {
      return io.print(`Unable to resolve target system name ${host}.\n(Only one route is worth tracing here: try tracert charliefaber.)`);
    }
    unlock('tracert');
    const months = (j) => Math.max(1, Math.round(((j.end === 'Present' ? new Date() : parseDay(j.end)) - parseDay(j.start)) / 2.6298e9));
    const probe = (t) => `${lpad(t, 6)} ms`.repeat(3);
    const pause = () => sleep(reducedMotion() || !io.interactive ? 0 : 450, signal);
    io.print(`\nTracing route to ${here} [127.0.0.1]\nover a maximum of 30 hops:\n`);
    const hops = [...r.experience].reverse(); // oldest job first
    for (const [i, j] of hops.entries()) {
      await pause();
      io.print(`${lpad(i + 1, 3)} ${probe(months(j))}  ${j.company} [${j.role}]`);
    }
    await pause();
    io.print(`${lpad(hops.length + 1, 3)} ${probe('<1')}  you are here [${here}]`);
    io.print('\nTrace complete.');
    io.print('(1 ms = 1 month on the job.)', 'dim');
  }, { hidden: true, aliases: ['traceroute'] });

  // --- SOQL over the resume: SELECT Name FROM Skill WHERE Category LIKE '%Sales%' ---
  const SOBJECTS = {
    experience: {
      label: 'Experience', rows: () => r.experience,
      fields: { Role: (j) => j.role, Company: (j) => j.company, Location: (j) => j.location, StartDate: (j) => fmtMonth(j.start), EndDate: (j) => fmtMonth(j.end) },
      sortBy: { StartDate: (j) => String(j.start), EndDate: (j) => (j.end === 'Present' ? '9999' : String(j.end)) }, // dates, not "Nov 2017"
    },
    education: {
      label: 'Education', rows: () => r.education,
      fields: { Degree: (e) => e.degree, Focus: (e) => e.focus ?? '', School: (e) => e.school, Location: (e) => e.location, Year: (e) => String(e.year) },
    },
    certification: { label: 'Certification', rows: () => r.certifications, fields: { Name: (c) => c } },
    skill: {
      label: 'Skill', rows: () => r.skills.flatMap((g) => g.items.map((name) => ({ name, group: g.group }))),
      fields: { Name: (s) => s.name, Category: (s) => s.group },
    },
  };
  const SOQL_RE = /^select\s+(.+?)\s+from\s+(\w+)(?:\s+where\s+(\w+)\s*(=|!=|like)\s*'([^']*)')?(?:\s+order\s+by\s+(\w+)(?:\s+(asc|desc))?)?(?:\s+limit\s+(\d+))?\s*;?$/i;
  def('select', 'Queries the resume in SOQL.', "SELECT fields FROM object [WHERE field = | != | LIKE 'value'] [ORDER BY field [ASC | DESC]] [LIMIT n]\n\nObjects: Experience, Education, Certification, Skill (the __c suffix works too).\nFIELDS(ALL) and COUNT() work. Example:\n\n  SELECT Name, Category FROM Skill WHERE Name LIKE '%Cloud%'", (args, { io, rest }) => {
    unlock('soql');
    const q = `select ${rest}`.trim();
    const m = SOQL_RE.exec(q);
    const star = () => {
      io.print("MALFORMED_QUERY: unexpected token: '*'");
      io.print('(SOQL has no SELECT *. Try SELECT FIELDS(ALL) FROM Experience.)', 'dim');
    };
    if (!m) {
      if (/^select\s+\*/i.test(q)) return star();
      return io.print("MALFORMED_QUERY: unable to parse the query.\nExpected: SELECT fields FROM object [WHERE field = 'value'] [ORDER BY field] [LIMIT n]");
    }
    const [, fieldList, objName, whereField, op, value, orderField, dir, limit] = m;
    const obj = SOBJECTS[objName.toLowerCase().replace(/__c$/, '').replace(/s$/, '')];
    if (!obj) return io.print(`INVALID_TYPE: sObject type '${objName}' is not supported. If you are attempting to use a custom object, be sure to append the '__c' after the entity name.`);
    const field = (name) => Object.keys(obj.fields).find((f) => f.toLowerCase() === name.toLowerCase());
    const bad = (name) => io.print(`INVALID_FIELD: No such column '${name}' on entity '${obj.label}'.`);

    const count = /^count\(\s*\)$/i.test(fieldList.trim());
    let cols = [];
    if (!count) {
      for (const f of fieldList.split(',').map((x) => x.trim())) {
        if (/^fields\((all|standard)\)$/i.test(f)) { cols.push(...Object.keys(obj.fields)); continue; }
        if (f === '*') return star();
        if (!field(f)) return bad(f);
        cols.push(field(f));
      }
      cols = [...new Set(cols)];
    }

    let rows = obj.rows();
    if (whereField) {
      const wf = field(whereField);
      if (!wf) return bad(whereField);
      const test = op.toLowerCase() === 'like'
        ? ((re) => (v) => re.test(v))(new RegExp(`^${value.replace(/[.+^${}()|[\]\\*?]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`, 'i'))
        : (v) => (v.toLowerCase() === value.toLowerCase()) === (op === '=');
      rows = rows.filter((row) => test(obj.fields[wf](row)));
    }
    if (orderField) {
      const of = field(orderField);
      if (!of) return bad(orderField);
      const key = obj.sortBy?.[of] ?? obj.fields[of];
      rows = [...rows].sort((a, b) => key(a).localeCompare(key(b), 'en', { numeric: true }) * (/desc/i.test(dir ?? '') ? -1 : 1));
    }
    if (limit) rows = rows.slice(0, Number(limit));

    if (count) return io.print(`expr0\n─────\n${rows.length}`);
    if (!rows.length) return io.print('Total number of records retrieved: 0.');
    const table = rows.map((row) => cols.map((c) => obj.fields[c](row)));
    const widths = cols.map((c, i) => Math.max(c.length, ...table.map((t) => t[i].length)));
    const line = (cells) => cells.map((v, i) => pad(v, widths[i])).join('  ').trimEnd();
    io.print([line(cols.map((c) => c.toUpperCase())), widths.map((w) => '─'.repeat(w)).join('  '), ...table.map(line)].join('\n'), 'box');
    io.print(`Total number of records retrieved: ${rows.length}.`, 'dim');
  }, { hidden: true });

  // --- Task manager ---
  const PROCESSES = [
    ['System Idle Process', 0, 8, 'Running'],
    ['System', 4, 1024, 'Running'],
    ['cmd.exe', 1984, 4096, 'Running'],
    ['curiosity.exe', 1337, 640000, 'Running'],
    ['coffee.exe', 418, 96512, 'Running'],
    ['apex_compiler.exe', 2017, 262144, 'Running'],
    ['claude.exe', 4096, 131072, 'Running'],
    ['rubber_duck.exe', 42, 1337, 'Running'],
    ['imposter_syndrome.exe', 404, 13, 'Suspended'],
  ];
  def('tasklist', 'Displays the running processes.', 'TASKLIST', (args, { io }) => {
    unlock('tasks');
    io.print(`\n${pad('Image Name', 25)} ${lpad('PID', 8)} ${pad('Session Name', 16)} ${lpad('Mem Usage', 12)}  Status`);
    io.print(`${'='.repeat(25)} ${'='.repeat(8)} ${'='.repeat(16)} ${'='.repeat(12)}  ${'='.repeat(9)}`);
    for (const [name, pid, mem, status] of PROCESSES) {
      if (state.killed.has(name)) continue;
      io.print(`${pad(name, 25)} ${lpad(pid, 8)} ${pad(pid < 10 ? 'Services' : 'Console', 16)} ${lpad(`${num(mem)} K`, 12)}  ${status}`);
    }
  }, { hidden: true, aliases: ['ps', 'top', 'taskmgr'] });

  const REFUSALS = {
    'system idle process': 'This is critical system process. Taskkill cannot end this process.',
    system: 'This is critical system process. Taskkill cannot end this process.',
    'curiosity.exe': 'Access is denied. This process is critical.',
    'coffee.exe': 'Access is denied. Charlie depends on this process.',
    'apex_compiler.exe': 'A deployment is in progress. Try again after the release window.',
    'claude.exe': 'Access is denied. It helped build this site.',
    'rubber_duck.exe': 'The duck is listening. Explain your problem to it instead.',
  };
  def('taskkill', 'Ends a running process.', 'TASKKILL [/F] /IM imagename\nTASKKILL [/F] /PID processid', async (args, { io, signal }) => {
    const at = (flag) => args[args.findIndex((a) => a.toLowerCase() === flag) + 1];
    const im = args.some((a) => /^\/im$/i.test(a)) ? at('/im') : null;
    const pid = args.some((a) => /^\/pid$/i.test(a)) ? at('/pid') : null;
    if (!im && !pid) return io.print('ERROR: Invalid syntax. Neither /FI nor /PID nor /IM were specified.\nType "TASKKILL /?" for usage.');
    const proc = PROCESSES.find(([name, id]) => !state.killed.has(name) && (im ? name.toLowerCase() === im.toLowerCase() : String(id) === pid));
    if (!proc) return io.print(`ERROR: The process "${im ?? pid}" not found.`);
    const [name, id] = proc;
    const refusal = REFUSALS[name.toLowerCase()];
    if (refusal) return io.print(`ERROR: The process "${name}" with PID ${id} could not be terminated.\nReason: ${refusal}`);
    io.print(`SUCCESS: The process "${name}" with PID ${id} has been terminated.`);
    if (name === 'imposter_syndrome.exe') {
      state.killed.add(name);
      unlock('kill');
      return io.print('Good riddance.', 'dim');
    }
    // cmd.exe: ending the shell you're typing in closes the window.
    await sleep(600, signal);
    actions.showSite();
  }, { hidden: true });
  const killArgs = (args) => noDashes(args).flatMap((a) => (/^\d+$/.test(a) ? ['/pid', a] : ['/im', a]));
  alias('kill', 'taskkill', killArgs);
  alias('pkill', 'taskkill', killArgs);
  alias('killall', 'taskkill', killArgs);

  def('ipconfig', 'Displays the network configuration.', 'IPCONFIG [/ALL]', (args, { io }) => {
    unlock('ipconfig');
    const all = args.some((a) => /^[-/]all$/i.test(a));
    const host = location.hostname || 'charliefaber.com';
    // Dot leaders counted back from the colon, like Windows: "IPv4 Address. . . : ", "Subnet Mask . . : "
    const row = (k, v) => io.print(`   ${k}${Array.from({ length: Math.max(0, 34 - k.length) }, (_, i) => ((34 - k.length - i) % 2 ? '.' : ' ')).join('')} : ${v}`);
    io.print('\nFaber OS IP Configuration\n');
    if (all) {
      row('Host Name', 'FABER-PC');
      row('Primary Dns Suffix', host);
      row('Node Type', 'Hybrid (human + coffee)');
      io.print('');
    }
    io.print('Ethernet adapter Career:\n');
    row('Connection-specific DNS Suffix', host);
    if (all) {
      row('Description', 'Caffeinated Gigabit Engineer');
      row('Physical Address', 'C0-DE-FA-BE-20-17');
      row('DHCP Enabled', 'No (hand-configured since 2017)');
    }
    row('IPv4 Address', "127.0.0.1 (there's no place like it)");
    row('Subnet Mask', '255.255.255.0');
    row('Default Gateway', r.experience[0].company);
  }, { hidden: true, aliases: ['ifconfig'] });

  def('defrag', 'Defragments the skills on a drive.', 'DEFRAG [volume]', async (args, { io, signal }) => {
    unlock('defrag');
    const SHADES = ['█', '▓', '▒', '░'];
    const used = r.skills.flatMap((g, i) => Array(g.items.length * 3).fill(SHADES[i % SHADES.length]));
    const sorted = [...used, ...Array(Math.max(12, Math.round(used.length / 4))).fill('·')];
    const disk = [...sorted];
    for (let i = disk.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [disk[i], disk[j]] = [disk[j], disk[i]]; }
    const render = (blocks) => Array.from({ length: Math.ceil(blocks.length / 40) }, (_, i) => blocks.slice(i * 40, i * 40 + 40).join('')).join('\n');
    io.print('Invoking defragmentation on FABER (C:)...\n');
    const grid = io.interactive ? io.print(render(disk), 'box') : null;
    const status = grid ? io.print('') : null;
    if (grid && status && !reducedMotion()) {
      const todo = disk.filter((b, i) => b !== sorted[i]).length || 1;
      let done = 0;
      for (let i = 0; i < disk.length; i++) {
        if (disk[i] === sorted[i]) continue;
        const j = disk.indexOf(sorted[i], i + 1);
        [disk[i], disk[j]] = [disk[j], disk[i]];
        done += disk[j] === sorted[j] ? 2 : 1;
        grid.textContent = render(disk);
        status.textContent = `Defragmenting... ${Math.min(99, Math.round((done / todo) * 100))}%`;
        await sleep(35, signal);
      }
    }
    if (grid) { grid.textContent = render(sorted); status?.remove(); } else io.print(render(sorted));
    io.print(r.skills.map((g, i) => `${SHADES[i % SHADES.length]} ${g.group}`).concat('· Free space').join('   '), 'dim');
    io.print('\nDefragmentation complete. Skills are now contiguous.\n0 fragmented files. 0% fragmented.');
  }, { hidden: true });

  def('win', 'Starts Windows.', 'WIN', async (a, { io, signal }) => {
    unlock('win');
    io.print('Starting Windows...');
    const bar = io.interactive && !reducedMotion() ? io.print('') : null;
    for (let i = 0; bar && i <= 24; i++) {
      bar.textContent = `[${'█'.repeat(i)}${' '.repeat(24 - i)}]`;
      await sleep(50, signal);
    }
    actions.showSite();
  }, { hidden: true, aliases: ['startx', 'windows', 'win95'] });

  def('secrets', 'Lists the easter eggs you have found.', 'SECRETS [/RESET]\n\n  /RESET  Forgets every easter egg you have found.', async (args, { io, signal }) => {
    if (/^[-/]reset$/i.test(args[0] || '')) {
      if (!(await confirm('Forget every easter egg you have found (Y/N)? ', signal))) return;
      found.clear();
      store.set(EGG_KEY, []);
      return io.print('Forgotten. Happy hunting.');
    }
    const all = Object.entries(ACHIEVEMENTS);
    io.print(`EASTER EGGS FOUND: ${found.size} of ${all.length}`, 'accent');
    io.print('');
    for (const [id, [name, did, hint]] of all) {
      if (found.has(id)) io.print(`  [x] ${pad(name, 20)}${did}`);
      else io.print(`  [ ] ${pad('?'.repeat(name.length), 20)}${hint}`, 'dim');
    }
  }, { hidden: true, aliases: ['achievements', 'eggs'] });

  // Things people type that aren't commands: [reply, achievement id].
  const SUDO = 'sudo? This is cmd. You need "Run as administrator", and Charlie has the only key.';
  const VIM = "'vim' is not recognized... which is probably for the best — nobody ever gets out.";
  const QUIT = "You're not in vim. But congrats, you'd have escaped.";
  const ANSWER = 'Correct. But what was the question?';
  const HI = "Hi there! Type 'help' to see what I can do.";
  const EGGS = {
    sudo: [SUDO, 'sudo'], su: [SUDO, 'sudo'], runas: [DENIED, 'sudo'],
    vim: [VIM, 'editor'], vi: [VIM.replace('vim', 'vi'), 'editor'],
    emacs: ["'emacs' is not recognized. Try 'type' — it's a great operating system, lacking only a decent editor.", 'editor'],
    nano: ["'nano' is not recognized. Try: echo some text > notes.txt (and >> to add a line).", 'editor'],
    ':q': [QUIT, 'editor'], ':q!': [QUIT, 'editor'], ':wq': [QUIT, 'editor'], ':x': [QUIT, 'editor'],
    hello: [HI], hi: [HI],
    xyzzy: ['Nothing happens.', 'xyzzy'],
    hire: ["Excellent decision. Run 'email' and let's talk.", 'hire'],
    coffee: ["Error 418: I'm a teapot.", 'teapot'],
    42: [ANSWER, 'deep'], answer: [ANSWER, 'deep'],
  };

  /* ---------- the dangerous-looking stuff ---------- */

  function isNuke(name, args) {
    const a = args.join(' ').toLowerCase();
    return (/(-rf|-fr|\/s)/.test(a) && /(^|\s)(\/|\*|c:\\?|\\|~)(\s|$)/.test(a)) || /^c:\\?$/.test(a.trim());
  }
  async function nuke({ io, signal }) {
    unlock('nuke');
    const all = [];
    const walk = (node, segs) => node.children.forEach((c) => (c.type === 'dir' ? walk(c, [...segs, c.name]) : all.push(formatPath([...segs, c.name]))));
    walk(fs.get(fs.home), fs.home);
    for (const p of all) { io.print(`Deleted file - ${p}`, 'err'); await sleep(reducedMotion() ? 0 : 110, signal); }
    const own = fs.wipe(); // the visitor's own files really do go
    if (!fs.get(state.cwd)) state.cwd = [...fs.home];
    await sleep(500, signal);
    io.print('');
    io.print(own
      ? "Just kidding about the resume: it's read-only, and backed up in git. Your own files, though... those really are gone."
      : "Just kidding. The resume is read-only — and backed up in git. Nice try, though.", 'accent');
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
    // SOQL's LIKE '%x%' would look like %VARIABLES% to cmd: leave those lines alone.
    let line = (/^\s*select\s/i.test(text) ? text : expand(text)).trim();
    if (!line) return;
    // cmd.exe quirks: "cd.." "cd\" "dir/w" work without a space.
    line = line.replace(/^(cd|chdir|dir|tree|type)(?=[\\/.])(?!\.\w)/i, '$1 ');
    if (/^[a-z]:$/i.test(line)) return line.toUpperCase() === 'C:' ? undefined : ctx.io.print('The system cannot find the drive specified.');

    const [first, ...args] = tokenize(line);
    const name = first.toLowerCase();
    let rest = line.slice(line.toLowerCase().indexOf(name) + name.length).replace(/^ /, '');
    if (name.startsWith('echo.') || name === 'echo.') return ctx.io.print(line.slice(5));

    const a = aliases.get(name);
    let command = commands.get(a ? a.to : name);
    let finalArgs = args;
    if (a?.map) {
      // A map returns new args, { to, args } for another command, or { line } to run instead.
      const m = a.map(args);
      if (m?.line != null) return run(m.line, ctx);
      if (m?.to) { command = commands.get(m.to); finalArgs = m.args; } else finalArgs = m;
      rest = finalArgs.join(' ');
    }

    if (command) {
      if (finalArgs[0] === '/?') return showHelp(command.name, ctx.io);
      return command.run(finalArgs, { ...ctx, rest });
    }
    if (Object.hasOwn(EGGS, name)) {
      unlock(EGGS[name][1]);
      return ctx.io.print(EGGS[name][0]);
    }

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

  /** One command (with its pipes), its output optionally redirected into a file. */
  async function runPipeline(text, ctx) {
    const { text: line, target, append, errNull } = splitRedirect(text);
    const io = errNull ? { ...ctx.io, print: (c, cls) => (isErr(c) ? undefined : ctx.io.print(c, cls)) } : ctx.io;
    if (target === '') return io.print(SYNTAX);
    if (target === null) return runStages(line, { ...ctx, io });
    const cap = captureIO(io);
    await runStages(line, { ...ctx, io: cap });
    if (/^nul$/i.test(target)) return;
    fsTry(ctx.io, () => fs.writeFile(state.cwd, target, cap.lines.join('\n'), { append }));
  }

  async function runStages(text, ctx) {
    const stages = splitOutsideQuotes(text, /^\|(?!\|)/).map((p) => p.text);
    if (stages.length === 1) return runSimple(text, ctx);
    const cap = captureIO(ctx.io); // errors skip the pipe, like stderr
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
    try {
      await run(line, { io: screenIO, signal });
      if (line.trim() && ++state.ran === 101) {
        term.print('System.LimitException: Too many SOQL queries: 101', 'err');
        term.print("(That's a Salesforce joke: you've run 101 commands. Nothing is actually limited. Keep going.)", 'dim');
        unlock('governor');
      }
    } finally {
      announce();
      renderPrompt();
    }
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
    return fs.completions(state.cwd, token, { dirsOnly: ['cd', 'chdir', 'tree', 'rd', 'rmdir'].includes(cmdName) });
  }

  /* ---------- startup ---------- */

  function banner(io = screenIO) {
    io.print(`Faber OS [Version ${fx.VERSION}]`);
    io.print(`(c) ${r.name}. All rights reserved.`);
    io.print('');
    io.print(`Welcome! I'm ${r.name.split(' ')[0]}, ${r.role} at ${r.experience[0].company}.`);
    if (new Date().getHours() < 4) {
      io.print('Burning the midnight oil? Same.');
      unlock('nightowl');
    }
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
    announce();
    renderPrompt();
  }

  /* ---------- things that happen without a command ---------- */

  const terminalShown = () => document.documentElement.dataset.view === 'terminal' && document.visibilityState === 'visible';

  // The Konami code: ↑ ↑ ↓ ↓ ← → ← → B A shows a blue screen, then restarts.
  const KONAMI = ['arrowup', 'arrowup', 'arrowdown', 'arrowdown', 'arrowleft', 'arrowright', 'arrowleft', 'arrowright', 'b', 'a'];
  let konami = 0;
  term.dom.root.addEventListener('keydown', (e) => {
    if (term.job) { konami = 0; return; }
    const key = e.key.toLowerCase();
    konami = key === KONAMI[konami] ? konami + 1 : key === KONAMI[0] ? 1 : 0;
    if (konami < KONAMI.length) return;
    konami = 0;
    e.preventDefault(); // keep the final "a" out of the input
    term.value = '';
    term.histIndex = term.history.length;
    term.task(async (signal) => {
      unlock('konami');
      await fx.bsod(term, signal, { certs: r.certifications.length });
      term.clear();
      await fx.powerOff(term, signal, { restart: true });
      await startup({ forceBoot: true, signal });
    }, { blankAfter: false });
  });

  // Idle for two minutes: the screensaver.
  const IDLE_MS = 2 * 60 * 1000;
  let idle;
  const resetIdle = () => {
    clearTimeout(idle);
    idle = setTimeout(() => {
      if (term.job || reducedMotion() || !terminalShown()) return resetIdle();
      term.task(async (signal) => {
        unlock('screensaver');
        await fx.screensaver(term, signal);
        announce();
      });
    }, IDLE_MS);
  };
  for (const ev of ['keydown', 'pointerdown', 'pointermove', 'wheel']) document.addEventListener(ev, resetIdle, { passive: true });
  resetIdle();

  applyAppearance();
  renderPrompt();

  return {
    execute,
    complete,
    startup,
    renderPrompt,
  };
}
