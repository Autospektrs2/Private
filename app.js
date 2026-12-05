/* Daybook — daily tasks and personal money tracking.
   All data lives in this browser's localStorage. No server, no account. */
(() => {
  'use strict';

  const KEY = 'daybook.v1';
  const PREVIEW = !!window.DAYBOOK_PREVIEW; // set by the hosted preview page
  const SYNC = window.DaybookSync; // sync.js, left out of the preview
  const SCANNER = window.DaybookReceipt; // receipt.js, left out of the preview
  const DEFAULT_CATS = {
    expense: ['Groceries', 'Housing', 'Transport', 'Eating out', 'Bills', 'Health', 'Shopping', 'Fun', 'Other'],
    income: ['Salary', 'Freelance', 'Gift', 'Other'],
  };
  const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'CAD', 'AUD', 'JPY'];
  const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday first, values are Date#getDay()
  const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  /* ---------- dates ---------- */
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const addMonths = (m, n) => { const d = parse(m + '-01'); d.setMonth(d.getMonth() + n); return iso(d).slice(0, 7); };
  const daysIn = m => { const d = parse(m + '-01'); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); };
  const dfmt = (s, o) => new Intl.DateTimeFormat('en-GB', o).format(parse(s));
  const monthName = (m, o = { month: 'long', year: 'numeric' }) => dfmt(m + '-01', o);
  let TODAY = iso(new Date());

  /* ---------- small helpers ---------- */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const $ = s => document.querySelector(s);

  function money(cents, opts = {}) {
    const v = cents / 100;
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency', currency: S.currency,
        ...(opts.compact ? { notation: 'compact', maximumFractionDigits: 2 } : {}),
        ...(opts.signed ? { signDisplay: 'exceptZero' } : {}),
      }).format(v);
    } catch (e) {
      return (opts.signed && v > 0 ? '+' : '') + v.toFixed(2) + ' ' + S.currency;
    }
  }
  function parseAmount(str) {
    const n = parseFloat(String(str).replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
  }

  /* ---------- state ---------- */
  function blank() {
    return {
      v: 1, currency: 'EUR', sample: false,
      tasks: [], done: {}, tx: [], debts: [], itemCats: {},
      me: '', sync: null, gone: {}, markTs: {}, setU: 0, // sharing: who I am, connection, deletions, tick times, settings time
      cats: { expense: [...DEFAULT_CATS.expense], income: [...DEFAULT_CATS.income] },
    };
  }
  function normalise(o) {
    const b = blank();
    if (!o || typeof o !== 'object' || !Array.isArray(o.tasks) || !Array.isArray(o.tx)) throw new Error('Not a Daybook backup');
    return {
      ...b, ...o,
      done: o.done && typeof o.done === 'object' ? o.done : {},
      itemCats: o.itemCats && typeof o.itemCats === 'object' ? o.itemCats : {},
      debts: Array.isArray(o.debts) ? o.debts : [],
      gone: o.gone && typeof o.gone === 'object' ? o.gone : {},
      markTs: o.markTs && typeof o.markTs === 'object' ? o.markTs : {},
      cats: {
        expense: Array.isArray(o.cats?.expense) ? o.cats.expense : b.cats.expense,
        income: Array.isArray(o.cats?.income) ? o.cats.income : b.cats.income,
      },
    };
  }
  function sampleState() {
    const s = blank();
    s.sample = true;
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const between = (a, b) => Math.round((a + rnd() * (b - a)) * 100);
    const start = addDays(TODAY, -21);
    const mk = (title, repeat, extra = {}) => ({ id: uid(), title, repeat, days: [], start, date: TODAY, doneOn: null, ...extra });
    s.tasks = [
      mk('Plan the day', 'weekdays'),
      mk('30 minute walk', 'daily'),
      mk('Log today’s spending', 'daily'),
      mk('Water the plants', 'custom', { days: [1, 4] }),
      mk('Pay the phone bill', 'once'),
    ];
    for (let i = 1; i <= 6; i++) {
      const d = addDays(TODAY, -i);
      s.done[d] = s.tasks.filter(t => t.repeat !== 'once' && rnd() > 0.25).map(t => t.id);
    }
    s.done[TODAY] = [s.tasks[0].id];
    const thisMonth = TODAY.slice(0, 7);
    const add = (m, day, type, cat, amount, note = '', receipt) => {
      const date = `${m}-${pad(Math.min(day, daysIn(m)))}`;
      if (date <= TODAY) s.tx.push({ id: uid(), type, cat, amount, note, date, ...(receipt ? { receipt } : {}) });
    };
    for (let back = 5; back >= 0; back--) {
      const m = addMonths(thisMonth, -back);
      add(m, 1, 'income', 'Salary', 215000, 'Monthly pay');
      if (rnd() > 0.6) add(m, 18, 'income', 'Freelance', between(120, 380), 'Side project');
      add(m, 2, 'expense', 'Housing', 72000, 'Rent');
      add(m, 3, 'expense', 'Transport', 4500, 'Monthly pass');
      add(m, 6, 'expense', 'Bills', between(58, 112), 'Electricity and internet');
      const age = 5 - back;
      for (let d = 1, k = 0; d <= 28; d += 3, k++) {
        const item = (name, amount, extra = {}) => ({ name, qty: null, unit: '', unitPrice: null, amount, cat: '', ...extra });
        const kg = Math.round((0.8 + rnd() * 0.8) * 1000) / 1000, perKg = 129 + age * 6 + Math.round(rnd() * 8);
        const items = [item('Milk 1 l', 109 + age * 4 + Math.round(rnd() * 3)), item('Rye bread', 165 + age * 3)];
        if (k % 2 === 0) items.push(item('Bananas', Math.round(kg * perKg), { qty: kg, unit: 'kg', unitPrice: perKg }));
        if (k % 3 === 0) items.push(item('Coffee 250 g', 549 + age * 22 - (k === 6 ? 80 : 0)));
        add(m, d + Math.floor(rnd() * 2), 'expense', 'Groceries', between(16, 62), '',
          { time: '', address: '', pay: 'Card', discount: 0, tax: 0, shop: 'Corner market', items });
      }
      for (let d = 4; d <= 28; d += 6) add(m, d, 'expense', 'Eating out', between(9, 38), rnd() > 0.5 ? 'Lunch' : 'Dinner');
      add(m, 12, 'expense', 'Fun', between(12, 45), 'Cinema');
      add(m, 22, 'expense', 'Fun', between(15, 60), 'Concert');
      add(m, 15, 'expense', 'Shopping', between(25, 140), 'Clothes');
      if (rnd() > 0.5) add(m, 20, 'expense', 'Health', between(12, 55), 'Pharmacy');
    }
    const owed = (kind, who, amount, extra) => s.debts.push({
      id: uid(), kind, dir: 'owe', who, party: 'company', amount, paid: [], due: '', day: 0, urgency: 'soon', repeat: 'none', instal: 0, cat: 'Bills', note: '', settled: '', ...extra,
    });
    owed('bill', 'Electricity', 6400, { due: addDays(TODAY, 4), repeat: 'monthly' });
    owed('bill', 'Phone plan', 1900, { due: addDays(TODAY, 12), repeat: 'monthly' });
    owed('bill', 'Home insurance', 14500, { due: addDays(TODAY, 40), repeat: 'yearly' });
    owed('debt', 'Marta', 8000, { party: 'person', urgency: 'now', due: addDays(TODAY, 2), note: 'Concert tickets' });
    owed('debt', 'Car repair garage', 45000, { urgency: 'soon', repeat: 'monthly', instal: 15000, due: addDays(TODAY, 9), paid: [{ id: uid(), amount: 15000, date: addDays(TODAY, -21) }] });
    owed('debt', 'Tom', 5000, { dir: 'owed', party: 'person', urgency: 'later' });
    s.debts.forEach(d => { if (d.due) d.day = parse(d.due).getDate(); });
    return s;
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return normalise(JSON.parse(raw));
    } catch (e) { /* fall through to a fresh start */ }
    return sampleState();
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Could not save. Storage is full or blocked.'); }
    queueSync();
  }
  /* Marks a record as just edited, and as mine if nobody owns it yet. Sharing merges on these. */
  const stamp = r => { r.u = Date.now(); if (!r.by && S.me) r.by = S.me; return r; };
  const forget = id => { if (S.sync) S.gone[id] = Date.now(); };

  let S = load();
  const ui = { tab: 'today', day: TODAY, month: TODAY.slice(0, 7), sheet: null, armed: false };

  /* ---------- tasks ---------- */
  function tasksFor(d) {
    return S.tasks.filter(t => {
      if (t.repeat === 'once') {
        if (t.doneOn) return t.doneOn === d;
        return t.date === d || (d === TODAY && t.date < d);
      }
      if (d < t.start) return false;
      const wd = parse(d).getDay();
      return t.repeat === 'daily'
        || (t.repeat === 'weekdays' && wd >= 1 && wd <= 5)
        || (t.repeat === 'custom' && t.days.includes(wd));
    });
  }
  const isDone = (t, d) => t.repeat === 'once' ? !!t.doneOn : (S.done[d] || []).includes(t.id);
  function toggleTask(id, d) {
    const t = S.tasks.find(x => x.id === id);
    if (!t) return;
    if (t.repeat === 'once') { t.doneOn = t.doneOn ? null : d; stamp(t); }
    else {
      S.markTs[id + '|' + d] = Date.now();
      const list = S.done[d] || (S.done[d] = []);
      const i = list.indexOf(id);
      if (i >= 0) list.splice(i, 1); else list.push(id);
      if (!list.length) delete S.done[d];
    }
    save();
  }
  function repeatLabel(t) {
    if (t.repeat === 'daily') return 'Every day';
    if (t.repeat === 'weekdays') return 'Weekdays';
    if (t.repeat === 'custom') return WEEK.filter(d => t.days.includes(d)).map(d => DAY_SHORT[d]).join(', ') || 'No days picked';
    return '';
  }
  function dayStatus(d) {
    const list = tasksFor(d);
    if (!list.length) return 'none';
    const n = list.filter(t => isDone(t, d)).length;
    return n === list.length ? 'all' : n ? 'some' : 'zero';
  }

  /* ---------- money ---------- */
  const txIn = m => S.tx.filter(t => t.date.startsWith(m));
  const sum = (list, type) => list.filter(t => t.type === type).reduce((a, t) => a + t.amount, 0);
  /* An expense with receipt items counts towards each item's category; anything left over goes to its own. */
  function parts(t) {
    const items = t.receipt?.items || [];
    if (t.type !== 'expense' || !items.length) return [{ cat: t.cat, amount: t.amount }];
    const total = items.reduce((a, i) => a + i.amount, 0);
    const scale = total > t.amount ? t.amount / total : 1; // discounts: shrink items to fit the amount paid
    const out = items.map(i => ({ cat: i.cat || t.cat, amount: Math.round(i.amount * scale) }));
    const rest = t.amount - out.reduce((a, p) => a + p.amount, 0);
    if (rest) out.push({ cat: t.cat, amount: rest });
    return out;
  }
  const CAT_WORDS = {
    Health: 'SAMPUN ZOBU ZIEPES VITAMIN TABLET IBUPROF PARACET PLAKST SHAMPOO TOOTH SOAP DEODOR KREMS CREAM',
    Groceries: 'PIEN MAIZ SIER BANAN KAFIJ TEJA GALA DESA OLAS SVIEST JOGURT ABOL TOMAT GURK KARTUP CUKUR MILTI RISI MAKARON UDENS SULA VISTA ZIVS ZIVIS SALAT BIEZPIEN KEFIR KREJUM MILK BREAD CHEESE COFFEE TEA EGG BUTTER APPLE TOMATO POTATO SUGAR FLOUR RICE PASTA WATER JUICE CHICKEN FISH MEAT YOGHURT YOGURT FRUIT VEG',
    Transport: 'BENZIN DIZEL DEGVIEL FUEL PETROL DIESEL BILETE TICKET PARKING STAVVIET',
    'Eating out': 'PICA PIZZA BURGER KEBAB LATTE CAPPUC ESPRESSO PUSDIEN LUNCH MENU',
    Shopping: 'KREKLS BIKSES KURPES ZEKES SHIRT SHOES SOCKS JEANS JACKET NOTEBOOK BOOK PAPERBACK GRAMAT',
    Fun: 'ALUS VINS BEER WINE KINO CINEMA GAME SPELE',
  };
  const CAT_RE = Object.entries(CAT_WORDS).map(([cat, w]) => [cat, new RegExp('\\b(?:' + w.split(' ').join('|') + ')')]);
  /* Category for a receipt item: what the user chose for it before, else a keyword guess, else '' (same as the entry). */
  function guessCat(name) {
    const known = S.itemCats[name.toLowerCase()];
    if (known && S.cats.expense.includes(known)) return known;
    const n = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    const hit = CAT_RE.find(([cat, re]) => S.cats.expense.includes(cat) && re.test(n));
    return hit ? hit[0] : '';
  }
  function byCategory(list) {
    const map = new Map();
    list.filter(t => t.type === 'expense').forEach(t => parts(t).forEach(p => map.set(p.cat, (map.get(p.cat) || 0) + p.amount)));
    return [...map].map(([cat, amount]) => ({ cat, amount })).sort((a, b) => b.amount - a.amount);
  }

  /* ---------- icons ---------- */
  const svg = (d, extra = '') => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
  const ICON = {
    today: svg('<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M8.5 13l2.5 2.5 4.5-5"/>'),
    money: svg('<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18M15.5 14.5h2"/>'),
    insights: svg('<path d="M5 20V11M12 20V4M19 20v-6"/>'),
    debts: svg('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'),
    settings: svg('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>'),
    prev: svg('<path d="M14.5 6l-6 6 6 6"/>'),
    next: svg('<path d="M9.5 6l6 6-6 6"/>'),
    more: svg('<circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  };

  /* ---------- views ---------- */
  function sampleBanner() {
    if (!S.sample) return '';
    return `<aside class="banner">
      <p><strong>Example data.</strong> These tasks and amounts are made up so you can see how things look.${PREVIEW ? ' This preview may not keep what you enter.' : ''}</p>
      <button class="btn small" data-act="startFresh">Start fresh</button>
    </aside>`;
  }

  function viewToday() {
    const d = ui.day;
    const date = parse(d);
    const monday = addDays(d, -((date.getDay() + 6) % 7));
    const list = tasksFor(d);
    const done = list.filter(t => isDone(t, d));
    const sorted = [...list.filter(t => !isDone(t, d)), ...done];
    const pct = list.length ? Math.round(done.length / list.length * 100) : 0;
    const rel = d === TODAY ? 'Today' : d === addDays(TODAY, 1) ? 'Tomorrow' : d === addDays(TODAY, -1) ? 'Yesterday' : dfmt(d, { weekday: 'long' });

    const week = WEEK.map((_, i) => {
      const x = addDays(monday, i);
      const st = dayStatus(x);
      const stText = { all: 'all done', some: 'partly done', zero: 'nothing done yet', none: 'no tasks' }[st];
      return `<button class="day ${x === d ? 'is-sel' : ''} ${x === TODAY ? 'is-today' : ''}" data-act="setDay" data-day="${x}"
        aria-label="${esc(dfmt(x, { weekday: 'long', day: 'numeric', month: 'long' }))}, ${stText}" ${x === d ? 'aria-current="date"' : ''}>
        <span class="day-name">${DAY_SHORT[parse(x).getDay()][0]}</span>
        <span class="day-num">${parse(x).getDate()}</span>
        <span class="mark mark-${st}"></span>
      </button>`;
    }).join('');

    const items = sorted.map(t => {
      const dn = isDone(t, d);
      const carried = t.repeat === 'once' && !t.doneOn && t.date < d;
      const meta = [carried ? `Left over from ${dfmt(t.date, { weekday: 'short', day: 'numeric', month: 'short' })}` : repeatLabel(t),
        t.shared ? (t.by && t.by !== S.me ? `Shared by ${t.by}` : 'Shared') : ''].filter(Boolean).join(' · ');
      return `<li class="task ${dn ? 'is-done' : ''}">
        <label class="task-main">
          <input type="checkbox" data-change="toggleTask" data-id="${t.id}" ${dn ? 'checked' : ''}>
          <span class="box" aria-hidden="true"></span>
          <span class="task-text"><span class="task-title">${esc(t.title)}</span>${meta ? `<span class="meta">${esc(meta)}</span>` : ''}</span>
        </label>
        <button class="icon-btn" data-act="editTask" data-id="${t.id}" aria-label="Edit ${esc(t.title)}">${ICON.more}</button>
      </li>`;
    }).join('');

    return `
    <header class="top">
      <div><p class="eyebrow">${esc(rel)}</p><h1>${esc(dfmt(d, { day: 'numeric', month: 'long' }))}</h1></div>
      ${d !== TODAY ? '<button class="btn small" data-act="goToday">Back to today</button>' : ''}
    </header>
    ${sampleBanner()}
    ${dueSoonCard()}
    <nav class="weekbar" aria-label="Pick a day">
      <button class="icon-btn" data-act="shiftDay" data-n="-7" aria-label="Previous week">${ICON.prev}</button>
      <div class="week">${week}</div>
      <button class="icon-btn" data-act="shiftDay" data-n="7" aria-label="Next week">${ICON.next}</button>
    </nav>
    <section class="card">
      ${list.length ? `<div class="progress">
        <p><strong>${done.length} of ${list.length}</strong> done</p>
        <div class="bar" role="img" aria-label="${pct}% done"><span style="width:${pct}%"></span></div>
      </div>
      <ul class="tasks">${items}</ul>` : `<p class="empty">Nothing planned for this day. Add the first task below.</p>`}
      <form class="quick" data-form="quickAdd" autocomplete="off">
        <input id="quickTitle" name="title" type="text" placeholder="Add a task" aria-label="New task" maxlength="120" enterkeyhint="done">
        <select id="quickRepeat" name="repeat" aria-label="How often">
          <option value="once">This day only</option>
          <option value="daily">Every day</option>
          <option value="weekdays">Weekdays</option>
          <option value="custom">Pick days…</option>
        </select>
        <button class="btn primary" type="submit">Add</button>
      </form>
    </section>`;
  }

  function monthNav(title) {
    return `<header class="top">
      <div><p class="eyebrow">${title}</p><h1>${esc(monthName(ui.month))}</h1></div>
      <div class="pager">
        <button class="icon-btn" data-act="shiftMonth" data-n="-1" aria-label="Previous month">${ICON.prev}</button>
        <button class="icon-btn" data-act="shiftMonth" data-n="1" aria-label="Next month">${ICON.next}</button>
      </div>
    </header>`;
  }

  const rowMeta = t => [t.note, t.receipt?.time, S.sync && t.by && t.by !== S.me ? t.by : ''].filter(Boolean).join(' · ');

  function viewMoney() {
    const list = txIn(ui.month);
    const inc = sum(list, 'income'), exp = sum(list, 'expense');
    const days = [...new Set(list.map(t => t.date))].sort().reverse();
    const groups = days.map(day => {
      const rows = list.filter(t => t.date === day);
      const net = sum(rows, 'income') - sum(rows, 'expense');
      return `<section class="daygroup">
        <h3><span>${esc(dfmt(day, { weekday: 'short', day: 'numeric', month: 'short' }))}</span><span class="num">${money(net, { signed: true })}</span></h3>
        <ul class="rows">${rows.map(t => `<li><button class="row" data-act="editTx" data-id="${t.id}">
          <span class="row-text"><span>${esc(t.cat)}</span>${rowMeta(t) ? `<span class="meta">${esc(rowMeta(t))}</span>` : ''}</span>
          <span class="num ${t.type === 'income' ? 'is-income' : ''}">${money(t.type === 'income' ? t.amount : -t.amount, { signed: true })}</span>
        </button></li>`).join('')}</ul>
      </section>`;
    }).join('');

    return `${monthNav('Money')}
    ${sampleBanner()}
    <section class="card balance">
      <p class="label">Left this month</p>
      <p class="figure num">${money(inc - exp)}</p>
      <dl class="pair">
        <div><dt>Income</dt><dd class="num">${money(inc)}</dd></div>
        <div><dt>Spent</dt><dd class="num">${money(exp)}</dd></div>
      </dl>
    </section>
    <div class="actions">
      <button class="btn primary" data-act="newTx" data-type="expense">Add expense</button>
      <button class="btn" data-act="newTx" data-type="income">Add income</button>
    </div>
    ${SCANNER ? `<label class="btn scan">Scan a receipt<input id="receiptPhoto" type="file" accept="image/*" data-change="scanReceipt" hidden></label>` : ''}
    ${groups || `<p class="empty">No entries in ${esc(monthName(ui.month, { month: 'long' }))} yet.</p>`}`;
  }

  /* --- charts --- */
  function niceMax(v) {
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }
  function topRounded(x, y, w, h) {
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h}V${y + r}a${r},${r} 0 0 1 ${r},${-r}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}V${y + h}Z`;
  }
  function trendChart(months) {
    const W = 340, H = 176, L = 44, R = 4, T = 10, B = 26;
    const pw = W - L - R, ph = H - T - B;
    const max = niceMax(Math.max(100, ...months.flatMap(m => [m.inc, m.exp])));
    const y = v => T + ph - (v / max) * ph;
    const band = pw / months.length, bw = 13;
    const grid = [0, max / 2, max].map(v => `
      <line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid ${v === 0 ? 'base' : ''}"/>
      <text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="tick">${esc(money(v, { compact: true }))}</text>`).join('');
    const cols = months.map((m, i) => {
      const cx = L + i * band + band / 2;
      const sel = m.key === ui.month;
      const tip = `${monthName(m.key)}: income ${money(m.inc)}, spent ${money(m.exp)}`;
      return `<g class="col ${sel ? 'is-sel' : ''}" data-act="setMonth" data-month="${m.key}" role="button" tabindex="0" aria-label="${esc(tip)}">
        <title>${esc(tip)}</title>
        <rect x="${cx - band / 2 + 1}" y="${T - 4}" width="${band - 2}" height="${ph + B + 2}" rx="6" class="hit"/>
        ${m.inc ? `<path d="${topRounded(cx - bw - 1, y(m.inc), bw, y(0) - y(m.inc))}" class="s-income"/>` : ''}
        ${m.exp ? `<path d="${topRounded(cx + 1, y(m.exp), bw, y(0) - y(m.exp))}" class="s-spend"/>` : ''}
        <text x="${cx}" y="${H - 8}" text-anchor="middle" class="tick xlab">${esc(monthName(m.key, { month: 'short' }))}</text>
      </g>`;
    }).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="group" aria-label="Income and spending for the last six months">${grid}${cols}</svg>`;
  }

  /* Price per unit of every receipt item over time, across all months. */
  function priceHistory() {
    const map = new Map();
    S.tx.forEach(t => {
      if (t.type !== 'expense' || !t.receipt) return;
      t.receipt.items.forEach(it => {
        const price = it.unitPrice || (it.qty ? Math.round(it.amount / it.qty) : it.amount);
        if (!price) return;
        const key = it.name.toLowerCase();
        const e = map.get(key) || { key, name: it.name, unit: '', pts: [] };
        if (['kg', 'g', 'l'].includes(it.unit)) e.unit = it.unit;
        e.pts.push({ date: t.date, price, shop: t.receipt.shop || '' });
        map.set(key, e);
      });
    });
    const list = [...map.values()];
    list.forEach(e => e.pts.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)));
    return list.sort((a, b) => b.pts.length - a.pts.length || a.name.localeCompare(b.name));
  }
  function priceChart(pts, sel, monthly) {
    const W = 340, H = 170, L = 48, R = 12, T = 14, B = 24;
    const pw = W - L - R, ph = H - T - B;
    const min = Math.min(...pts.map(p => p.price)), max = Math.max(...pts.map(p => p.price));
    const step = niceMax(Math.max((max - min) / 2, max * 0.05, 1));
    const lo = Math.floor(min / step) * step, hi = Math.max(Math.ceil(max / step) * step, lo + step);
    const t0 = +parse(pts[0].date), t1 = +parse(pts[pts.length - 1].date);
    const x = p => (t1 === t0 ? L + pw / 2 : L + (+parse(p.date) - t0) / (t1 - t0) * pw);
    const y = v => T + ph - (v - lo) / (hi - lo) * ph;
    const grid = [lo, (lo + hi) / 2, hi].map(v => `
      <line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/>
      <text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" class="tick">${esc(money(Math.round(v)))}</text>`).join('');
    const gap = pts.length > 1 ? pw / (pts.length - 1) : 28;
    const dots = pts.map((p, i) => {
      const tip = `${monthly ? monthName(p.date.slice(0, 7)) : dfmt(p.date, { day: 'numeric', month: 'short', year: 'numeric' })}: ${money(p.price)}`;
      return `<g class="pt ${i === sel ? 'is-sel' : ''}" data-act="pricePoint" data-i="${i}" role="button" tabindex="0" aria-label="${esc(tip)}">
        <title>${esc(tip)}</title>
        <circle cx="${x(p)}" cy="${y(p.price)}" r="${Math.max(5, Math.min(14, gap / 2)).toFixed(1)}" class="hit"/>
        <circle cx="${x(p)}" cy="${y(p.price)}" r="${i === sel ? 5.5 : 4}" class="p-dot"/>
      </g>`;
    }).join('');
    const lab = d => dfmt(d, monthly ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short', year: '2-digit' });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="group" aria-label="Price over time">${grid}
      <polyline class="p-line" points="${pts.map(p => `${x(p).toFixed(1)},${y(p.price).toFixed(1)}`).join(' ')}"/>${dots}
      <text x="${L}" y="${H - 6}" class="tick">${esc(lab(pts[0].date))}</text>
      ${t1 !== t0 ? `<text x="${W - R}" y="${H - 6}" text-anchor="end" class="tick">${esc(lab(pts[pts.length - 1].date))}</text>` : ''}
    </svg>`;
  }
  function priceCard() {
    const all = priceHistory();
    if (!all.length) return '';
    const item = all.find(e => e.key === ui.priceItem) || all[0];
    const raw = item.pts, last = raw[raw.length - 1], first = raw[0];
    // An item bought many times is charted as one average per month so the points stay readable.
    const monthly = raw.length > 14;
    let pts = raw;
    if (monthly) {
      const by = new Map();
      raw.forEach(q => { const m = q.date.slice(0, 7); by.set(m, [...(by.get(m) || []), q.price]); });
      pts = [...by].slice(-14).map(([m, v]) => ({ date: m + '-01', price: Math.round(v.reduce((a, c) => a + c, 0) / v.length), n: v.length, shop: '' }));
    }
    const sel = ui.pricePoint != null && pts[ui.pricePoint] ? ui.pricePoint : pts.length - 1;
    const p = pts[sel];
    const per = item.unit ? ` per ${item.unit}` : '';
    const lows = raw.map(q => q.price);
    const diff = Math.round((last.price - first.price) / first.price * 100);
    const change = raw.length < 2 ? 'Bought once so far' : diff === 0 ? `Same as ${monthName(first.date.slice(0, 7), { month: 'short', year: 'numeric' })}`
      : `${diff > 0 ? '▲' : '▼'} ${Math.abs(diff)}% since ${monthName(first.date.slice(0, 7), { month: 'short', year: 'numeric' })}`;
    return `<section class="card">
      <h2>Price history</h2>
      <select id="priceItem" data-change="priceItem" aria-label="Item">${all.map(e => `<option value="${esc(e.key)}" ${e === item ? 'selected' : ''}>${esc(e.name)} (${e.pts.length})</option>`).join('')}</select>
      <dl class="stats">
        <div><dt>Latest${esc(per)}</dt><dd class="num">${money(last.price)}</dd><dd class="meta">${esc(change)}</dd></div>
        <div><dt>Lowest</dt><dd class="num">${money(Math.min(...lows))}</dd></div>
        <div><dt>Highest</dt><dd class="num">${money(Math.max(...lows))}</dd></div>
      </dl>
      ${priceChart(pts, sel, monthly)}
      <p class="readout">${monthly
        ? `<strong>${esc(monthName(p.date.slice(0, 7)))}</strong> Average ${money(p.price)}${esc(per)} over ${p.n} purchase${p.n > 1 ? 's' : ''}.`
        : `<strong>${esc(dfmt(p.date, { day: 'numeric', month: 'long', year: 'numeric' }))}</strong> ${money(p.price)}${esc(per)}${p.shop ? ` at ${esc(p.shop)}` : ''}.`}</p>
      <p class="meta">From every scanned receipt, in all months. ${monthly ? 'Each point is a monthly average. Tap one for details.' : 'Tap a point to see that purchase.'}</p>
      <details><summary>Show as a table</summary>
        <div class="tablewrap"><table><thead><tr><th>Date</th><th>Shop</th><th>Price${esc(per)}</th></tr></thead>
        <tbody>${[...raw].reverse().map(q => `<tr><td>${esc(dfmt(q.date, { day: 'numeric', month: 'short', year: '2-digit' }))}</td><td>${esc(q.shop || '–')}</td><td class="num">${money(q.price)}</td></tr>`).join('')}</tbody></table></div>
      </details>
    </section>`;
  }

  function viewInsights() {
    const m = ui.month;
    const list = txIn(m);
    const inc = sum(list, 'income'), exp = sum(list, 'expense');
    const prev = addMonths(m, -1), prevExp = sum(txIn(prev), 'expense');
    const nowM = TODAY.slice(0, 7);
    const elapsed = m === nowM ? parse(TODAY).getDate() : m < nowM ? daysIn(m) : 0;
    const cats = byCategory(list);
    const top = list.filter(t => t.type === 'expense').sort((a, b) => b.amount - a.amount).slice(0, 5);

    let compare = 'No spending last month to compare with';
    if (prevExp > 0 && exp > 0) {
      const diff = Math.round((exp - prevExp) / prevExp * 100);
      const pm = monthName(prev, { month: 'long' });
      compare = diff === 0 ? `Same as ${pm}` : `${diff > 0 ? '▲' : '▼'} ${Math.abs(diff)}% ${diff > 0 ? 'more' : 'less'} than ${pm}`;
    }
    const kept = inc > 0 ? Math.round((inc - exp) / inc * 100) : null;

    const end = (m > nowM || m < addMonths(nowM, -5)) ? m : nowM;
    const months = [5, 4, 3, 2, 1, 0].map(b => {
      const key = addMonths(end, -b), l = txIn(key);
      return { key, inc: sum(l, 'income'), exp: sum(l, 'expense') };
    });
    const selM = months.find(x => x.key === m);
    const maxCat = cats.length ? cats[0].amount : 1;
    const bought = new Map();
    list.filter(t => t.type === 'expense' && t.receipt).forEach(t => t.receipt.items.forEach(it => {
      const k = it.name.toLowerCase();
      const b = bought.get(k) || { name: it.name, amount: 0, times: 0 };
      b.amount += it.amount; b.times++; bought.set(k, b);
    }));
    const topItems = [...bought.values()].sort((a, b) => b.amount - a.amount).slice(0, 8);

    return `${monthNav('Insights')}
    ${sampleBanner()}
    <section class="card">
      <dl class="stats">
        <div><dt>Spent</dt><dd class="num">${money(exp)}</dd><dd class="meta">${esc(compare)}</dd></div>
        <div><dt>Per day</dt><dd class="num">${elapsed ? money(Math.round(exp / elapsed)) : '–'}</dd><dd class="meta">${elapsed ? `over ${elapsed} day${elapsed > 1 ? 's' : ''}` : 'month has not started'}</dd></div>
        <div><dt>Kept</dt><dd class="num">${kept === null ? '–' : kept + '%'}</dd><dd class="meta">${kept === null ? 'no income logged' : 'of income'}</dd></div>
      </dl>
    </section>
    <section class="card">
      <h2>Where it went</h2>
      ${cats.length ? `<ul class="catbars">${cats.map(c => `<li>
        <div class="cat-head"><span>${esc(c.cat)}</span><span class="num">${money(c.amount)} <span class="meta">${Math.round(c.amount / exp * 100)}%</span></span></div>
        <div class="track"><span style="width:${Math.max(1.5, c.amount / maxCat * 100)}%"></span></div>
      </li>`).join('')}</ul>` : `<p class="empty">No expenses in ${esc(monthName(m, { month: 'long' }))}.</p>`}
    </section>
    <section class="card">
      <h2>Six months</h2>
      <p class="legend"><span><i class="sw s-income"></i>Income</span><span><i class="sw s-spend"></i>Spent</span></p>
      ${trendChart(months)}
      ${selM ? `<p class="readout"><strong>${esc(monthName(m, { month: 'long' }))}</strong> Income ${money(selM.inc)}, spent ${money(selM.exp)}, ${selM.inc - selM.exp >= 0 ? 'left' : 'short by'} ${money(Math.abs(selM.inc - selM.exp))}.</p>` : ''}
      <p class="meta">Tap a month to look at it.</p>
      <details><summary>Show as a table</summary>
        <div class="tablewrap"><table><thead><tr><th>Month</th><th>Income</th><th>Spent</th><th>Left</th></tr></thead>
        <tbody>${months.map(x => `<tr><td>${esc(monthName(x.key, { month: 'short', year: '2-digit' }))}</td><td class="num">${money(x.inc)}</td><td class="num">${money(x.exp)}</td><td class="num">${money(x.inc - x.exp)}</td></tr>`).join('')}</tbody></table></div>
      </details>
    </section>
    ${topItems.length ? `<section class="card">
      <h2>Items from receipts</h2>
      <ul class="rows">${topItems.map(it => `<li><div class="row">
        <span class="row-text"><span>${esc(it.name)}</span><span class="meta">bought ${it.times === 1 ? 'once' : it.times + ' times'}</span></span>
        <span class="num">${money(it.amount)}</span>
      </div></li>`).join('')}</ul>
    </section>` : ''}
    ${priceCard()}
    ${top.length ? `<section class="card">
      <h2>Biggest expenses</h2>
      <ul class="rows">${top.map(t => `<li><button class="row" data-act="editTx" data-id="${t.id}">
        <span class="row-text"><span>${esc(t.note || t.cat)}</span><span class="meta">${esc(t.cat)} · ${esc(dfmt(t.date, { day: 'numeric', month: 'short' }))}</span></span>
        <span class="num">${money(t.amount)}</span>
      </button></li>`).join('')}</ul>
    </section>` : ''}`;
  }

  /* ---------- debts and bills ---------- */
  const URGENCY = [['now', 'Right away'], ['soon', 'Soon'], ['later', 'Can wait']];
  const REPEATS = [['none', 'Once'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']];
  const label = (list, v) => (list.find(x => x[0] === v) || ['', ''])[1];
  const paidSum = d => d.paid.reduce((a, p) => a + p.amount, 0);
  const remaining = d => (d.kind === 'bill' ? d.amount : Math.max(0, d.amount - paidSum(d)));
  const daysTo = date => Math.round((parse(date) - parse(TODAY)) / 864e5);
  const overdue = d => !!d.due && d.due < TODAY;
  function dueText(d) {
    if (!d.due) return '';
    const n = daysTo(d.due);
    if (n < 0) return `Overdue by ${-n} day${n === -1 ? '' : 's'}`;
    if (n === 0) return 'Due today';
    if (n === 1) return 'Due tomorrow';
    return n <= 14 ? `Due in ${n} days` : `Due ${dfmt(d.due, { day: 'numeric', month: 'short', ...(n > 300 ? { year: 'numeric' } : {}) })}`;
  }
  /* The next date in a weekly, monthly or yearly series, keeping the original day of the month. */
  function nextDue(d) {
    if (d.repeat === 'weekly') return addDays(d.due, 7);
    const m = addMonths(d.due.slice(0, 7), d.repeat === 'yearly' ? 12 : 1);
    return `${m}-${pad(Math.min(d.day || parse(d.due).getDate(), daysIn(m)))}`;
  }
  const rank = d => (overdue(d) ? 0 : d.kind === 'bill' ? 2 : { now: 1, soon: 2, later: 3 }[d.urgency] || 2);
  const byUrgency = (a, b) => rank(a) - rank(b) || (a.due || '9999').localeCompare(b.due || '9999');
  const openDebts = () => S.debts.filter(d => !d.settled);

  function owedRow(d) {
    const left = remaining(d), part = d.kind === 'debt' && paidSum(d) > 0;
    const pill = overdue(d) ? '<span class="pill is-hot">Overdue</span>'
      : d.kind === 'debt' ? `<span class="pill ${d.urgency === 'now' ? 'is-hot' : ''}">${label(URGENCY, d.urgency)}</span>` : '';
    const meta = [d.kind === 'debt' ? (d.party === 'person' ? 'Person' : 'Company') : '', dueText(d),
      d.repeat !== 'none' ? label(REPEATS, d.repeat) + (d.kind === 'debt' && d.instal ? ` ${money(d.instal)}` : '') : '',
      S.sync && d.by && d.by !== S.me ? d.by : ''].filter(Boolean).join(' · ');
    return `<li class="owed">
      <button class="row" data-act="editDebt" data-id="${d.id}">
        <span class="row-text"><span>${esc(d.who)} ${pill}</span>${meta ? `<span class="meta">${esc(meta)}</span>` : ''}
          ${part ? `<span class="bar" role="img" aria-label="${Math.round(paidSum(d) / d.amount * 100)}% paid"><span style="width:${Math.min(100, paidSum(d) / d.amount * 100)}%"></span></span>` : ''}</span>
        <span class="row-text right"><span class="num">${money(left)}</span>${part ? `<span class="meta num">of ${money(d.amount)}</span>` : ''}</span>
      </button>
      <button class="btn small" data-act="payDebt" data-id="${d.id}">${d.kind === 'bill' ? 'Paid' : d.dir === 'owe' ? 'Pay' : 'Received'}</button>
    </li>`;
  }
  function dueSoonCard() {
    if (ui.day !== TODAY) return '';
    const soon = openDebts().filter(d => d.due && daysTo(d.due) <= 3 && d.dir !== 'owed').sort(byUrgency);
    if (!soon.length) return '';
    return `<button class="banner due" data-act="tab" data-tab="debts">
      <span><strong>${soon.length === 1 ? esc(soon[0].who) : soon.length + ' payments'}</strong> ${soon.length === 1 ? esc(dueText(soon[0]).toLowerCase()) : 'due within 3 days'}</span>
      <span class="num">${money(soon.reduce((a, d) => a + (d.instal && d.kind === 'debt' ? Math.min(d.instal, remaining(d)) : remaining(d)), 0))}</span>
    </button>`;
  }
  function viewDebts() {
    const open = openDebts().sort(byUrgency);
    const bills = open.filter(d => d.kind === 'bill');
    const owe = open.filter(d => d.kind === 'debt' && d.dir === 'owe');
    const mine = open.filter(d => d.kind === 'debt' && d.dir === 'owed');
    const done = S.debts.filter(d => d.settled).sort((a, b) => b.settled.localeCompare(a.settled));
    const total = l => l.reduce((a, d) => a + remaining(d), 0);
    const list = (title, l, empty) => `<section class="daygroup">
      <h3><span>${title}</span><span class="num">${l.length ? money(total(l)) : ''}</span></h3>
      ${l.length ? `<ul class="rows">${l.map(owedRow).join('')}</ul>` : `<p class="empty">${empty}</p>`}
    </section>`;
    return `<header class="top"><div><p class="eyebrow">Money</p><h1>Debts &amp; bills</h1></div></header>
    ${sampleBanner()}
    <section class="card">
      <dl class="stats">
        <div><dt>You owe</dt><dd class="num">${money(total(owe))}</dd></div>
        <div><dt>Owed to you</dt><dd class="num">${money(total(mine))}</dd></div>
        <div><dt>Bills in 30 days</dt><dd class="num">${money(total(bills.filter(d => daysTo(d.due) <= 30)))}</dd></div>
      </dl>
    </section>
    <div class="actions">
      <button class="btn primary" data-act="newDebt" data-kind="debt">Add debt</button>
      <button class="btn" data-act="newDebt" data-kind="bill">Add bill</button>
    </div>
    ${list('Upcoming bills', bills, 'No bills waiting.')}
    ${list('Debts you owe', owe, 'You owe nothing.')}
    ${list('Owed to you', mine, 'Nobody owes you.')}
    ${done.length ? `<details class="card"><summary>Settled (${done.length})</summary>
      <ul class="rows">${done.map(d => `<li><button class="row" data-act="editDebt" data-id="${d.id}">
        <span class="row-text"><span>${esc(d.who)}</span><span class="meta">Settled ${esc(dfmt(d.settled, { day: 'numeric', month: 'short', year: 'numeric' }))}</span></span>
        <span class="num">${money(d.amount)}</span></button></li>`).join('')}</ul></details>` : ''}`;
  }
  function sheetDebt(sh) {
    const d = sh.debt, bill = d.kind === 'bill';
    const cats = [...new Set([...S.cats.expense, d.cat])].filter(Boolean);
    return `<form class="sheet-body" data-form="debt">
      <header><h2>${sh.isNew ? 'New' : 'Edit'} ${bill ? 'bill' : 'debt'}</h2><button type="button" class="icon-btn" data-act="closeSheet" aria-label="Close">${ICON.close}</button></header>
      ${bill ? '' : seg('dir', [['owe', 'I owe'], ['owed', 'Owed to me']], d.dir)}
      <label class="field"><span>${bill ? 'Bill' : 'Who'}</span><input id="debtWho" name="who" type="text" value="${esc(d.who)}" maxlength="50" placeholder="${bill ? 'Electricity, rent, phone…' : 'Name of the person or company'}" required></label>
      ${bill ? '' : `<fieldset class="field"><legend>This is a</legend>${seg('party', [['person', 'Person'], ['company', 'Company']], d.party)}</fieldset>`}
      <label class="field"><span>${bill ? 'Amount' : 'Total amount'} (${esc(S.currency)})</span><input id="debtAmount" class="amount num" name="amount" type="text" inputmode="decimal" placeholder="0.00" value="${d.amount ? (d.amount / 100).toFixed(2) : ''}" required></label>
      <p class="error" id="debtError" hidden></p>
      ${bill ? '' : `<fieldset class="field"><legend>How soon it needs sorting</legend>${seg('urgency', URGENCY, d.urgency)}</fieldset>`}
      <label class="field"><span>${bill ? 'Due date' : 'Due date (optional)'}</span><input id="debtDue" name="due" type="date" value="${d.due}" ${bill ? 'required' : ''}></label>
      <fieldset class="field"><legend>${bill ? 'Repeats' : 'Paid back in instalments'}</legend>${seg('repeat', bill ? REPEATS : [['none', 'No'], ...REPEATS.slice(1)], d.repeat)}</fieldset>
      ${bill ? `<label class="field"><span>Category when paid</span><select id="debtCat" name="cat">${cats.map(c => `<option ${c === d.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>`
        : `<label class="field"><span>Instalment amount (if it repeats)</span><input id="debtInstal" class="num" name="instal" type="text" inputmode="decimal" placeholder="0.00" value="${d.instal ? (d.instal / 100).toFixed(2) : ''}"></label>`}
      <label class="field"><span>Note (optional)</span><input id="debtNote" name="note" type="text" value="${esc(d.note)}" maxlength="80"></label>
      ${d.paid.length ? `<div class="field"><span>Payments so far: ${money(paidSum(d))}</span>
        <ul class="rows plain">${d.paid.map(p => `<li class="owed"><div class="row"><span>${esc(dfmt(p.date, { day: 'numeric', month: 'short', year: 'numeric' }))}</span><span class="num">${money(p.amount)}</span></div>
          <button type="button" class="icon-btn" data-act="delPayment" data-pid="${p.id}" aria-label="Remove this payment">${ICON.close}</button></li>`).join('')}</ul></div>` : ''}
      <div class="actions">
        ${sh.isNew ? '' : '<button type="button" class="btn danger" data-act="deleteDebt">Delete</button>'}
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`;
  }
  function sheetPay(sh) {
    const d = sh.debt, bill = d.kind === 'bill', out = d.dir === 'owe';
    const suggest = bill ? d.amount : Math.min(remaining(d), d.instal || remaining(d));
    return `<form class="sheet-body" data-form="pay">
      <header><h2>${bill ? 'Bill paid' : out ? 'Pay' : 'Payment received from'} ${bill ? '' : esc(d.who)}</h2><button type="button" class="icon-btn" data-act="closeSheet" aria-label="Close">${ICON.close}</button></header>
      <p class="meta">${bill ? esc(d.who) + (d.repeat !== 'none' ? `. The next one is then set for ${esc(dfmt(nextDue(d), { day: 'numeric', month: 'long' }))}.` : '') : `${money(remaining(d))} still open.`}</p>
      <label class="field"><span>Amount (${esc(S.currency)})</span><input id="payAmount" class="amount num" name="amount" type="text" inputmode="decimal" value="${(suggest / 100).toFixed(2)}" required></label>
      <p class="error" id="payError" hidden>Enter an amount above zero, like 12.50.</p>
      <label class="field"><span>Date</span><input id="payDate" name="date" type="date" value="${TODAY}" required></label>
      <label class="switch"><input id="payLog" name="log" type="checkbox" checked><span>Also add it to Money as ${out ? 'an expense' : 'income'}</span></label>
      <div class="actions"><button class="btn primary" type="submit">Save</button></div>
    </form>`;
  }

  function viewSettings() {
    const catList = type => `<ul class="chips">${S.cats[type].map(c => `<li class="chip static">${esc(c)}<button data-act="delCat" data-type="${type}" data-cat="${esc(c)}" aria-label="Remove ${esc(c)}">${ICON.close}</button></li>`).join('')}</ul>
      <form class="quick" data-form="addCat" data-type="${type}" autocomplete="off">
        <input id="newCat-${type}" name="name" type="text" placeholder="New category" aria-label="New ${type} category" maxlength="30">
        <button class="btn" type="submit">Add</button>
      </form>`;
    const standalone = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
    const codes = CURRENCIES.includes(S.currency) ? CURRENCIES : [S.currency, ...CURRENCIES];
    return `<header class="top"><div><p class="eyebrow">Daybook</p><h1>Settings</h1></div></header>
    ${sampleBanner()}
    <section class="card">
      <h2>Currency</h2>
      <select id="currency" data-change="setCurrency" aria-label="Currency">${codes.map(c => `<option ${c === S.currency ? 'selected' : ''}>${c}</option>`).join('')}</select>
    </section>
    <section class="card"><h2>Expense categories</h2>${catList('expense')}</section>
    <section class="card"><h2>Income categories</h2>${catList('income')}</section>
    ${SYNC ? `<section class="card">
      <h2>Sharing</h2>
      ${S.sync ? `<p class="meta">Money and shared tasks are kept in step with the other phone. You are <strong>${esc(S.me)}</strong>.</p>
        <p id="syncStatus" class="readout">${esc(syncStatus())}</p>
        <div class="actions wrap">
          <button class="btn" data-act="syncNow">Sync now</button>
          <button class="btn" data-act="syncInvite">Invite a phone</button>
          <button class="btn danger" data-act="syncStop">${ui.armedSync ? 'Tap again to stop' : 'Stop sharing here'}</button>
        </div>` : `<p class="meta">Share money entries, and the tasks you choose, with another phone. The shared copy is encrypted on the phone before it is stored online.</p>
        <div class="actions wrap">
          <button class="btn" data-act="syncSheet" data-mode="create">Set up sharing</button>
          <button class="btn" data-act="syncSheet" data-mode="join">Join with a code</button>
        </div>`}
    </section>` : ''}
    <section class="card">
      <h2>Backup</h2>
      <p class="meta">${S.sync ? 'Shared entries also live on the other phone, but private tasks are stored on this device only.' : 'Everything is stored on this device only.'} Save a backup now and then, and before changing phones.</p>
      <div class="actions wrap">
        ${PREVIEW ? '' : '<button class="btn" data-act="exportFile">Save backup file</button>'}
        <button class="btn" data-act="copyBackup">Copy backup</button>
        <label class="btn">Restore from file<input id="restoreFile" type="file" accept="application/json,.json" data-change="restore" hidden></label>
      </div>
    </section>
    ${!standalone && !PREVIEW ? `<section class="card">
      <h2>Put it on your home screen</h2>
      <ol class="steps"><li>Open this page in Safari.</li><li>Tap the Share button.</li><li>Choose <strong>Add to Home Screen</strong>.</li></ol>
      <p class="meta">It then opens full screen like any other app and works without internet.</p>
    </section>` : ''}
    <section class="card">
      <h2>Erase everything</h2>
      <p class="meta">Removes all tasks, entries and categories from this device. This cannot be undone. Sharing is switched off on this phone first, so the other phone keeps its copy.</p>
      <button class="btn danger" data-act="erase">${ui.armed ? 'Tap again to erase' : 'Erase all data'}</button>
    </section>`;
  }

  /* ---------- sheets ---------- */
  const seg = (name, opts, cur) => `<div class="seg">${opts.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}" ${v === cur ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`;

  function sheetTask(sh) {
    const t = sh.task;
    return `<form class="sheet-body" data-form="task">
      <header><h2>${sh.isNew ? 'New task' : 'Edit task'}</h2><button type="button" class="icon-btn" data-act="closeSheet" aria-label="Close">${ICON.close}</button></header>
      <label class="field"><span>Task</span><input id="taskTitle" name="title" type="text" value="${esc(t.title)}" maxlength="120" required></label>
      <fieldset class="field"><legend>Repeats</legend>
        ${seg('repeat', [['once', 'Once'], ['daily', 'Daily'], ['weekdays', 'Weekdays'], ['custom', 'Pick days']], t.repeat)}
      </fieldset>
      <fieldset class="field" id="taskDays" ${t.repeat === 'custom' ? '' : 'hidden'}><legend>On these days</legend>
        <div class="chips">${WEEK.map(d => `<label class="chip"><input type="checkbox" name="days" value="${d}" ${t.days.includes(d) ? 'checked' : ''}><span>${DAY_SHORT[d]}</span></label>`).join('')}</div>
      </fieldset>
      ${S.sync ? `<label class="switch"><input id="taskShared" name="shared" type="checkbox" ${t.shared ? 'checked' : ''}><span>Share this task with the other phone</span></label>` : ''}
      <div class="actions">
        ${sh.isNew ? '' : '<button type="button" class="btn danger" data-act="deleteTask">Delete</button>'}
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`;
  }
  function sheetTx(sh) {
    const t = sh.tx;
    const cats = type => {
      const list = S.cats[type].includes(t.cat) || t.type !== type || !t.cat ? S.cats[type] : [t.cat, ...S.cats[type]];
      const cur = t.type === type && t.cat ? t.cat : list[0];
      return `<fieldset class="field" id="cats-${type}" ${t.type === type ? '' : 'hidden'}><legend>Category</legend>
        <div class="chips">${list.map(c => `<label class="chip"><input type="radio" name="cat-${type}" value="${esc(c)}" ${c === cur ? 'checked' : ''}><span>${esc(c)}</span></label>`).join('')}</div>
      </fieldset>`;
    };
    return `<form class="sheet-body" data-form="tx">
      <header><h2>${sh.isNew ? 'New entry' : 'Edit entry'}</h2><button type="button" class="icon-btn" data-act="closeSheet" aria-label="Close">${ICON.close}</button></header>
      ${sh.scan ? `<div class="notice">
        <p>${sh.scan.amount ? (sh.scan.sure ? 'Read from the receipt. Check the amount before saving.' : 'No total line found, so this is the largest amount on the receipt. Check it before saving.') : 'Could not read an amount from this photo. Type it in, or try again with the receipt flat and well lit.'}</p>
        ${sh.scan.others.length ? `<div class="chips"><span class="meta">Also on the receipt:</span>${sh.scan.others.map(a => `<button type="button" class="chip-btn num" data-act="useAmount" data-cents="${a}">${(a / 100).toFixed(2)}</button>`).join('')}</div>` : ''}
      </div>` : ''}
      ${seg('type', [['expense', 'Expense'], ['income', 'Income']], t.type)}
      <label class="field"><span>Amount (${esc(S.currency)})</span><input id="txAmount" class="amount num" name="amount" type="text" inputmode="decimal" placeholder="0.00" value="${t.amount ? (t.amount / 100).toFixed(2) : ''}" required></label>
      <p class="error" id="txError" hidden>Enter an amount above zero, like 12.50.</p>
      ${cats('expense')}${cats('income')}
      <label class="field"><span>Note (optional)</span><input id="txNote" name="note" type="text" value="${esc(t.note)}" maxlength="80"></label>
      <label class="field"><span>Date</span><input id="txDate" name="date" type="date" value="${t.date}" required></label>
      ${t.receipt ? receiptFields(t.receipt, sh.isNew) : ''}
      <div class="actions">
        ${sh.isNew ? '' : '<button type="button" class="btn danger" data-act="deleteTx">Delete</button>'}
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`;
  }

  const cents2 = c => c ? (c / 100).toFixed(2) : '';
  function receiptFields(r, isNew) {
    const total = r.items.reduce((a, i) => a + i.amount, 0);
    const catOptions = cur => `<option value="">Same as entry</option>` + [...new Set([...S.cats.expense, ...(cur ? [cur] : [])])].map(c => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
    return `<div class="receipt">
      <h3>From the receipt</h3>
      <div class="two">
        <label class="field"><span>Time</span><input id="rcTime" name="rcTime" type="time" value="${esc(r.time)}"></label>
        <label class="field"><span>Paid by</span><select id="rcPay" name="rcPay">${['', 'Card', 'Cash'].map(p => `<option value="${p}" ${p === r.pay ? 'selected' : ''}>${p || 'Not set'}</option>`).join('')}</select></label>
      </div>
      <label class="field"><span>Address</span><input id="rcAddress" name="rcAddress" type="text" value="${esc(r.address)}" maxlength="80"></label>
      <div class="two">
        <label class="field"><span>Discount</span><input id="rcDiscount" class="num" name="rcDiscount" type="text" inputmode="decimal" placeholder="0.00" value="${cents2(r.discount)}"></label>
        <label class="field"><span>Tax included</span><input id="rcTax" class="num" name="rcTax" type="text" inputmode="decimal" placeholder="0.00" value="${cents2(r.tax)}"></label>
      </div>
      ${r.items.length ? `<div class="field"><span>Items (${r.items.length}), adding up to ${money(total)}</span>
        <ul class="items">${r.items.map((it, i) => `<li class="item">
          <div class="item-top">
            <input type="text" name="itemName" value="${esc(it.name)}" aria-label="Item name" maxlength="60">
            <button type="button" class="icon-btn" data-act="dropItem" aria-label="Remove ${esc(it.name)}">${ICON.close}</button>
          </div>
          <div class="item-nums">
            <label><span>Qty</span><input type="text" name="itemQty" value="${it.qty ? esc(it.qty + (it.unit ? ' ' + it.unit : '')) : ''}" placeholder="1"></label>
            <label><span>Each</span><input type="text" class="num" name="itemUnit" inputmode="decimal" value="${cents2(it.unitPrice)}" placeholder="–"></label>
            <label><span>Total</span><input type="text" class="num" name="itemAmount" inputmode="decimal" value="${cents2(it.amount)}"></label>
          </div>
          <select name="itemCat" aria-label="Category for ${esc(it.name)}">${catOptions(it.cat)}</select>
        </li>`).join('')}</ul></div>
        ${isNew && r.items.length > 1 ? `<fieldset class="field"><legend>Save as</legend>
          ${seg('split', [['one', 'One entry'], ['cat', 'Per category'], ['item', 'Per item']], 'one')}
          <p class="meta">One entry keeps the receipt together and still counts each item under its own category in Insights. The other two create separate entries in the Money list.</p>
        </fieldset>` : ''}` : '<p class="meta">No separate items were read from this receipt.</p>'}
    </div>`;
  }

  function sheetSync(sh) {
    const head = title => `<header><h2>${title}</h2><button type="button" class="icon-btn" data-act="closeSheet" aria-label="Close">${ICON.close}</button></header>`;
    const name = `<label class="field"><span>Your name (shown next to your entries)</span><input id="syncName" name="me" type="text" value="${esc(S.me)}" maxlength="20" required></label>`;
    const tail = label => `<p class="error" id="syncError" hidden></p>
      ${S.sample ? '<p class="meta">The example data on this phone is removed when sharing starts.</p>' : ''}
      <div class="actions"><button class="btn primary" type="submit">${label}</button></div>`;
    if (sh.mode === 'create') return `<form class="sheet-body" data-form="syncCreate" autocomplete="off">
      ${head('Set up sharing')}
      <ol class="steps meta">
        <li>Create a free project at supabase.com.</li>
        <li>In the project, open <strong>SQL Editor</strong>, paste the setup script and press Run.</li>
        <li>Open <strong>Project Settings → API</strong> and copy the Project URL and the public (anon or publishable) key into the boxes below.</li>
      </ol>
      <button type="button" class="btn" data-act="syncCopySql">Copy setup script</button>
      ${name}
      <label class="field"><span>Project URL</span><input id="syncUrl" name="url" type="text" inputmode="url" autocapitalize="off" placeholder="https://abcdefgh.supabase.co" required></label>
      <label class="field"><span>Public API key</span><input id="syncKey" name="key" type="text" autocapitalize="off" required></label>
      ${tail('Start sharing')}
    </form>`;
    if (sh.mode === 'join') return `<form class="sheet-body" data-form="syncJoin" autocomplete="off">
      ${head('Join with a code')}
      <p class="meta">On the phone that already shares, open Settings → Sharing → Invite a phone, and send the code here.</p>
      ${name}
      <label class="field"><span>Invite code</span><textarea id="syncCode" name="code" rows="4" autocapitalize="off" placeholder="DAYBOOK-…" required></textarea></label>
      ${tail('Join')}
    </form>`;
    return `<div class="sheet-body">
      ${head('Invite a phone')}
      <p class="meta">Send this code to the other phone by AirDrop or a private message. There, open Daybook → Settings → Sharing → Join with a code.</p>
      <textarea id="inviteCode" rows="5" readonly>${esc(SYNC.invite(S.sync))}</textarea>
      <p class="meta">Anyone who has this code can read and change the shared data, so do not post it anywhere.</p>
      <div class="actions">
        <button class="btn primary" data-act="syncCopyInvite">Copy code</button>
        ${navigator.share ? '<button class="btn" data-act="syncShareInvite">Send…</button>' : ''}
      </div>
    </div>`;
  }

  function sheetBusy() {
    return `<div class="sheet-body busy">
      <header><h2>Reading the receipt</h2><button type="button" class="icon-btn" data-act="closeSheet" aria-label="Cancel">${ICON.close}</button></header>
      <div class="bar"><span id="scanBar" style="width:4%"></span></div>
      <p class="meta" id="scanNote">The photo is read on this phone and is not uploaded or kept. The first scan takes a little longer.</p>
    </div>`;
  }

  /* ---------- render ---------- */
  const TABS = [['today', 'Today'], ['money', 'Money'], ['debts', 'Debts'], ['insights', 'Insights'], ['settings', 'Settings']];
  const VIEWS = { today: viewToday, money: viewMoney, debts: viewDebts, insights: viewInsights, settings: viewSettings };

  function render() {
    $('#view').innerHTML = VIEWS[ui.tab]();
    $('#tabs').innerHTML = TABS.map(([k, l]) => `<button class="tab ${k === ui.tab ? 'is-on' : ''}" data-act="tab" data-tab="${k}" ${k === ui.tab ? 'aria-current="page"' : ''}>${ICON[k]}<span>${l}</span></button>`).join('');
  }
  function renderSheet() {
    const el = $('#sheet');
    if (!ui.sheet) { el.hidden = true; el.innerHTML = ''; return; }
    const body = { task: sheetTask, tx: sheetTx, busy: sheetBusy, sync: sheetSync, debt: sheetDebt, pay: sheetPay }[ui.sheet.kind](ui.sheet);
    el.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${body}</div>`;
    el.hidden = false;
    const first = el.querySelector({ task: '#taskTitle', debt: '#debtWho' }[ui.sheet.kind] || '#txAmount');
    if (first && ui.sheet.isNew) first.focus();
  }
  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }
  const closeSheet = () => { ui.sheet = null; renderSheet(); };
  const touch = () => { save(); render(); };

  /* ---------- sharing ---------- */
  const sync = { busy: false, again: false, timer: 0, error: '', last: 0 };
  function syncStatus() {
    if (sync.error) return 'Not syncing: ' + sync.error;
    if (!sync.last) return 'Waiting for the first sync…';
    return 'Last synced at ' + new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(sync.last) + '.';
  }
  function queueSync() {
    if (!S || !S.sync || sync.busy) { if (sync.busy) sync.again = true; return; }
    clearTimeout(sync.timer);
    sync.timer = setTimeout(syncNow, 1500);
  }
  /* Pull the shared copy, fold it into this phone, and push back if this phone has something newer. */
  async function syncNow() {
    if (!SYNC || !S.sync) return;
    if (sync.busy) { sync.again = true; return; }
    sync.busy = true;
    clearTimeout(sync.timer);
    const cfg = S.sync;
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const row = await SYNC.get(cfg);
        const remote = row ? await SYNC.open(row.data, cfg.secret) : null;
        if (S.sync !== cfg) return; // sharing was stopped meanwhile
        if (remote && SYNC.merge(S, remote)) {
          try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* keep going; next save retries */ }
          const typing = document.activeElement && document.activeElement.matches('#view input[type=text]');
          if (!typing) render();
        }
        const mine = SYNC.canon(SYNC.payload(S));
        if (remote && SYNC.canon(remote) === mine) break;
        if (await SYNC.put(cfg, await SYNC.seal(mine, cfg.secret), row ? row.version : 0) !== -1) break;
      }
      sync.error = ''; sync.last = Date.now();
    } catch (e) {
      sync.error = e.name === 'OperationError' ? 'this phone cannot read the shared data. Join again with a fresh invite code.' : e.message;
    } finally {
      sync.busy = false;
      const el = $('#syncStatus');
      if (el) el.textContent = syncStatus();
      if (sync.again) { sync.again = false; queueSync(); }
    }
  }
  /* Turns sharing on for this phone. A phone that joins takes its settings from the shared copy. */
  async function startSharing(cfg, me, joining) {
    const row = await SYNC.get(cfg); // proves the address, key and setup script before anything changes
    if (joining && !row) throw new Error('Nothing is shared under this code yet. On the first phone, tap Sync now and try again.');
    if (row) await SYNC.open(row.data, cfg.secret).catch(() => { throw new Error('This code does not match the shared data. Ask for a fresh invite code.'); });
    if (S.sample) S = blank();
    S.me = me; S.sync = cfg; S.setU = joining ? 0 : Date.now();
    [...S.tx, ...S.debts].forEach(t => { if (!t.u) stamp(t); else if (!t.by) t.by = me; });
    save(); render();
    await syncNow();
  }
  const syncFormError = msg => { const el = $('#syncError'); if (el) { el.textContent = msg; el.hidden = false; } };
  setInterval(() => { if (!document.hidden && S.sync) syncNow(); }, 20000);

  /* ---------- actions ---------- */
  function openTaskSheet(task, isNew) { ui.sheet = { kind: 'task', isNew, task }; renderSheet(); }
  const backupText = () => JSON.stringify(S, null, 1);

  const ACT = {
    tab: el => { ui.tab = el.dataset.tab; ui.armed = false; render(); window.scrollTo(0, 0); },
    setDay: el => { ui.day = el.dataset.day; render(); },
    shiftDay: el => { ui.day = addDays(ui.day, +el.dataset.n); render(); },
    goToday: () => { ui.day = TODAY; render(); },
    shiftMonth: el => { ui.month = addMonths(ui.month, +el.dataset.n); render(); },
    pricePoint: el => { ui.pricePoint = +el.dataset.i; render(); },
    setMonth: el => { ui.month = el.dataset.month; render(); },
    syncSheet: el => { ui.sheet = { kind: 'sync', isNew: true, mode: el.dataset.mode }; renderSheet(); },
    syncInvite: () => { ui.sheet = { kind: 'sync', mode: 'invite' }; renderSheet(); },
    syncNow: () => { syncNow(); toast('Syncing…'); },
    syncStop: () => {
      if (!ui.armedSync) { ui.armedSync = true; render(); return; }
      ui.armedSync = false; S.sync = null; sync.error = ''; sync.last = 0; touch(); toast('Sharing stopped on this phone');
    },
    syncCopySql: async () => {
      try { await navigator.clipboard.writeText(SYNC.SQL); toast('Setup script copied'); }
      catch (e) { toast('Copying is blocked here.'); }
    },
    syncCopyInvite: async () => {
      try { await navigator.clipboard.writeText(SYNC.invite(S.sync)); toast('Invite code copied'); }
      catch (e) { $('#inviteCode').select(); toast('Select the code and copy it by hand.'); }
    },
    syncShareInvite: () => { navigator.share({ text: SYNC.invite(S.sync) }).catch(() => {}); },
    startFresh: () => { S = blank(); touch(); toast('Example data removed'); },
    editTask: el => { const t = S.tasks.find(x => x.id === el.dataset.id); if (t) openTaskSheet({ ...t, days: [...t.days] }, false); },
    deleteTask: () => {
      const id = ui.sheet.task.id;
      if (S.tasks.some(t => t.id === id && t.shared)) forget(id);
      S.tasks = S.tasks.filter(t => t.id !== id);
      Object.keys(S.done).forEach(d => { S.done[d] = S.done[d].filter(x => x !== id); if (!S.done[d].length) delete S.done[d]; });
      closeSheet(); touch(); toast('Task deleted');
    },
    newDebt: el => {
      const bill = el.dataset.kind === 'bill';
      ui.sheet = { kind: 'debt', isNew: true, debt: {
        id: uid(), kind: el.dataset.kind, dir: 'owe', who: '', party: bill ? 'company' : 'person', amount: 0, paid: [], due: '', day: 0,
        urgency: 'soon', repeat: bill ? 'monthly' : 'none', instal: 0, cat: S.cats.expense.includes('Bills') ? 'Bills' : S.cats.expense[0] || 'Other', note: '', settled: '',
      } };
      renderSheet();
    },
    editDebt: el => { const d = S.debts.find(x => x.id === el.dataset.id); if (d) { ui.sheet = { kind: 'debt', isNew: false, debt: JSON.parse(JSON.stringify(d)) }; renderSheet(); } },
    payDebt: el => { const d = S.debts.find(x => x.id === el.dataset.id); if (d) { ui.sheet = { kind: 'pay', isNew: false, debt: d }; renderSheet(); } },
    deleteDebt: () => { const id = ui.sheet.debt.id; forget(id); S.debts = S.debts.filter(d => d.id !== id); closeSheet(); touch(); toast('Deleted'); },
    delPayment: el => {
      const d = S.debts.find(x => x.id === ui.sheet.debt.id);
      if (!d) return;
      d.paid = d.paid.filter(p => p.id !== el.dataset.pid);
      if (d.kind === 'debt' && remaining(d) > 0) d.settled = '';
      stamp(d); save(); render();
      ui.sheet = { kind: 'debt', isNew: false, debt: JSON.parse(JSON.stringify(d)) }; renderSheet();
    },
    newTx: el => {
      const date = ui.month === TODAY.slice(0, 7) ? TODAY : ui.month + '-01';
      ui.sheet = { kind: 'tx', isNew: true, tx: { id: uid(), type: el.dataset.type, amount: 0, cat: '', note: '', date } };
      renderSheet();
    },
    editTx: el => { const t = S.tx.find(x => x.id === el.dataset.id); if (t) { ui.sheet = { kind: 'tx', isNew: false, tx: JSON.parse(JSON.stringify(t)) }; renderSheet(); } },
    deleteTx: () => { const id = ui.sheet.tx.id; forget(id); S.tx = S.tx.filter(t => t.id !== id); closeSheet(); touch(); toast('Entry deleted'); },
    closeSheet,
    dropItem: el => el.closest('li').remove(),
    useAmount: el => { $('#txAmount').value = (el.dataset.cents / 100).toFixed(2); $('#txError').hidden = true; },
    delCat: el => { const { type, cat } = el.dataset; S.cats[type] = S.cats[type].filter(c => c !== cat); S.setU = Date.now(); touch(); },
    erase: () => {
      if (!ui.armed) { ui.armed = true; render(); return; }
      ui.armed = false; S = blank(); touch(); toast('All data erased');
    },
    copyBackup: async () => {
      try { await navigator.clipboard.writeText(backupText()); toast('Backup copied. Paste it somewhere safe.'); }
      catch (e) { toast('Copying is blocked here. Use Save backup file instead.'); }
    },
    exportFile: async () => {
      const name = `daybook-backup-${TODAY}.json`, text = backupText();
      try {
        const file = new File([text], name, { type: 'application/json' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
      } catch (e) { if (e.name === 'AbortError') return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    },
  };

  const CHANGE = {
    toggleTask: el => { toggleTask(el.dataset.id, ui.day); render(); },
    scanReceipt: async el => {
      const file = el.files && el.files[0];
      el.value = '';
      if (!file) return;
      const job = ui.sheet = { kind: 'busy' };
      renderSheet();
      try {
        const r = await SCANNER.scan(file, TODAY, p => { const b = $('#scanBar'); if (b) b.style.width = Math.max(4, Math.round(p * 100)) + '%'; });
        if (ui.sheet !== job) return; // cancelled
        ui.sheet = {
          kind: 'tx', isNew: true, scan: r,
          tx: {
            id: uid(), type: 'expense', amount: r.amount || 0, cat: '', note: r.note, date: r.date || TODAY,
            receipt: { shop: r.note, time: r.time, address: r.address, pay: r.pay, discount: r.discount, tax: r.tax, items: r.items.map(it => ({ ...it, cat: guessCat(it.name) })) },
          },
        };
        renderSheet();
      } catch (e) {
        if (ui.sheet !== job) return;
        closeSheet();
        toast(navigator.onLine === false ? 'The scanner needs internet the first time it is used.' : 'Could not read that photo. Try another one.');
      }
    },
    priceItem: el => { ui.priceItem = el.value; ui.pricePoint = null; render(); },
    setCurrency: el => { S.currency = el.value; S.setU = Date.now(); touch(); },
    restore: el => {
      const file = el.files && el.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try { S = normalise(JSON.parse(reader.result)); S.sample = false; touch(); toast('Backup restored'); }
        catch (e) { toast('That file is not a Daybook backup.'); }
      };
      reader.readAsText(file);
    },
  };

  const FORMS = {
    quickAdd: f => {
      const title = f.title.value.trim(), repeat = f.repeat.value;
      if (!title) { f.title.focus(); return; }
      const task = { id: uid(), title, repeat, days: [], start: ui.day, date: ui.day, doneOn: null };
      if (repeat === 'custom') { task.days = [parse(ui.day).getDay()]; openTaskSheet(task, true); return; }
      S.tasks.push(stamp(task)); touch();
      $('#quickTitle').focus();
    },
    task: f => {
      const t = ui.sheet.task;
      const title = f.title.value.trim();
      if (!title) return;
      t.title = title;
      t.repeat = f.repeat.value;
      t.days = [...f.querySelectorAll('[name=days]:checked')].map(i => +i.value);
      if (t.repeat === 'custom' && !t.days.length) { toast('Pick at least one day.'); return; }
      if (t.repeat !== 'once') t.doneOn = null;
      const was = !!t.shared, now = Date.now();
      t.shared = f.shared ? f.shared.checked : was;
      const marked = Object.keys(S.done).filter(d => S.done[d].includes(t.id));
      if (was && !t.shared) {
        // back to private: the shared copy is deleted for the other phone, this phone keeps it under a new id
        const old = t.id;
        forget(old); t.id = uid();
        marked.forEach(d => { S.done[d] = S.done[d].map(x => (x === old ? t.id : x)); });
        const at = S.tasks.findIndex(x => x.id === old);
        if (at >= 0) S.tasks[at] = t;
      }
      if (!was && t.shared) marked.forEach(d => { S.markTs[t.id + '|' + d] = now; });
      stamp(t);
      const i = S.tasks.findIndex(x => x.id === t.id);
      if (i >= 0) S.tasks[i] = t; else S.tasks.push(t);
      closeSheet(); touch();
    },
    tx: f => {
      const t = ui.sheet.tx;
      const amount = parseAmount(f.amount.value);
      if (!amount) { $('#txError').hidden = false; f.amount.focus(); return; }
      t.type = f.type.value;
      t.amount = amount;
      t.cat = (f.querySelector(`[name="cat-${t.type}"]:checked`) || {}).value || 'Other';
      t.note = f.note.value.trim();
      t.date = f.date.value || TODAY;
      if (t.receipt) {
        t.receipt = {
          shop: t.receipt.shop || '',
          time: f.rcTime.value, address: f.rcAddress.value.trim(), pay: f.rcPay.value,
          discount: parseAmount(f.rcDiscount.value) || 0, tax: parseAmount(f.rcTax.value) || 0,
          items: [...f.querySelectorAll('.items li')].map(li => {
            const get = n => li.querySelector(`[name=${n}]`).value.trim();
            const q = get('itemQty').match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
            return {
              name: get('itemName'), amount: parseAmount(get('itemAmount')), cat: get('itemCat'),
              qty: q ? parseFloat(q[1].replace(',', '.')) : null, unit: q ? q[2].slice(0, 8) : '', unitPrice: parseAmount(get('itemUnit')),
            };
          }).filter(i => i.name && i.amount),
        };
        t.receipt.items.forEach(it => { if (it.cat && S.itemCats[it.name.toLowerCase()] !== it.cat) { S.itemCats[it.name.toLowerCase()] = it.cat; S.setU = Date.now(); } });
        const mode = f.split ? f.split.value : 'one';
        if (mode !== 'one' && t.receipt.items.length > 1) {
          const meta = { shop: t.receipt.shop, time: t.receipt.time, address: t.receipt.address, pay: t.receipt.pay };
          let made = [];
          if (mode === 'item') made = t.receipt.items.map(it => ({ cat: it.cat || t.cat, amount: it.amount, note: it.name, items: [it] }));
          else t.receipt.items.forEach(it => {
            const cat = it.cat || t.cat;
            let e = made.find(x => x.cat === cat);
            if (!e) made.push(e = { cat, amount: 0, note: t.note, items: [] });
            e.amount += it.amount; e.items.push(it);
          });
          // keep the entries adding up to what was paid: discounts come off the largest, extras get their own line
          const rest = t.amount - made.reduce((a, e) => a + e.amount, 0);
          const biggest = made.reduce((a, e) => (e.amount > a.amount ? e : a));
          if (rest < 0 && biggest.amount + rest > 0) biggest.amount += rest;
          if (rest > 0) {
            const own = mode === 'cat' && made.find(e => e.cat === t.cat);
            if (own) own.amount += rest;
            else made.push({ cat: t.cat, amount: rest, note: [t.note, '(rest of receipt)'].filter(Boolean).join(' '), items: [] });
          }
          made.forEach((e, k) => S.tx.push(stamp({
            id: uid(), type: 'expense', cat: e.cat, amount: e.amount, note: e.note, date: t.date,
            receipt: { ...meta, discount: k ? 0 : t.receipt.discount, tax: k ? 0 : t.receipt.tax, items: e.items.map(it => ({ ...it, cat: '' })) },
          })));
          ui.month = t.date.slice(0, 7);
          closeSheet(); touch(); toast(`Saved as ${made.length} entries`);
          return;
        }
      }
      stamp(t);
      const i = S.tx.findIndex(x => x.id === t.id);
      if (i >= 0) S.tx[i] = t; else S.tx.push(t);
      ui.month = t.date.slice(0, 7);
      closeSheet(); touch();
    },
    syncCreate: async f => {
      const btn = f.querySelector('[type=submit]');
      btn.disabled = true;
      try { await startSharing(SYNC.newConfig(f.url.value, f.key.value), f.me.value.trim(), false); ui.sheet = { kind: 'sync', mode: 'invite' }; renderSheet(); }
      catch (e) { syncFormError(e.message); btn.disabled = false; }
    },
    syncJoin: async f => {
      const btn = f.querySelector('[type=submit]');
      btn.disabled = true;
      try { await startSharing(SYNC.parseInvite(f.code.value), f.me.value.trim(), true); closeSheet(); toast('Joined. This phone now shares with the other one.'); }
      catch (e) { syncFormError(e.message); btn.disabled = false; }
    },
    debt: f => {
      const d = ui.sheet.debt, bill = d.kind === 'bill';
      const fail = msg => { const el = $('#debtError'); el.textContent = msg; el.hidden = false; };
      const amount = parseAmount(f.amount.value);
      if (!amount) { fail('Enter an amount above zero, like 12.50.'); f.amount.focus(); return; }
      d.who = f.who.value.trim(); d.amount = amount; d.note = f.note.value.trim();
      d.due = f.due.value; d.day = d.due ? parse(d.due).getDate() : 0;
      d.repeat = f.repeat.value;
      if (bill) d.cat = f.cat.value;
      else { d.dir = f.dir.value; d.party = f.party.value; d.urgency = f.urgency.value; d.instal = parseAmount(f.instal.value) || 0; }
      if (d.repeat !== 'none' && !d.due) { fail('Pick a due date so the repeat has somewhere to start.'); return; }
      if (!bill) d.settled = remaining(d) > 0 ? '' : d.settled || TODAY;
      stamp(d);
      const i = S.debts.findIndex(x => x.id === d.id);
      if (i >= 0) S.debts[i] = d; else S.debts.push(d);
      closeSheet(); touch();
    },
    pay: f => {
      const d = ui.sheet.debt, bill = d.kind === 'bill';
      const amount = parseAmount(f.amount.value), date = f.date.value || TODAY;
      if (!amount) { $('#payError').hidden = false; f.amount.focus(); return; }
      d.paid.push({ id: uid(), amount, date });
      if (bill && d.repeat === 'none') d.settled = date;
      else if (!bill && remaining(d) <= 0) d.settled = date;
      else if (d.repeat !== 'none' && d.due) d.due = nextDue(d);
      stamp(d);
      if (f.log.checked) {
        const out = d.dir === 'owe';
        let cat = bill ? d.cat : 'Other';
        if (!bill && out) {
          cat = 'Debt payments';
          if (!S.cats.expense.includes(cat)) { S.cats.expense.push(cat); S.setU = Date.now(); }
        }
        S.tx.push(stamp({ id: uid(), type: out ? 'expense' : 'income', cat, amount, date, note: bill ? d.who : out ? `Paid back ${d.who}` : `${d.who} paid back` }));
      }
      closeSheet(); touch();
      toast(d.settled ? 'Settled' : bill ? `Paid. Next one ${dueText(d).toLowerCase()}.` : `${money(remaining(d))} still open`);
    },
    addCat: f => {
      const name = f.name.value.trim(), type = f.dataset.type;
      if (!name) return;
      if (S.cats[type].some(c => c.toLowerCase() === name.toLowerCase())) { toast('That category already exists.'); return; }
      S.cats[type].push(name); S.setU = Date.now(); touch();
    },
  };

  /* ---------- wiring ---------- */
  document.addEventListener('click', e => {
    if (e.target.id === 'sheet') { closeSheet(); return; }
    const el = e.target.closest('[data-act]');
    if (!el) return;
    if (el.dataset.act !== 'erase' && ui.armed) ui.armed = false;
    if (el.dataset.act !== 'syncStop' && ui.armedSync) ui.armedSync = false;
    ACT[el.dataset.act]?.(el);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && ui.sheet) closeSheet();
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role=button][data-act]')) { e.preventDefault(); ACT[e.target.dataset.act]?.(e.target); }
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.change) { CHANGE[el.dataset.change]?.(el); return; }
    if (el.name === 'repeat' && el.type === 'radio' && $('#taskDays')) $('#taskDays').hidden = el.value !== 'custom';
    if (el.name === 'type' && el.type === 'radio') ['expense', 'income'].forEach(t => { $('#cats-' + t).hidden = t !== el.value; });
  });
  document.addEventListener('submit', e => {
    e.preventDefault();
    FORMS[e.target.dataset.form]?.(e.target);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (S.sync) syncNow();
    const now = iso(new Date());
    if (now !== TODAY) {
      if (ui.day === TODAY) ui.day = now;
      if (ui.month === TODAY.slice(0, 7)) ui.month = now.slice(0, 7);
      TODAY = now; render();
    }
  });

  render();
  if (S.sync) syncNow();
})();
