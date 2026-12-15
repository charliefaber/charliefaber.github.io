// A tiny case-insensitive (like Windows) virtual file system generated from the resume data.
// Resume files are read-only ("system"); anything a visitor creates is theirs to change, and is
// saved in their browser (localStorage) so it survives reloads.

const enc = new TextEncoder();

export const FS_KEY = 'cf:fs';
export const QUOTA = 256 * 1024; // bytes of visitor data; well under localStorage limits

/** Errors carry cmd.exe's exact wording, so the shell can print them as-is. */
export class FsError extends Error {
  constructor(message, { readOnly = false } = {}) {
    super(message);
    this.name = 'FsError';
    this.readOnly = readOnly; // true when it was a resume file that refused the change
  }
}

export const MSG = {
  NO_FILE: 'The system cannot find the file specified.',
  NO_PATH: 'The system cannot find the path specified.',
  DENIED: 'Access is denied.',
  BAD_NAME: 'The filename, directory name, or volume label syntax is incorrect.',
  DUPLICATE: 'A duplicate file name exists, or the file cannot be found.',
  FULL: 'There is not enough space on the disk.',
  BUSY: 'The process cannot access the file because it is being used by another process.',
};

function validName(name) {
  if (!name || name.length > 255 || /[<>:"/\\|?*\u0000-\u001f]/.test(name) || /[ .]$/.test(name)) throw new FsError(MSG.BAD_NAME);
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) throw new FsError(MSG.DENIED);
}

/** Bytes a node takes in storage (roughly: names + text). */
const weigh = (node) => node.name.length + 24 + (node.type === 'dir'
  ? [...node.children.values()].reduce((s, c) => s + weigh(c), 0)
  : String(node.content ?? '').length);

const nowDate = () => new Date();

function dir(name, children = [], extra = {}) {
  const node = { type: 'dir', name, children: new Map(), mtime: extra.mtime ?? new Date(), ...extra };
  for (const c of children) node.children.set(c.name.toLowerCase(), c);
  return node;
}

function file(name, content, extra = {}) {
  return { type: 'file', name, content, size: extra.size ?? enc.encode(content).length, mtime: extra.mtime ?? new Date(), ...extra };
}

/** A bare year like "2023" (month unknown). */
export const isYear = (v) => /^\d{4}$/.test(String(v));

/** Parses '2021-11-01', a full ISO timestamp, or a bare year (→ Jan 1) as a local calendar day. */
export const parseDay = (v) => new Date(`${isYear(v) ? `${v}-01-01` : String(v).slice(0, 10)}T12:00:00`);

/** "Present", "2023", or "Nov 2021". */
export const fmtMonth = (v) => (v === 'Present' || isYear(v) ? String(v)
  : parseDay(v).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }));

const underline = (s, ch = '=') => `${s}\n${ch.repeat(s.length)}`;

/** Wraps prose at `width` columns with a hanging indent — files read like real .txt files. */
export function wrap(text, width = 78, indent = '') {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > width - indent.length) { lines.push(line); line = w; }
    else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines.map((l, i) => (i ? indent : '') + l).join('\n');
}

export function buildFileSystem({ resume: r, posts = [] }, { storage = null } = {}) {
  const experience = [
    underline('PROFESSIONAL EXPERIENCE'),
    ...r.experience.map((j) => [
      '',
      `${j.role} — ${j.company} (${j.location})`,
      `${fmtMonth(j.start)} – ${fmtMonth(j.end)}`,
      ...j.highlights.map((h) => `  * ${wrap(h, 76, '    ')}`),
    ].join('\n')),
  ].join('\n');

  const education = [
    underline('EDUCATION'),
    ...r.education.map((e) => `\n${e.degree}${e.focus ? ` (${e.focus})` : ''}\n${e.school}, ${e.location} — ${e.year}`),
  ].join('\n');

  const certifications = [
    underline(`CERTIFICATIONS (${r.certifications.length})`),
    '',
    ...r.certifications.map((c) => `  * ${c}`),
  ].join('\n');

  const skills = [
    underline('SKILLS'),
    ...r.skills.map((g) => `\n${g.group}:\n  ${wrap(g.items.join(', '), 76, '  ')}`),
  ].join('\n');

  const about = [
    underline(`${r.name.toUpperCase()} — ${r.role}`),
    '',
    wrap(r.summary),
    '',
    r.tagline,
  ].join('\n');

  const contact = [
    underline('CONTACT'),
    '',
    `Email:     ${r.email}`,
    `GitHub:    https://github.com/${r.github}`,
    `Location:  ${r.location}`,
    '',
    "Tip: run 'email' or 'start github' to open these.",
  ].join('\n');

  const readme = [
    underline('README'),
    '',
    "Welcome to C:\\Faber — Charlie Faber's resume, as a file system.",
    '',
    '  dir                 list files          (alias: ls)',
    '  cd resume           change directory',
    '  type about.txt      print a file        (alias: cat)',
    '  md notes            make a folder       (alias: mkdir)',
    '  echo hi > a.txt     write a file        (>> adds a line)',
    '  start resume.pdf    open the PDF resume',
    '  help                everything else',
    '',
    'Tab completes names. Up/Down recalls history. Esc clears the line.',
    '',
    'The resume files are read-only. Files and folders you make are yours:',
    'copy, move, ren and del them. They stay in this browser until you',
    "run 'format c:'.",
  ].join('\n');

  const blog = posts.map((p) => file(
    `${p.date}-${p.slug}.txt`,
    `${underline(p.title)}\n${p.date}\n\n${wrap(p.text)}\n\nRead online: ${p.url}`,
    { mtime: new Date(`${p.date}T09:00:00`), url: p.url, title: p.title },
  ));

  const pdf = file('resume.pdf', '', { size: 304219, url: r.resume_pdf, binary: true });

  const faber = dir('Faber', [
    file('about.txt', about),
    file('contact.txt', contact),
    file('readme.txt', readme),
    pdf,
    dir('resume', [
      file('experience.txt', experience),
      file('education.txt', education),
      file('certifications.txt', certifications),
      file('skills.txt', skills),
    ]),
    dir('blog', blog),
    file('secrets.txt', [
      'You found the hidden file. Nice — you know about dir /a.',
      '',
      "Secret #1: the prompt C:\\Faber> is a pun. C. Faber. Get it?",
      'Secret #2: this machine has more commands than HELP admits. Try "tracert",',
      '           "tasklist", "clippy" or "git log". Salesforce people: try SOQL.',
      'Secret #3: Windows never really deletes anything. Look at the top of C:\\.',
      'Secret #4: type "secrets" to see which easter eggs you have found.',
      'Secret #5: if you got this far, you should probably email me.',
    ].join('\n'), { hidden: true, egg: 'hidden' }),
  ]);

  const recycleBin = dir('$Recycle.Bin', [
    file('first_resume_draft.txt', [
      underline('RESUME (draft 1) (DO NOT SEND)'),
      '',
      'OBJECTIVE: To obtain a position.',
      '',
      'SKILLS',
      '  * Microsoft Word (expert)',
      '  * Typing (fast)',
      '  * Detail-orientated',
      '  * Proofreding',
      '',
      'EXPERIENCE',
      '  * Built a website. It had a visitor counter. The counter said 3.',
      '',
      'REFERENCES: Available upon request. (Please do not request.)',
    ].join('\n'), { mtime: new Date('2013-08-14T23:41:00'), egg: 'recycle' }),
  ], { hidden: true, mtime: new Date('2013-08-14T23:42:00') });

  const root = dir('C:', [
    faber,
    recycleBin,
    dir('Program Files', [], { locked: true }),
    dir('Windows', [], { locked: true }),
  ]);
  // Everything generated from the resume is read-only.
  const protect = (node) => { node.system = true; if (node.type === 'dir') node.children.forEach(protect); };
  protect(root);
  return new FileSystem(root, storage);
}

export class FileSystem {
  /** `storage` is { get(key, fallback), set(key, value) }; without it, changes last until reload. */
  constructor(root, storage = null) {
    this.root = root;
    this.home = ['Faber'];
    this.storage = storage;
    this.used = 0;
    this.load();
  }

  /** Splits a typed path into a starting folder and its parts. No existence checks. */
  parse(cwd, input = '') {
    let path = String(input).trim().replace(/^"|"$/g, '').replace(/\//g, '\\');
    let segs;
    if (/^c:/i.test(path)) { segs = []; path = path.slice(2); }
    else if (path.startsWith('~')) { segs = [...this.home]; path = path.slice(1); }
    else if (path.startsWith('\\')) segs = [];
    else segs = [...cwd];
    return { segs, parts: path.split('\\').filter((p) => p && p !== '.') };
  }

  /** Where a typed path points, whether or not it exists (for messages like "Could Not Find C:\Faber\x"). */
  absolute(cwd, input) {
    const { segs, parts } = this.parse(cwd, input);
    for (const p of parts) { if (p === '..') segs.pop(); else segs.push(p); }
    return segs;
  }

  /** Path segments (without the drive) → node, or null. */
  get(segments) {
    let node = this.root;
    for (const s of segments) {
      if (node.type !== 'dir' || node.locked) return null;
      node = node.children.get(s.toLowerCase());
      if (!node) return null;
    }
    return node;
  }

  /**
   * Resolves a user-typed path against the cwd. Accepts \ or /, C:\ absolute paths, ~, . and ..
   * Returns canonical segments (real-cased names) or null if any part doesn't exist.
   */
  resolve(cwd, input = '') {
    const { segs, parts } = this.parse(cwd, input);
    for (const part of parts) {
      if (part === '..') { segs.pop(); continue; }
      const parent = this.get(segs);
      if (!parent || parent.type !== 'dir') return null;
      if (parent.locked) return { segs: [...segs, part], locked: true };
      const child = parent.children.get(part.toLowerCase());
      if (!child) return null;
      segs.push(child.name);
    }
    return { segs, node: this.get(segs) };
  }

  /** Lists children for completion: returns names (with the user's typed dir prefix) matching `partial`. */
  completions(cwd, partial, { dirsOnly = false } = {}) {
    const norm = partial.replace(/\//g, '\\');
    const cut = norm.lastIndexOf('\\') + 1;
    const prefix = partial.slice(0, cut);
    const stem = norm.slice(cut).toLowerCase();
    const base = cut ? this.resolve(cwd, prefix) : { node: this.get(cwd) };
    if (!base?.node || base.node.type !== 'dir') return [];
    return [...base.node.children.values()]
      .filter((n) => (!dirsOnly || n.type === 'dir') && n.name.toLowerCase().startsWith(stem) && (!n.hidden || stem))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((n) => prefix + n.name);
  }

  /**
   * Resolves a path whose last part may hold * or ? wildcards ("*.*" also matches names without a dot,
   * like cmd). Returns [{ segs, node }]; a path without wildcards gives its one match, or none.
   */
  glob(cwd, input, { hidden = false } = {}) {
    const norm = String(input).trim().replace(/^"|"$/g, '').replace(/\//g, '\\');
    const cut = norm.lastIndexOf('\\');
    const pat = norm.slice(cut + 1);
    if (!/[*?]/.test(pat)) {
      const res = this.resolve(cwd, input);
      return res?.node && !res.locked && !res.node.locked ? [res] : [];
    }
    const base = cut < 0 ? { segs: [...cwd], node: this.get(cwd) } : this.resolve(cwd, norm.slice(0, cut + 1));
    if (!base?.node || base.node.type !== 'dir' || base.node.locked) return [];
    const re = new RegExp(`^${pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
    return [...base.node.children.values()]
      .filter((n) => (hidden || !n.hidden) && (pat === '*.*' || re.test(n.name)))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
      .map((n) => ({ segs: [...base.segs, n.name], node: n }));
  }

  /* ---------- writing ---------- */

  /** Throws unless the node (and, for a folder, everything in it) may be changed or removed. */
  assertWritable(node) {
    if (node.system) throw new FsError(MSG.DENIED, { readOnly: true });
    if (node.readonly) throw new FsError(MSG.DENIED);
    if (node.type === 'dir') node.children.forEach((c) => this.assertWritable(c));
  }

  /** The existing folder a new name would go in: { dirSegs, dir, name }. */
  target(cwd, input) {
    const norm = String(input).trim().replace(/^"|"$/g, '').replace(/\//g, '\\').replace(/\\+$/, '');
    const cut = norm.lastIndexOf('\\');
    const name = norm.slice(cut + 1);
    const res = cut < 0 ? { segs: [...cwd], node: this.get(cwd) } : this.resolve(cwd, norm.slice(0, cut + 1));
    if (res?.locked || res?.node?.locked) throw new FsError(MSG.DENIED);
    if (!res?.node || res.node.type !== 'dir') throw new FsError(MSG.NO_PATH);
    validName(name);
    return { dirSegs: res.segs, dir: res.node, name };
  }

  reserve(bytes) {
    if (this.used + bytes > QUOTA) throw new FsError(MSG.FULL);
  }

  /** Creates (or replaces, or appends a line to) a file. `props` keeps a copied PDF openable. */
  writeFile(cwd, input, content = '', { append = false, props = null } = {}) {
    const { dir, name } = this.target(cwd, input);
    const existing = dir.children.get(name.toLowerCase());
    if (existing?.type === 'dir') throw new FsError(MSG.DENIED);
    if (existing) this.assertWritable(existing);
    let text = String(content);
    if (append && existing && !existing.binary) text = existing.content && text ? `${existing.content}\n${text}` : existing.content || text;
    this.reserve(text.length - String(existing?.content ?? '').length + (existing ? 0 : name.length + 24));
    const node = file(existing?.name ?? name, text, props?.binary ? { binary: true, url: props.url, size: props.size } : {});
    dir.children.set(name.toLowerCase(), node);
    dir.mtime = nowDate();
    this.save();
    return node;
  }

  /** MD: creates the folder and any missing folders on the way, like mkdir -p. */
  mkdir(cwd, input) {
    const { segs, parts } = this.parse(cwd, input);
    let node = this.get(segs);
    if (!node) throw new FsError(MSG.NO_PATH);
    let created = false;
    try {
      for (const part of parts) {
        if (part === '..') { segs.pop(); node = this.get(segs); continue; }
        if (node.locked) throw new FsError(MSG.DENIED);
        let child = node.children.get(part.toLowerCase());
        if (!child) {
          validName(part);
          this.reserve(part.length + 24);
          child = dir(part);
          node.children.set(part.toLowerCase(), child);
          node.mtime = nowDate();
          created = true;
        } else if (child.type !== 'dir') {
          throw new FsError(`A subdirectory or file ${input} already exists.`);
        }
        segs.push(child.name);
        node = child;
      }
    } finally {
      if (created) this.save();
    }
    if (!created) throw new FsError(`A subdirectory or file ${input} already exists.`);
  }

  /** Deletes a file, or a folder and everything in it. */
  remove(segs) {
    const node = this.get(segs);
    if (!node || !segs.length) throw new FsError(MSG.NO_FILE);
    this.assertWritable(node);
    const parent = this.get(segs.slice(0, -1));
    parent.children.delete(node.name.toLowerCase());
    parent.mtime = nowDate();
    this.save();
  }

  /** A visitor-owned deep copy (of a resume file too: copies are yours to change). */
  clone(node, { deep = true } = {}) {
    if (node.type === 'file') return file(node.name, node.content, node.binary ? { binary: true, url: node.url, size: node.size } : {});
    const kids = [...node.children.values()].filter((c) => !c.locked && (deep || c.type === 'file'));
    return dir(node.name, kids.map((c) => this.clone(c, { deep })));
  }

  /** Puts a node in a folder. With `replace`, an existing file (or folder, for a folder) of that name goes first. */
  add(dirSegs, node, { replace = false } = {}) {
    const parent = this.get(dirSegs);
    if (!parent || parent.type !== 'dir') throw new FsError(MSG.NO_PATH);
    if (parent.locked) throw new FsError(MSG.DENIED);
    validName(node.name);
    const key = node.name.toLowerCase();
    const existing = parent.children.get(key);
    if (existing) {
      if (!replace || existing.type !== node.type) throw new FsError(MSG.DUPLICATE);
      this.assertWritable(existing);
    }
    this.reserve(weigh(node) - (existing ? weigh(existing) : 0));
    parent.children.set(key, node);
    parent.mtime = nowDate();
    this.save();
  }

  /** MOVE / REN: moves a node into a folder under `name`. Checks everything before changing anything. */
  move(srcSegs, dirSegs, name, { replace = false } = {}) {
    const node = this.get(srcSegs);
    if (!node || !srcSegs.length) throw new FsError(MSG.NO_FILE);
    this.assertWritable(node);
    const from = this.get(srcSegs.slice(0, -1));
    const to = this.get(dirSegs);
    if (!to || to.type !== 'dir') throw new FsError(MSG.NO_PATH);
    if (to.locked) throw new FsError(MSG.DENIED);
    if (node.type === 'dir' && within(dirSegs, srcSegs)) throw new FsError(MSG.BUSY); // into itself
    validName(name);
    const existing = to.children.get(name.toLowerCase());
    if (existing && existing !== node) {
      if (!replace || existing.type === 'dir' || node.type === 'dir') throw new FsError(MSG.DUPLICATE);
      this.assertWritable(existing);
    }
    from.children.delete(node.name.toLowerCase());
    node.name = name;
    to.children.set(name.toLowerCase(), node);
    from.mtime = to.mtime = nowDate();
    this.save();
  }

  /** COPY /B file +,, (what touch does): bumps the timestamp. */
  touch(segs) {
    const node = this.get(segs);
    if (!node) throw new FsError(MSG.NO_FILE);
    this.assertWritable(node);
    node.mtime = nowDate();
    this.save();
  }

  /** ATTRIB +R -R +H -H on a visitor's own files. */
  setAttrs(segs, changes) {
    const node = this.get(segs);
    if (!node) throw new FsError(MSG.NO_FILE);
    if (node.system) throw new FsError(MSG.DENIED, { readOnly: true });
    for (const c of changes) {
      const on = c[0] === '+';
      if (/r$/i.test(c)) node.readonly = on;
      else node.hidden = on;
    }
    this.save();
  }

  /** Removes every visitor file and folder. Returns how many top-level items went. */
  wipe() {
    let count = 0;
    const walk = (node) => node.children.forEach((c, key) => {
      if (!c.system) { node.children.delete(key); count++; } else if (c.type === 'dir') walk(c);
    });
    walk(this.root);
    this.save();
    return count;
  }

  /* ---------- persistence ---------- */

  save() {
    const entries = [];
    const walk = (node, segs) => node.children.forEach((c) => {
      const p = [...segs, c.name];
      if (!c.system) {
        const e = { p, m: +c.mtime };
        if (c.type === 'dir') e.d = 1;
        else {
          e.c = c.content;
          if (c.binary) Object.assign(e, { b: 1, u: c.url, s: c.size });
        }
        if (c.hidden) e.h = 1;
        if (c.readonly) e.r = 1;
        entries.push(e);
      }
      if (c.type === 'dir' && !c.locked) walk(c, p);
    });
    walk(this.root, []);
    this.used = JSON.stringify(entries).length;
    this.storage?.set(FS_KEY, entries);
  }

  load() {
    const entries = this.storage?.get(FS_KEY, null);
    if (!Array.isArray(entries)) return;
    for (const e of entries) {
      try {
        const name = e.p.at(-1);
        const parent = this.get(e.p.slice(0, -1));
        if (!parent || parent.type !== 'dir' || parent.locked || parent.children.has(name.toLowerCase())) continue;
        validName(name);
        const mtime = new Date(e.m || Date.now());
        // A stored "PDF" may only point back at this site (it's a copy of resume.pdf).
        const pdf = e.b && /^\/(?!\/)/.test(e.u) ? { binary: true, url: e.u, size: Number(e.s) || 0 } : {};
        const node = e.d ? dir(name, [], { mtime }) : file(name, String(e.c ?? ''), { mtime, ...pdf });
        if (e.h) node.hidden = true;
        if (e.r) node.readonly = true;
        parent.children.set(name.toLowerCase(), node);
      } catch { /* skip an entry that no longer fits */ }
    }
    this.used = JSON.stringify(entries).length;
  }
}

/** True when `inner` is `outer` or somewhere inside it. */
export const within = (inner, outer) => outer.length <= inner.length
  && outer.every((s, i) => s.toLowerCase() === inner[i].toLowerCase());

export { file as makeFile };

export const formatPath = (segs) => `C:\\${segs.join('\\')}`;
