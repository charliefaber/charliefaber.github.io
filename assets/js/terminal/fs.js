// A tiny read-only, case-insensitive (like Windows) virtual file system generated from the résumé data.

const enc = new TextEncoder();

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

export function buildFileSystem({ resume: r, posts = [] }) {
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
    "Welcome to C:\\Faber — Charlie Faber's résumé, as a file system.",
    '',
    '  dir                 list files          (alias: ls)',
    '  cd resume           change directory',
    '  type about.txt      print a file        (alias: cat)',
    '  start resume.pdf    open the PDF résumé',
    '  help                everything else',
    '',
    'Tab completes names. Up/Down recalls history. Esc clears the line.',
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
      'Secret #2: try "matrix", "color 0e", "git log" or "shutdown".',
      'Secret #3: if you got this far, you should probably email me.',
    ].join('\n'), { hidden: true }),
  ]);

  const root = dir('C:', [
    faber,
    dir('Program Files', [], { locked: true }),
    dir('Windows', [], { locked: true }),
  ]);
  return new FileSystem(root);
}

export class FileSystem {
  constructor(root) {
    this.root = root;
    this.home = ['Faber'];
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
    let path = input.trim().replace(/^"|"$/g, '').replace(/\//g, '\\');
    let segs;
    if (/^c:/i.test(path)) { segs = []; path = path.slice(2); }
    else if (path.startsWith('~')) { segs = [...this.home]; path = path.slice(1); }
    else if (path.startsWith('\\')) segs = [];
    else segs = [...cwd];

    for (const part of path.split('\\')) {
      if (!part || part === '.') continue;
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
}

export const formatPath = (segs) => `C:\\${segs.join('\\')}`;
