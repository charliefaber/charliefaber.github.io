// Run with `node --test` (Node 22+, no dependencies). Covers the parsers and the file system:
// the logic where a bug would lose a visitor's files or let them change the resume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFileSystem, FsError, MSG } from '../assets/js/terminal/fs.js';
import { tokenize, splitRedirect } from '../assets/js/terminal/shell.js';

const resume = {
  name: 'Test Person', role: 'Engineer', tagline: 'Tagline.', summary: 'Summary.',
  email: 'test@example.com', github: 'test', location: 'Atlanta, GA', resume_pdf: '/resume.pdf',
  experience: [{ role: 'Dev', company: 'Co', location: 'Remote', start: '2020-01-01', end: 'Present', highlights: ['Did things.'] }],
  education: [{ degree: 'B.S.', school: 'U', location: 'GA', year: 2015 }],
  certifications: ['Cert'],
  skills: [{ group: 'Languages', items: ['JS'] }],
};

/** A localStorage stand-in that serializes like the real one. */
function memoryStorage() {
  const m = new Map();
  return { get: (k, fallback) => (m.has(k) ? JSON.parse(m.get(k)) : fallback), set: (k, v) => m.set(k, JSON.stringify(v)) };
}
const newFs = (storage = memoryStorage()) => buildFileSystem({ resume, posts: [] }, { storage });
const home = ['Faber'];

test('tokenize keeps quoted arguments whole', () => {
  assert.deepEqual(tokenize('type "my file.txt" b'), ['type', 'my file.txt', 'b']);
});

test('splitRedirect finds targets outside quotes only', () => {
  assert.deepEqual(splitRedirect('echo hi > "a b.txt"'), { text: 'echo hi ', target: 'a b.txt', append: false, errNull: false });
  assert.deepEqual(splitRedirect('echo hi >> a.txt 2>nul'), { text: 'echo hi  ', target: 'a.txt', append: true, errNull: true });
  assert.equal(splitRedirect('echo "a > b"').target, null);
  assert.equal(splitRedirect('dir 2>&1 > out.txt').target, 'out.txt');
  assert.equal(splitRedirect('echo hi >').target, ''); // a redirect with no file is a syntax error
});

test('paths resolve case-insensitively to their real names', () => {
  const fs = newFs();
  assert.deepEqual(fs.resolve(home, 'RESUME\\Experience.TXT').segs, ['Faber', 'resume', 'experience.txt']);
  assert.deepEqual(fs.resolve(home, '../..').segs, []); // stops at C:\
  assert.equal(fs.resolve(home, 'nope.txt'), null);
});

test('resume files are read-only', () => {
  const fs = newFs();
  assert.throws(() => fs.writeFile(home, 'about.txt', 'hacked'), (e) => e instanceof FsError && e.readOnly);
  assert.throws(() => fs.remove(['Faber', 'resume']), (e) => e instanceof FsError && e.readOnly);
});

test("a visitor's files survive a reload", () => {
  const storage = memoryStorage();
  const fs = newFs(storage);
  fs.mkdir(home, 'notes\\2026');
  fs.writeFile(home, 'notes\\2026\\todo.txt', 'one');
  fs.writeFile(home, 'notes\\2026\\todo.txt', 'two', { append: true });

  const reloaded = newFs(storage);
  assert.equal(reloaded.resolve(home, 'notes\\2026\\todo.txt').node.content, 'one\ntwo');
  assert.equal(reloaded.wipe(), 1);
  assert.equal(newFs(storage).resolve(home, 'notes'), null);
});

test('a folder cannot move into itself', () => {
  const fs = newFs();
  fs.mkdir(home, 'a\\b');
  assert.throws(() => fs.move(['Faber', 'a'], ['Faber', 'a', 'b'], 'a'), { message: MSG.BUSY });
});

test('writes past the quota fail without saving', () => {
  const fs = newFs();
  assert.throws(() => fs.writeFile(home, 'big.txt', 'x'.repeat(300 * 1024)), { message: MSG.FULL });
  assert.equal(fs.resolve(home, 'big.txt'), null);
});

test('invalid and reserved names are refused', () => {
  const fs = newFs();
  assert.throws(() => fs.writeFile(home, 'a?.txt', ''), { message: MSG.BAD_NAME });
  assert.throws(() => fs.writeFile(home, 'CON', ''), { message: MSG.DENIED });
});
