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
      if (TOTAL.test(line) && !NOT_TOTAL.test(line)) {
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

    // Items: priced lines above the first total or subtotal line.
    const stop = norm.findIndex(l => TOTAL.test(l) || NOT_TOTAL.test(l));
    const items = [];
    lines.slice(0, stop >= 0 ? stop : lines.length).forEach((line, i) => {
      const n = norm[i];
      const found = [...line.matchAll(AMOUNT)];
      if (!found.length || i === addrAt || TAX.test(n) || NOT_ITEM.test(n)) return;
      const last = found[found.length - 1];
      const cents = amountsIn(n).pop();
      let name = line.slice(0, last.index + (last[0].length - last[0].trimStart().length));
      // drop "2 x 1,29" style quantity tails, currency signs and stray symbols
      name = clean(name.replace(/\d+([.,]\d+)?\s*(x|X|\*|gab\.?|pcs\.?)\s*\d*([.,]\d+)?\s*$/, '').replace(/[€$£*#|=_~]+/g, ' ').replace(/[\s.,:;-]+$/, ''));
      if ((name.match(/\p{L}/gu) || []).length < 3 || !cents) return;
      items.push({ name: name.slice(0, 60), amount: cents });
    });

    // Some receipts are read as a column of names and a separate column of prices: pair them in order.
    if (!items.length) {
      const head = Math.max(addrAt, lines.indexOf(shop));
      const names = [], prices = [];
      lines.slice(0, stop >= 0 ? stop : lines.length).forEach((line, i) => {
        if (i <= head || TAX.test(norm[i]) || NOT_ITEM.test(norm[i])) return;
        const found = amountsIn(norm[i]);
        const letters = (line.match(/\p{L}/gu) || []).length;
        if (found.length === 1 && letters < 2) prices.push(found[0]);
        else if (!found.length && letters >= 3 && !/\d{5,}/.test(line)) names.push(clean(line).slice(0, 60));
      });
      if (names.length && names.length === prices.length) names.forEach((name, i) => items.push({ name, amount: prices[i] }));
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
      items: items.slice(0, 60),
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
