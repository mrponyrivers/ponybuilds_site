// Brand Deal Coach (ponybuilds.com/tools/deal-coach): the built-in brand, the scorecard, the page and the Claude route.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const C = require('../public/tools/deal-coach/coach.js');

const ROOT = path.join(__dirname, '..');
const STATS = { ytViews: 5000, shortViews: 10000 };
const play = (id, lines) => { const st = C.start(C.SCENARIOS.find(s => s.id === id), STATS); for (const l of lines) C.userTurn(st, l); return st; };

test('every example deal is complete and starts below a fair price', () => {
  assert.ok(C.SCENARIOS.length >= 6);
  const ids = new Set();
  for (const s of C.SCENARIOS) {
    assert.ok(!ids.has(s.id), s.id); ids.add(s.id);
    for (const k of ['brand', 'what', 'contact', 'ask', 'title', 'hint', 'channel']) assert.ok(s[k], `${s.id}.${k}`);
    for (const d of s.deliver) assert.ok(C.DELIVERABLES[d.what], `${s.id}: ${d.what}`);
    for (const t of s.traps) assert.ok(C.TERMS[t], `${s.id}: ${t}`);
    const st = C.start(s, STATS);
    assert.ok(st.fair.low > 0 && st.fair.high > st.fair.low, s.id);
    assert.ok(st.opening < st.fair.low, `${s.id}: the first offer should be low`);
    assert.ok(st.max > st.opening, s.id);
    assert.match(st.log[0].text, new RegExp(s.brand));
  }
});

test('fair price grows with views and never drops under the floor', () => {
  const small = C.fairRange({ ytViews: 0, shortViews: 0 }, [{ what: 'short', count: 1 }]);
  const big = C.fairRange({ ytViews: 0, shortViews: 200000 }, [{ what: 'short', count: 1 }]);
  assert.ok(small.low >= 80);
  assert.ok(big.low > small.low * 5);
  assert.deepEqual(C.fairRange(STATS, [{ what: 'film', count: 1 }]), { low: 1500, high: 3500, mid: 2500 });
});

test('prices are read from a reply; days, rounds and percents are not prices', () => {
  assert.equal(C.priceIn('My rate is €900.'), 900);
  assert.equal(C.priceIn('I can do it for 1.2k'), 1200);
  assert.equal(C.priceIn('$1,500 and paid in 30 days'), 1500);
  assert.equal(C.priceIn('900 euros, 2 rounds, 50% up front'), 900);
  assert.equal(C.priceIn('Half up front and 2 rounds of changes'), null);
  assert.equal(C.priceIn('30 days only'), null);
});

test('taking the first offer is a weak deal with a lesson', () => {
  const st = C.start(C.SCENARIOS[0], STATS);
  C.accept(st);
  assert.equal(st.status, 'deal');
  const sc = C.score(st);
  assert.ok(sc.points <= 45, String(sc.points));
  assert.ok(sc.tips.some(t => /Never take the first offer/.test(t)));
});

test('a good negotiation: price up, terms fixed, extra added, a strong grade and an email', () => {
  const st = C.start(C.SCENARIOS.find(s => s.id === 'video-app'), STATS);
  C.userTurn(st, `Thanks! My rate for this is ${C.money(st.fair.high)}.`);
  C.userTurn(st, C.TERMS.usage.say);
  C.userTurn(st, `If you add ${st.scen.perk}, ${C.TERMS.exclusivity.say}`);
  for (let i = 0; i < 3 && st.offer < st.max * 0.95; i++) C.userTurn(st, `Meet me at ${C.money(st.max)} and we have a deal.`);
  C.userTurn(st, `Deal, ${C.money(st.offer)} works for me.`);
  assert.equal(st.status, 'deal');
  assert.ok(st.offer > st.opening * 1.8, `${st.offer} vs ${st.opening}`);
  assert.equal(st.terms.exclusivity, 2);
  assert.ok(st.terms.usage >= 1);
  assert.ok(st.perkGiven);
  const sc = C.score(st);
  assert.ok(['A', 'B'].includes(sc.grade), `${sc.grade} ${sc.points}`);
  const mail = C.recapEmail(st, 'Pony');
  assert.match(mail, /^Hi Maya,/);
  assert.match(mail, new RegExp(C.money(st.offer).replace('$', '\\$')));
  assert.match(mail, /Pony$/);
});

test('the brand never goes above its ceiling', () => {
  const st = play('ai-tool', ['€99999', '€99999']);
  assert.equal(st.status, 'brand-walked');
  const st2 = C.start(C.SCENARIOS.find(s => s.id === 'ai-tool'), STATS);
  for (let i = 0; i < 6; i++) C.userTurn(st2, `I need ${C.money(st2.max * 1.3)}.`);
  assert.ok(st2.offer <= st2.max);
});

test('walking away gets one better offer, then ends the talk', () => {
  const st = C.start(C.SCENARIOS.find(s => s.id === 'laptop'), STATS);
  const before = st.offer;
  C.walkAway(st);
  assert.equal(st.status, 'open');
  assert.ok(st.offer > before);
  C.walkAway(st);
  assert.equal(st.status, 'walk');
  assert.equal(C.score(st).grade, 'Walked');
  assert.equal(C.recapEmail(st), '');
});

test('commission-only deals: asking for a fee brings real money', () => {
  const st = C.start(C.SCENARIOS.find(s => s.id === 'hosting'), STATS);
  assert.equal(st.opening, 0);
  C.userTurn(st, C.TERMS.feeOnly.say);
  assert.ok(st.offer > 0);
  assert.ok(st.terms.feeOnly >= 1);
});

test('"no deal" is not read as yes', () => {
  const st = play('perfume-ad', ["That doesn't work for me at this price, sorry."]);
  assert.notEqual(st.status, 'deal');
});

test('suggestions are offered while the talk is open, and none after', () => {
  const st = C.start(C.SCENARIOS[1], STATS);
  const s = C.suggestions(st);
  assert.ok(s.length >= 3 && s.length <= 5);
  for (const line of s) C.userTurn(C.start(C.SCENARIOS[1], STATS), line);   // every chip is a valid reply
  C.accept(st);
  assert.deepEqual(C.suggestions(st), []);
});

test('your own deal builds from your numbers', () => {
  const s = C.custom({ brand: 'Acme <b>', what: 'a notes app', short: '3', yt_integration: 1, perk: '' });
  assert.equal(s.brand, 'Acme <b>');   // the page escapes it
  assert.deepEqual(s.deliver.map(d => [d.what, d.count]), [['yt_integration', 1], ['short', 3]]);
  const st = C.start(s, STATS);
  assert.ok(st.fair.low > 0);
});

test('the page: loads the engine, names every button it needs and keeps private words out', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public/tools/deal-coach/index.html'), 'utf8');
  assert.match(html, /<script src="coach\.js"><\/script>/);
  for (const id of ['deals', 'log', 'chips', 'say', 'acceptBtn', 'walkBtn', 'grade', 'email', 'copyBtn']) assert.ok(html.includes(`id="${id}"`), id);
  const all = html + fs.readFileSync(path.join(ROOT, 'public/tools/deal-coach/coach.js'), 'utf8');
  for (const word of ['Shortical', 'Holywater', 'DramaBox', 'SIRET', 'SIREN', 'sk_live', 'ANTHROPIC_API_KEY']) assert.ok(!all.includes(word), word);
  assert.ok(!/innerHTML[^;]*\$\{(?!esc\()[^}]*text[^}]*\}/.test(html), 'chat text must be escaped');
});

// ---------- the server route, with a fake Claude ----------
let fake, srv, base, logs = '', lastBody = null, fakeReply = {};
test.before(async () => {
  fake = http.createServer((req, res) => {
    let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
      lastBody = { headers: req.headers, json: JSON.parse(b) };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ content: [{ type: 'text', text: 'Sure! ' + JSON.stringify(fakeReply) }] }));
    });
  }).listen(0);
  await new Promise(r => fake.once('listening', r));
  const port = 4700 + Math.floor(Math.random() * 400);
  srv = spawn('node', ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ANTHROPIC_API_KEY: 'test-key',
    COACH_API_URL: `http://127.0.0.1:${fake.address().port}/v1/messages`, COACH_PER_HOUR: '5', STRIPE_SECRET_KEY: '', SMTP_URL: '' } });
  srv.stdout.on('data', d => { logs += d; }); srv.stderr.on('data', d => { logs += d; });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/healthz'); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
  throw new Error('server did not start\n' + logs);
});
test.after(() => { srv && srv.kill(); fake && fake.close(); });

const body = (o = {}) => ({ brand: 'Frameforge', what: 'a video app', contact: 'Maya', ask: 'two Shorts', perk: 'a free year', opening: 200, offer: 300, max: 900,
  openingLine: 'Hi! We can offer €200.', messages: [{ from: 'you', text: 'My rate is €900.' }],
  terms: [{ key: 'usage', level: 1, now: 'a', half: 'b', fair: 'c' }, { key: 'nonsense', level: 2 }], ...o });
const post = o => fetch(base + '/api/deal-coach', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body(o)) });

test('the page is served and the site says Claude is on', async () => {
  assert.equal((await fetch(base + '/tools/deal-coach/')).status, 200);
  assert.deepEqual(await (await fetch(base + '/api/deal-coach')).json(), { ai: true });
  assert.equal((await (await fetch(base + '/healthz')).json()).deal_coach_ai, true);
});

test('Claude plays the brand; offers stay between the current offer and the ceiling; terms only improve', async () => {
  fakeReply = { reply: 'We can stretch a little.', offer: 5000, terms: { usage: 0 }, perk: true, status: 'open' };
  let j = await (await post()).json();
  assert.equal(j.reply, 'We can stretch a little.');
  assert.equal(j.offer, 900);            // capped at the ceiling
  assert.deepEqual(j.terms, { usage: 1 }); // never worse, unknown terms dropped
  assert.equal(j.perk, true);
  assert.equal(lastBody.headers['x-api-key'], 'test-key');
  assert.equal(lastBody.json.messages[0].role, 'user');
  assert.match(lastBody.json.messages[0].content, /opening message/);
  assert.match(lastBody.json.system, /hidden maximum budget is €900/);
  fakeReply = { reply: 'Deal.', offer: 10, terms: {}, status: 'deal' };
  j = await (await post()).json();
  assert.equal(j.offer, 300);            // never below the current offer
  assert.equal(j.status, 'deal');
});

test('bad requests and too many requests are refused', async () => {
  assert.equal((await post({ messages: [] })).status, 400);
  assert.equal((await post({ messages: [{ from: 'brand', text: 'hi' }] })).status, 400);
  let last;
  for (let i = 0; i < 6; i++) last = await post();
  assert.equal(last.status, 429);
});

test('the coach never tells you to ask for more than you already asked', () => {
  for (const s of C.SCENARIOS) {
    const st = C.start(s, STATS);
    C.userTurn(st, `My rate is ${C.money(st.fair.mid)}.`);
    for (const line of C.suggestions(st)) {
      const p = /^Meet me at/.test(line) ? C.priceIn(line) : null;
      if (p !== null) assert.ok(p <= st.fair.mid, `${s.id}: ${line}`);
    }
  }
});

test('the extra is only given when you ask for it', () => {
  for (const s of C.SCENARIOS) for (const k of s.traps) {
    if (k === 'feeOnly') continue;   // "commission on top" is asking for it
    const st = C.start(s, STATS);
    C.userTurn(st, C.TERMS[k].say);
    assert.equal(st.perkGiven, false, `${s.id}: ${k}`);
  }
  const st = C.start(C.SCENARIOS[0], STATS);
  C.userTurn(st, `Could you add ${st.scen.perk} on top?`);
  assert.equal(st.perkGiven, true);
});
