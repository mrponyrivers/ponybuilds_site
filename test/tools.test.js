// The Tool Shelf (ponybuilds.com/tools): its list file is valid and everything it points to exists.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const PUB = path.join(__dirname, '..', 'public');
const data = JSON.parse(fs.readFileSync(path.join(PUB, 'tools', 'tools.json'), 'utf8'));

test('every tool has a unique slug, a known group and its words', () => {
  const groups = new Set(data.groups.map(g => g.id));
  const slugs = data.tools.map(t => t.slug);
  assert.strictEqual(new Set(slugs).size, slugs.length);
  for (const t of data.tools) {
    assert.ok(/^[a-z0-9-]+$/.test(t.slug), t.slug);
    assert.ok(groups.has(t.group), `${t.slug}: group ${t.group}`);
    for (const k of ['name', 'line', 'what']) assert.ok(typeof t[k] === 'string' && t[k].length > 2, `${t.slug}.${k}`);
    assert.ok(['live', 'private'].includes(t.status), `${t.slug}: status`);
    if (t.built) assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(t.built), `${t.slug}: built`);
  }
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(data.updated));
});

test('images and on-site links exist; only live tools link to a page here', () => {
  for (const t of data.tools) {
    if (t.image) assert.ok(fs.existsSync(path.join(PUB, t.image)), `${t.slug}: ${t.image}`);
    if (t.href) { assert.ok(t.href.startsWith('/'), t.href); assert.strictEqual(t.status, 'live', t.slug); assert.ok(fs.existsSync(path.join(PUB, t.href, 'index.html')), t.href); }
  }
});

test('no "built with AI" lines and no client names on the public shelf', () => {
  const all = fs.readFileSync(path.join(PUB, 'tools', 'tools.json'), 'utf8') + fs.readFileSync(path.join(PUB, 'tools', 'index.html'), 'utf8');
  assert.ok(!/built with ai|made with ai/i.test(all));
  for (const name of ['Shortical', 'Holywater', 'DramaBox', 'SIRET', 'SIREN']) assert.ok(!all.includes(name), name);
});

test('the homepage links to the shelf', () => {
  const home = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
  assert.ok(home.includes('href="/tools"'));
});
