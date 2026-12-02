/* Receipt scanning. The photo is read on the device by Tesseract (vendor/tesseract);
   nothing is uploaded. parse() turns the recognised text into a best guess for the entry. */
window.DaybookReceipt = (() => {
  'use strict';

  const BASE = new URL('vendor/tesseract/', document.baseURI).href;
  const AMOUNT = /(?:^|[^\d.,])(\d{1,3}(?:[.,]\d{3})+|\d+)\s?[.,]\s?(\d{2})(?!\d|[.,\/-]\d)/g;
  const TOTAL = /\b(GRAND TOTAL|TOTAL|AMOUNT DUE|BALANCE DUE|TO PAY|KOPA|KOPSUMMA|SUMMA|APMAKSAI|SAMAKSAI|MAKSAT|SUMME|GESAMT|BETRAG|ZU ZAHLEN|TOTALE|IMPORTE|MONTANT|A PAYER|SUMA|RAZEM|ITOGO|KOKKU|VISO|YHTEENSA|TOTALT|ATT BETALA)\b/;
  const NOT_TOTAL = /SUB ?TOTAL|STARPSUMMA|ZWISCHENSUMME|BEZ PVN|EXCL|NETTO|\bNET\b|CHANGE|ATLIKUM|CASH|SKAIDRA|RUCKGELD|TENDERED|IEMAKSAT|SANEMTS|DISCOUNT|ATLAIDE|SAVED/;
  const NOT_AMOUNT = /CHANGE|ATLIKUM|CASH|SKAIDRA|RUCKGELD|TENDERED|IEMAKSAT|SANEMTS/;

  const TAX = /\b(PVN|VAT|TAX|MWST|UST|TVA|IVA|KM|ALV|MOMS)\b/;
  const STREET = /\b(IELA|IELA\.|BULV|BULVARIS|PROSPEKTS|GATVE|SOSEJA|LAUKUMS|STREET|ROAD|LANE|AVENUE|DRIVE|SQUARE|BOULEVARD|STRASSE|PLATZ|WEG|RUE|CALLE|VIA|ULICA|TANAV|MAANTEE|GATAN|VAGEN|KATU|TIE)\b|\b(ST|RD|AVE|BLVD|STR|UL|TN|PST|G)\.?\s*\d|STRASSE\b|\bLV ?- ?\d{4}\b|\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b/;
  const NOT_ITEM = /\b(TERMINAL|AUTH|CEKS|RECEIPT|KVITS|REG|TEL|TALR|WWW|PAYMENT|MAKSAJUM|BANK|IBAN|ROUNDING|NOAPALO)\b/;
  const DISCOUNT = /DISCOUNT|ATLAID|RABATT|SAVED|SAVING|IETAUPIJ|REMISE|DESCUENTO|ZNIZKA|NUOLAID|ALLAHINDLUS/;
  const SUBTOTAL = /SUB ?TOTAL|STARPSUMMA|ZWISCHENSUMME/;
  const QTY = /(\d+(?:[.,]\d{1,3})?)\s*(kg|gab|gb|pcs|st|l|g)?\.?\s*[x×*@]\s*(\d+[.,]\d{2})(?!\d)/i;
  const CARD = /\b(CARD|KARTE|KARTI|VISA|MASTERCARD|MAESTRO|DEBIT|CREDIT|CONTACTLESS|BEZKONTAKTA|KARTENZAHLUNG|CARTE|TARJETA)\b/;
  const CASH = /\b(CASH|SKAIDRA|SKAIDRA NAUDA|BAR|BARGELD|ESPECES|EFECTIVO|GOTOWKA|SULARAHA)\b/;

  const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const pad = n => String(n).padStart(2, '0');

  function amountsIn(line) {
    const out = [];
    for (const m of line.matchAll(AMOUNT)) {
      const cents = parseInt(m[1].replace(/[.,]/g, ''), 10) * 100 + parseInt(m[2], 10);
      if (cents > 0 && cents < 1e9) out.push(cents);
    }
    return out;
  }

  function findDate(text, today) {
    const ok = (y, m, d) => {
      if (y < 100) y += 2000;
      if (y < 2000 || m < 1 || m > 12 || d < 1 || d > 31) return null;
      const iso = `${y}-${pad(m)}-${pad(d)}`;
      return iso <= today ? iso : null;
    };
    let m = text.match(/\b(20\d{2})[-./](\d{1,2})[-./](\d{1,2})\b/);
    if (m) { const r = ok(+m[1], +m[2], +m[3]); if (r) return r; }
    for (m of text.matchAll(/\b(\d{1,2})[-./](\d{1,2})[-./](20\d{2}|\d{2})\b/g)) {
      const a = +m[1], b = +m[2], y = +m[3];
      const r = b > 12 && a <= 12 ? ok(y, a, b) : ok(y, b, a); // day first unless that is impossible
      if (r) return r;
    }
    return null;
  }

  function parse(text, today) {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const norm = lines.map(plain);
    const all = [];
    const totals = [];
    norm.forEach((line, i) => {
      const found = amountsIn(line);
      if (!NOT_AMOUNT.test(line)) all.push(...found);
      if (TOTAL.test(line) && !NOT_TOTAL.test(line) && !DISCOUNT.test(line)) {
        const here = found.length ? found : (norm[i + 1] && !NOT_TOTAL.test(norm[i + 1]) ? amountsIn(norm[i + 1]) : []);
        totals.push(...here);
      }
    });
    const amount = totals.length ? Math.max(...totals) : all.length ? Math.max(...all) : null;
    const others = [...new Set(all)].filter(a => a !== amount).sort((a, b) => b - a).slice(0, 4);
    const shop = lines.slice(0, 6).find(l => {
      const letters = (l.match(/\p{L}/gu) || []).length;
      return letters >= 3 && letters / l.length > 0.6;
    });
    const clean = l => l.replace(/\s+/g, ' ').trim();

    // Time: prefer the one printed next to the date.
    const TIME = /\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\b/;
    const dated = lines.find(l => /\b\d{1,4}[-./]\d{1,2}[-./]\d{2,4}\b/.test(l) && TIME.test(l));
    const tm = (dated || lines.find(l => TIME.test(l)) || '').match(TIME);
    const time = tm ? `${pad(+tm[1])}:${tm[2]}` : '';

    // Address: a line that names a street with a number, or carries a postcode.
    const addrAt = norm.findIndex((l, i) => lines[i] !== shop && STREET.test(l) && /\d/.test(l) && !amountsIn(l).length);
    const address = addrAt >= 0 ? clean(lines[addrAt]).slice(0, 80) : '';

    // Items: lines between the header and the first total or subtotal line.
    const stop = norm.findIndex(l => (TOTAL.test(l) && !DISCOUNT.test(l)) || SUBTOTAL.test(l));
    const end = stop >= 0 ? stop : lines.length;
    const head = Math.max(addrAt, lines.indexOf(shop));
    const letters = t => (t.match(/\p{L}/gu) || []).length;
    const num = t => parseFloat(t.replace(',', '.'));
    const tidy = t => clean(t.replace(/[€$£*#|=_~]+/g, ' ').replace(/\b(EUR|USD|GBP)\b/gi, ' ').replace(/\s[x×@]\s*$/i, '').replace(/[\s.,:;-]+$/, ''));

    const rows = [];
    for (let i = head + 1; i < end; i++) {
      const line = lines[i], n = norm[i];
      if (TAX.test(n) || NOT_ITEM.test(n) || DISCOUNT.test(n) || /(^|\s)-\s?\d+[.,]\d{2}/.test(line)) continue;
      const q = line.match(QTY);
      const am = [...line.matchAll(AMOUNT)];
      const cut = q ? q.index : am.length ? am[am.length - 1].index + am[am.length - 1][0].search(/\d/) : line.length;
      const name = tidy(line.slice(0, cut));
      rows.push({ i, q, cents: amountsIn(n), name: letters(name) >= 3 ? name.slice(0, 60) : '' });
    }
    const applyQty = (it, r) => {
      it.qty = num(r.q[1]);
      it.unit = (r.q[2] || '').toLowerCase();
      it.unitPrice = Math.round(num(r.q[3]) * 100);
      if (r.cents.length >= 2) it.amount = r.cents[r.cents.length - 1];   // line total printed after the unit price
      else if (!it.amount || it.row === r.i) it.amount = Math.round(it.qty * it.unitPrice);
    };
    const build = (name, r) => {
      const it = { name, qty: null, unit: '', unitPrice: null, amount: r.q ? 0 : r.cents[r.cents.length - 1] || 0, row: r.i };
      if (r.q) applyQty(it, r);
      return it;
    };
    const plainName = r => r.name && !r.cents.length && !r.q && !/\d{5,}/.test(r.name);
    const namesOnly = rows.filter(plainName);
    const pricesOnly = rows.filter(r => !r.name && r.cents.length === 1 && !r.q);
    const items = [];
    if (!rows.some(r => r.name && r.cents.length) && namesOnly.length > 1 && namesOnly.length === pricesOnly.length) {
      // read as a column of names followed by a column of prices: pair them in order
      namesOnly.forEach((r, k) => items.push(build(r.name, pricesOnly[k])));
    } else {
      let pending = null;
      rows.forEach(r => {
        const last = items[items.length - 1];
        const named = pending && pending.i === r.i - 1 ? pending : null;
        if (r.name && (r.cents.length || r.q)) items.push(build(r.name, r));
        else if (!r.name && r.q && last && last.row === r.i - 1 && last.qty === null) { applyQty(last, r); last.row = r.i; }
        else if (!r.name && (r.q || r.cents.length) && named) items.push(build(named.name, r));
        pending = plainName(r) ? r : null;
      });
    }
    const goods = items.filter(it => it.amount > 0).slice(0, 60).map(({ row, ...it }) => it);

    // Discounts: a "total discount" line wins, otherwise add up the discount lines.
    let discount = 0, discountTotal = 0;
    norm.forEach((l, i) => {
      const a = amountsIn(l);
      if (!a.length) return;
      if (DISCOUNT.test(l)) {
        if (TOTAL.test(l) || /KOPEJ|TOTAL/.test(l)) discountTotal = Math.max(discountTotal, ...a);
        else discount += a[a.length - 1];
      } else if (i < end && /(^|\s)-\s?\d+[.,]\d{2}/.test(lines[i])) discount += a[a.length - 1];
    });
    discount = discountTotal || discount;

    // Tax: the tax amount is the smallest amount on a tax line (net and gross may sit beside it).
    let tax = 0;
    norm.forEach(l => {
      if (!TAX.test(l) || TOTAL.test(l) || /\bBEZ\b|EXCL|NETTO|INCL|WITHOUT/.test(l)) return;
      const a = amountsIn(l);
      if (a.length) tax += Math.min(...a);
    });
    if (amount && tax >= amount) tax = 0;
    // Tax printed away from its label: find the net + tax pair that adds up to the total.
    if (!tax && amount && norm.some(l => TAX.test(l) && /\d\s?%/.test(l))) {
      const pool = [...new Set(norm.flatMap(amountsIn))];
      const t = pool.filter(x => x < amount * 0.3 && pool.includes(amount - x));
      if (t.length) tax = Math.min(...t);
    }

    const tail = stop >= 0 ? norm.slice(stop) : norm;
    const pay = tail.some(l => CARD.test(l)) ? 'Card' : tail.some(l => CASH.test(l)) ? 'Cash' : '';

    return {
      amount,
      sure: totals.length > 0,
      others,
      date: findDate(text, today),
      note: shop ? clean(shop).slice(0, 40) : '',
      time, address, pay,
      discount, tax,
      items: goods,
    };
  }

  let lib;
  function loadLib() {
    if (!lib) {
      lib = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = BASE + 'tesseract.min.js';
        s.onload = () => resolve(window.Tesseract);
        s.onerror = () => { lib = null; reject(new Error('load')); };
        document.head.appendChild(s);
      });
    }
    return lib;
  }

  async function toCanvas(file) {
    let src;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) {
      src = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img); img.onerror = () => reject(new Error('image'));
        img.src = URL.createObjectURL(file);
      });
    }
    const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
    const scale = Math.min(1, 2000 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  /* Reads a photo and returns { amount, sure, others, date, note }. onProgress gets 0..1. */
  async function scan(file, today, onProgress) {
    const [T, canvas] = await Promise.all([loadLib(), toCanvas(file)]);
    const worker = await T.createWorker('eng', 1, {
      workerPath: BASE + 'worker.min.js',
      corePath: BASE,
      langPath: BASE,
      logger: m => { if (m.status === 'recognizing text') onProgress(m.progress); },
    });
    try {
      await worker.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1' });
      const { data } = await worker.recognize(canvas);
      if (window.DAYBOOK_DEBUG) console.log(data.text);
      return { ...parse(data.text, today), text: data.text };
    } finally {
      worker.terminate();
    }
  }

  return { scan, parse };
})();
