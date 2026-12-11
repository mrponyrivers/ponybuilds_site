// Brand Deal Coach: the practice brand, its deals and the scorecard.
// Runs in the browser (window.DealCoach) and in Node for the tests (require).
// Prices are a rough guide built from common creator rates, not a promise.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DealCoach = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const money = n => '€' + Math.round(Number(n) || 0).toLocaleString('en-US');
  const roundTo = (n, step) => Math.round(n / step) * step;
  const nice = n => (n >= 2000 ? roundTo(n, 100) : n >= 300 ? roundTo(n, 25) : roundTo(n, 5));
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  // ---------- what each piece of work is worth ----------
  // € per 1,000 average views, with a floor so tiny channels still charge for their time.
  const DELIVERABLES = {
    yt_integration: { name: 'mention inside a YouTube video (30-60 s)', views: 'yt', rate: [15, 30], floor: 120 },
    yt_dedicated:   { name: 'whole YouTube video about them',            views: 'yt', rate: [30, 60], floor: 300 },
    short:          { name: 'Short / Reel / TikTok',                      views: 'short', rate: [8, 16], floor: 80 },
    story:          { name: 'Instagram story',                            views: 'short', rate: [2, 4], floor: 25 },
    link_month:     { name: 'link in every video description for a month', views: 'yt', rate: [4, 8], perMonth: 4, floor: 60 },
    film:           { name: '30-second AI ad made by your studio',        fixed: [1500, 3500] },
    episode_song:   { name: 'their music in an episode, with a credit',   views: 'short', rate: [3, 6], floor: 40 },
  };

  function fairRange(stats, deliver) {
    const v = { yt: Math.max(0, Number(stats && stats.ytViews) || 0), short: Math.max(0, Number(stats && stats.shortViews) || 0) };
    let low = 0, high = 0;
    for (const d of deliver || []) {
      const t = DELIVERABLES[d.what]; if (!t) continue;
      const n = Math.max(1, Number(d.count) || 1);
      if (t.fixed) { low += t.fixed[0] * n; high += t.fixed[1] * n; continue; }
      const views = v[t.views] * (t.perMonth || 1);
      low += Math.max(t.floor, views * t.rate[0] / 1000) * n;
      high += Math.max(t.floor * 1.6, views * t.rate[1] / 1000) * n;
    }
    low = nice(low); high = Math.max(nice(high), low + 25);
    return { low, high, mid: nice((low + high) / 2) };
  }
  const deliverText = deliver => (deliver || []).map(d => `${d.count > 1 ? d.count + ' × ' : '1 '}${DELIVERABLES[d.what].name}`).join(', ');

  // ---------- the traps brands put in a first offer ----------
  // level 0 = their first ask, 1 = half fixed, 2 = fair for you.
  const TERMS = {
    usage: {
      label: 'Using your video as an ad',
      levels: ['Video can run as a paid ad, forever', 'Paid ads for 12 months, no extra fee', "Shared from the brand's own pages only; paid ads cost extra per month"],
      re: /\b(usage|ads?\b|advert|paid (ads?|media)|whitelist|boost|forever|perpetual|rights?)\b/i,
      say: 'Using it as a paid ad is extra: 30% more per month they run it. Sharing it from your own pages is included.',
      tip: 'You let them use your video as an ad with no time limit. Ad use is normally paid by the month.',
    },
    exclusivity: {
      label: 'Working with their competitors',
      levels: ['No deals with any competitor for 6 months', 'No competitors for 3 months', 'No direct competitor for 30 days'],
      re: /\b(exclusiv\w*|competitors?|other (brands|apps|companies))\b/i,
      say: "I can't block 6 months of work at this price. 30 days with direct competitors only, or it costs more.",
      tip: 'You agreed to months without working for their competitors. Each month of that has a price.',
    },
    revisions: {
      label: 'Rounds of changes',
      levels: ['Unlimited changes until they are happy', '3 rounds of changes', '2 rounds of changes included; more are paid'],
      re: /\b(revisions?|rounds?|changes|edits|approval)\b/i,
      say: 'Two rounds of changes are included. Extra rounds are paid.',
      tip: 'Unlimited changes can turn one job into five. Put a number on it.',
    },
    payment: {
      label: 'When you get paid',
      levels: ['Paid 90 days after it goes live', 'Paid 45 days after it goes live', 'Half up front, the rest on delivery'],
      re: /\b(upfront|up front|deposit|advance|half|50 ?%|net ?\d+|days?|pay(ment)? (terms|date)|invoice)\b/i,
      say: 'I ask for half up front and the rest when it goes live.',
      tip: 'Waiting 90 days for your money is a loan to the brand. Ask for half up front.',
    },
    ownership: {
      label: 'Who owns the work',
      levels: ['Brand owns everything forever, worldwide', 'Brand owns the final ad; raw files stay with the creator', '2-year licence for the brand; the creator keeps ownership and can show it in a portfolio'],
      re: /\b(own|owner|ownership|licen[cs]e|buyout|portfolio|copyright)\b/i,
      say: 'You get a 2-year licence to use the ad everywhere. I keep ownership and can show it in my portfolio.',
      tip: 'You sold your work forever. A licence for a set time earns you more and keeps your portfolio.',
    },
    feeOnly: {
      label: 'A real fee, not just commission',
      levels: ['Commission on sales only, no fee', 'A small fee plus commission', 'A full fee, with commission on top'],
      re: /\b(flat fee|fee|guarantee|base (rate|pay)|upfront fee|commission only|affiliate only)\b/i,
      say: 'Commission alone means I carry all the risk. I work for a flat fee, and your code can sit on top.',
      tip: "Commission-only deals pay nothing if sales are slow. Get a fee first.",
    },
  };

  // ---------- deals Pony could actually do ----------
  // open / max: the brand's first offer and hidden ceiling, as a share of your fair price.
  const SCENARIOS = [
    { id: 'video-app', channel: 'Legends of Ren', title: 'A video app sponsors your samurai series',
      brand: 'Frameforge', what: 'a video editing app (the kind of deal CapCut or Kling could offer)', contact: 'Maya',
      ask: 'a 15-second mention of Frameforge inside one episode, plus a link in your bio for a week',
      deliver: [{ what: 'short', count: 2 }], open: 0.45, max: 1.1, traps: ['usage', 'exclusivity'],
      perk: 'a free year of Frameforge Pro', hint: 'Video apps love AI series: your episodes show what their app can do.' },
    { id: 'ai-tool', channel: 'Pony Builds', title: 'An AI coding tool sponsors a tutorial',
      brand: 'Patchwork AI', what: 'an AI coding assistant', contact: 'Leo',
      ask: 'a whole Pony Builds tutorial built with Patchwork AI, plus one Short',
      deliver: [{ what: 'yt_dedicated', count: 1 }, { what: 'short', count: 1 }], open: 0.5, max: 1.15, traps: ['revisions', 'payment'],
      perk: 'free Pro seats for your viewers', hint: 'A tutorial is the best ad a dev tool can buy. Charge for the whole video.' },
    { id: 'hosting', channel: 'Pony Builds', title: 'A hosting company wants a link in every video',
      brand: 'Driftbox', what: 'a website hosting company', contact: 'Sam',
      ask: 'a link and a 10-second mention in every Pony Builds video for 3 months',
      deliver: [{ what: 'link_month', count: 3 }, { what: 'yt_integration', count: 2 }], open: 0, max: 1.05, traps: ['feeOnly', 'exclusivity'],
      perk: 'a 25% affiliate commission', hint: 'They will open with commission only. Your job is to get a fee.' },
    { id: 'laptop', channel: 'Pony Builds', title: 'A laptop brand sends gear for your studio video',
      brand: 'Lumen', what: 'a laptop maker', contact: 'Ines',
      ask: 'a "my AI studio setup" video featuring the new Lumen laptop, plus 3 stories',
      deliver: [{ what: 'yt_integration', count: 1 }, { what: 'story', count: 3 }], open: 0.2, max: 0.95, traps: ['usage', 'revisions'],
      perk: 'keeping the laptop', hint: "They'll offer the laptop instead of money. The laptop is a perk, not the fee." },
    { id: 'perfume-ad', channel: 'Clip Cartel Studio', title: 'A Paris perfume brand wants a 30-second AI ad',
      brand: 'Maison Vey', what: 'a Paris perfume house', contact: 'Claire',
      ask: 'one 30-second AI ad for their new perfume, made by your studio',
      deliver: [{ what: 'film', count: 1 }], open: 0.5, max: 1.05, traps: ['ownership', 'revisions', 'payment'],
      perk: 'a credit and link on their website', hint: 'Studio work is priced by the job, not by your views.' },
    { id: 'controller', channel: 'Clip Cartel GTA', title: 'A game controller brand sponsors your GTA clips',
      brand: 'Stormpad', what: 'a gaming controller brand', contact: 'Jay',
      ask: '5 GTA clips with Stormpad on screen and their discount code in the caption',
      deliver: [{ what: 'short', count: 5 }], open: 0.25, max: 1.0, traps: ['feeOnly', 'usage'],
      perk: '15% commission on every sale with your code', hint: 'Gaming brands love codes. Get a fee, then add the code on top.' },
    { id: 'music-app', channel: 'Legends of Ren', title: 'A music library wants its songs in your episodes',
      brand: 'Loopsmith', what: 'a music library for creators', contact: 'Nora',
      ask: 'Loopsmith music in 10 episodes, with "Music by Loopsmith" on screen',
      deliver: [{ what: 'episode_song', count: 10 }], open: 0.4, max: 1.1, traps: ['exclusivity', 'payment'],
      perk: 'free use of their whole library', hint: 'Free music is nice, but 10 episodes of credits is real advertising.' },
  ];

  const TRADE_RE = /\b(if you|in exchange|in return|happy to|i can (add|include|do)|i['’]?ll (add|include|throw))\b/i;
  const WALK_RE = /\b(walk away|no thanks|i['’]?ll pass|not interested|doesn['’]?t work for me|not for me|i have to pass|goodbye|bye)\b/i;
  const ACCEPT_RE = /(^\s*(deal|ok(ay)?|yes|yep|sure|done)\b)|\b(it['’]?s a deal|we have a deal|deal at|accept(ed)?|agreed|works for me|let['’]?s do it|i['’]?m in|lock it in|sounds good)\b/i;
  const NOT_RE = /\b(not|don['’]?t|doesn['’]?t|can['’]?t|won['’]?t|no)\b[^.?!]{0,20}\b(work|deal|accept|agree|good)/i;
  const PERK_RE = /\b(affiliate|commission|code|perk|free (pro|plan|account|year|seats?|laptop|music|library)|credits?|bonus|on top|throw in)\b/i;

  // Money in a message: "€800", "$1,200", "1.2k", "900 euros". Numbers that are days, %, rounds or months are skipped.
  function priceIn(text) {
    const s = String(text || '');
    const re = /([€$£])?\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(k\b)?\s*(euros?|eur|dollars?|usd|%|days?|months?|weeks?|rounds?|seconds?|secs?|s\b|minutes?|mins?|years?|x\b|clips?|videos?|episodes?|stories|views?)?/gi;
    let best = null, m;
    while ((m = re.exec(s))) {
      const unit = (m[4] || '').toLowerCase();
      if (unit && !/^(euros?|eur|dollars?|usd)$/.test(unit)) continue;
      let n = parseFloat(m[2].replace(/,/g, ''));
      if (m[3]) n *= 1000;
      const sure = !!(m[1] || unit);
      if (!sure && n < 50) continue;
      if (best === null || (sure && !best.sure) || (sure === best.sure && n > best.n)) best = { n, sure };
    }
    return best ? best.n : null;
  }

  // ---------- a negotiation ----------
  function start(scen, stats) {
    const fair = fairRange(stats, scen.deliver);
    const max = nice(fair.high * scen.max);
    const opening = scen.open > 0 ? nice(fair.mid * scen.open) : 0;
    const terms = {}; for (const k of scen.traps) terms[k] = 0;
    const st = { scen, stats, fair, max, opening, offer: opening, terms, perkGiven: false, perkAsked: false,
      round: 0, counters: 0, firstCounter: null, lastAsk: null, strikes: 0, lastChance: false, ceilingTold: false,
      status: 'open', log: [] };
    st.log.push({ from: 'brand', text: openingLine(st) });
    return st;
  }

  function termsNow(st) { return Object.keys(st.terms).map(k => TERMS[k].levels[st.terms[k]]); }

  function openingLine(st) {
    const s = st.scen;
    const fee = st.opening > 0 ? `We can offer ${money(st.opening)}` : `We work on commission only: ${s.perk}`;
    const t = s.traps.map(k => TERMS[k].levels[0].toLowerCase()).join('; ');
    return `Hi! I'm ${s.contact}, partnerships at ${s.brand}, ${s.what.replace(/ \(.*\)$/, '')}. We love your work. We'd like ${s.ask}. ${fee}. Our standard terms: ${t}. Does that work for you?`;
  }

  function say(st, text) {
    st.log.push({ from: 'brand', text });
    return text;
  }

  function userTurn(st, raw) {
    const text = String(raw || '').trim().slice(0, 600);
    if (!text || st.status !== 'open') return null;
    st.log.push({ from: 'you', text });
    st.round++;
    const s = st.scen, parts = [];
    let price = priceIn(text);
    // "Deal, €900 works for me" at their own number is a yes, not a counter-offer
    if (price !== null && price === st.offer && ACCEPT_RE.test(text) && !NOT_RE.test(text)) price = null;
    const trading = TRADE_RE.test(text);

    // walking away: a good brand makes one last offer first
    if (WALK_RE.test(text) && price === null) {
      if (!st.lastChance && st.offer < st.max * 0.9) {
        st.lastChance = true;
        st.offer = nice(Math.max(st.offer, st.max * 0.9));
        return say(st, `Wait, before you go. I talked to my manager: we can do ${money(st.offer)}. Can we make this work?`);
      }
      st.status = 'walk';
      return say(st, "Understood. Thanks for your time, and let's keep in touch for the next campaign.");
    }

    // terms the creator raised
    const half = [], full = [];
    for (const k of Object.keys(st.terms)) {
      const T = TERMS[k];
      if (!T.re.test(text) || st.terms[k] === 2) continue;
      const before = st.terms[k];
      st.terms[k] = trading || before === 1 ? 2 : 1;
      if (k === 'feeOnly') { if (st.offer < st.fair.low * 0.4) st.offer = nice(st.fair.low * (st.terms[k] === 2 ? 0.7 : 0.4)); }
      (st.terms[k] === 2 ? full : half).push(T.levels[st.terms[k]].toLowerCase());
    }
    if (half.length) parts.push(`Legal won't love it, but we can meet you halfway: ${half.join('; ')}.`);
    if (full.length) parts.push(`Fine on that: ${full.join('; ')}.`);

    // extras
    if (PERK_RE.test(text) && s.perk) {
      if (!st.perkGiven) { st.perkAsked = true; st.perkGiven = true; parts.push(`And yes, we can add ${s.perk}.`); }
      else if (price === null && !parts.length) parts.push(`${s.perk[0].toUpperCase() + s.perk.slice(1)} is already included.`);
    }

    // the money
    if (price !== null) {
      st.counters++;
      if (st.firstCounter === null) st.firstCounter = price;
      st.lastAsk = price;
      if (price <= st.offer) {
        st.offer = price;
        parts.push(`${money(price)}? Even better for us. Done.`);
      } else if (price <= st.max) {
        const pull = [0.45, 0.6, 0.75, 0.9][Math.min(st.counters - 1, 3)];
        const next = nice(st.offer + (price - st.offer) * pull);
        if (price - next <= Math.max(25, price * 0.06) || st.counters >= 4) {
          st.offer = price;
          parts.push(`OK. We can do ${money(price)}. Shall we lock it in?`);
        } else {
          st.offer = Math.max(st.offer, next);
          parts.push(`${money(price)} is above what we planned. I can go to ${money(st.offer)}.`);
        }
      } else if (price > st.max * 1.8) {
        st.strikes++;
        if (st.strikes >= 2) { st.status = 'brand-walked'; return say(st, `${money(price)} is far outside our budget for this. I don't think we're a fit this time. Thanks anyway.`); }
        st.offer = nice(Math.max(st.offer, st.offer + (st.max - st.offer) * 0.2));
        parts.push(`Wow, ${money(price)} is many times our budget. The most I can do right now is ${money(st.offer)}.`);
      } else {
        st.offer = nice(Math.max(st.offer, st.offer + (st.max - st.offer) * 0.55));
        if (st.counters >= 3 && !st.ceilingTold) { st.ceilingTold = true; st.offer = st.max; parts.push(`I'll be honest: ${money(st.max)} is the very top of my budget. I can't go higher.`); }
        else parts.push(`We can't reach ${money(price)}. I can stretch to ${money(st.offer)}.`);
      }
    }

    // saying yes
    if (ACCEPT_RE.test(text) && !NOT_RE.test(text) && (price === null || price <= st.offer) && !WALK_RE.test(text)) {
      if (st.offer <= 0) { parts.push('Great! So commission only, starting with your next video.'); }
      st.status = 'deal';
      parts.push(`Perfect, we have a deal: ${money(st.offer)}${st.perkGiven ? ' plus ' + s.perk : ''}. I'll send the contract today.`);
      return say(st, parts.join(' '));
    }

    if (!parts.length) {
      if (/\?/.test(text)) parts.push(`Our budget comes from your average views and what similar creators charge. ${st.offer > 0 ? money(st.offer) + ' is where we are today.' : 'For now we only do commission.'} What number did you have in mind?`);
      else parts.push(st.counters ? `So where does that leave us? We're at ${money(st.offer)}.` : 'Thanks! So, what would your price be for this?');
    }
    if (st.round >= 8 && st.status === 'open' && !parts.some(p => /final/i.test(p))) parts.push(`I need an answer today: ${money(st.offer)} is my final offer.`);
    return say(st, parts.join(' '));
  }

  function accept(st) { return st.status === 'open' ? userTurn(st, `Deal, ${money(st.offer)} works for me.`) : null; }
  function walkAway(st) { return st.status === 'open' ? userTurn(st, 'Thanks, but this doesn’t work for me. I’ll pass.') : null; }

  // ---------- what to try next ----------
  function suggestions(st) {
    if (st.status !== 'open') return [];
    const out = [], s = st.scen;
    let feeSaid = false;
    if (st.offer < st.fair.high && (st.counters === 0 || st.offer < st.fair.low)) {
      feeSaid = s.traps.includes('feeOnly') && st.terms.feeOnly < 2;
      out.push(feeSaid
        ? `${TERMS.feeOnly.say} My fee is ${money(st.fair.high)} for all of it.`
        : `Thanks! For what you're asking, my rate is ${money(st.fair.high)}.`);
    } else if (st.offer < st.max && st.counters < 4) {
      // meet in the middle, but never above the number you already asked for (holding firm beats going back up)
      const ask = Math.min(nice((st.offer + st.fair.high) / 2 + 25), st.lastAsk || Infinity);
      if (ask > st.offer) out.push(`Meet me at ${money(ask)} and we have a deal.`);
    }
    for (const k of Object.keys(st.terms)) if (st.terms[k] < 2 && !(k === 'feeOnly' && feeSaid)) out.push(TERMS[k].say);
    if (!st.perkGiven && s.perk) out.push(`Could you add ${s.perk} on top?`);
    if (st.offer >= st.fair.low) out.push(`That works. Deal at ${money(st.offer)}.`);
    out.push("Thanks, but this doesn't work for me. I'll pass.");
    return out.slice(0, 5);
  }

  // ---------- the scorecard ----------
  function score(st) {
    const done = st.status === 'deal';
    const final = done ? st.offer : 0;
    const keys = Object.keys(st.terms);
    const termPts = keys.length ? keys.reduce((a, k) => a + st.terms[k] / 2, 0) / keys.length : 1;
    const span = st.max - st.opening;
    const captured = done ? (span > 0 ? clamp((final - st.opening) / span, 0, 1) : 1) : 0;
    let points = Math.round(65 * captured + 30 * termPts + (st.perkGiven ? 5 : 0));
    if (done && st.counters === 0) points = Math.min(points, 45);
    const grade = !done ? (st.status === 'walk' ? 'Walked' : 'No deal') : points >= 90 ? 'A' : points >= 75 ? 'B' : points >= 60 ? 'C' : points >= 45 ? 'D' : 'F';
    const good = [], tips = [];
    if (st.counters > 0) good.push('You named your own price instead of taking the first offer.');
    for (const k of keys) if (st.terms[k] === 2) good.push(`Fixed: ${TERMS[k].levels[2].toLowerCase()}.`);
    if (st.perkGiven) good.push(`Got an extra: ${st.scen.perk}.`);
    if (done && st.counters === 0) tips.push(`Never take the first offer. They had ${money(st.max - st.opening)} more to give.`);
    if (st.firstCounter !== null && st.firstCounter < st.fair.low) tips.push(`Your first number (${money(st.firstCounter)}) was under your fair price. Open at the top: ${money(st.fair.high)}.`);
    if (done && st.max - final > Math.max(50, st.max * 0.1)) tips.push(`You left ${money(st.max - final)} on the table. Their ceiling was ${money(st.max)}.`);
    for (const k of keys) {
      if (st.terms[k] === 0) tips.push(TERMS[k].tip);
      else if (st.terms[k] === 1) tips.push(`Half fixed: "${TERMS[k].levels[1]}". One more push gets "${TERMS[k].levels[2]}".`);
    }
    if (!st.perkAsked && st.scen.perk) tips.push(`Ask for extras that cost them little: ${st.scen.perk}.`);
    if (st.status === 'brand-walked') tips.push('Your number was so far above their budget that they left. Aim high, but inside your fair range.');
    if (st.status === 'walk' && st.max >= st.fair.low) tips.push(`Walking away was an option, but they could pay up to ${money(st.max)}, inside your fair range.`);
    if (st.lastChance) good.push('Saying no made them come back with a better offer.');
    return { done, final, grade, points: done ? points : 0, max: st.max, opening: st.opening, fair: st.fair, good, tips: tips.slice(0, 5) };
  }

  function recapEmail(st, you) {
    const s = st.scen, sc = score(st);
    if (!sc.done) return '';
    const lines = [
      `Hi ${s.contact},`, '',
      `Thanks for the call. To confirm what we agreed for ${s.brand}:`, '',
      `- The work: ${s.ask}`,
      `- Fee: ${money(sc.final)}${st.perkGiven ? ` plus ${s.perk}` : ''}`,
      ...termsNow(st).map(t => `- ${t}`),
      '', 'Send the contract over and I’ll get started.', '', `Best,`, you || 'Pony',
    ];
    return lines.join('\n');
  }

  function custom(o) {
    const deliver = [];
    for (const k of Object.keys(DELIVERABLES)) { const n = Math.max(0, Math.min(20, parseInt(o[k], 10) || 0)); if (n) deliver.push({ what: k, count: n }); }
    if (!deliver.length) deliver.push({ what: 'short', count: 1 });
    return {
      id: 'custom', channel: 'Your deal', title: 'Your own deal',
      brand: String(o.brand || 'The brand').slice(0, 40), what: String(o.what || 'a brand').slice(0, 80), contact: 'Alex',
      ask: deliverText(deliver), deliver, open: 0.5, max: 1.1, traps: ['usage', 'exclusivity', 'payment'],
      perk: String(o.perk || 'a discount code for your audience').slice(0, 80), hint: 'Your numbers, their brand.',
    };
  }

  return { WALK_RE, PERK_RE, DELIVERABLES, TERMS, SCENARIOS, fairRange, deliverText, priceIn, start, userTurn, accept, walkAway, suggestions, score, recapEmail, termsNow, custom, money, nice };
});
