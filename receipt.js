/* Receipt scanning. The photo is read on the device by Tesseract (vendor/tesseract);
   nothing is uploaded. parse() turns the recognised text into a best guess for the entry. */
window.DaybookReceipt = (() => {
  'use strict';

  const BASE = new URL('vendor/tesseract/', document.baseURI).href;
  const AMOUNT = /(?:^|[^\d.,])(\d{1,3}(?:[.,]\d{3})+|\d+)\s?[.,]\s?(\d{2})(?!\d|[.,\/-]\d)/g;
  const TOTAL = /\b(GRAND TOTAL|TOTAL|AMOUNT DUE|BALANCE DUE|TO PAY|KOPA|KOPSUMMA|SUMMA|APMAKSAI|SAMAKSAI|MAKSAT|SUMME|GESAMT|BETRAG|ZU ZAHLEN|TOTALE|IMPORTE|MONTANT|A PAYER|SUMA|RAZEM|ITOGO|KOKKU|VISO|YHTEENSA|TOTALT|ATT BETALA)\b/;
  const NOT_TOTAL = /SUB ?TOTAL|STARPSUMMA|ZWISCHENSUMME|BEZ PVN|EXCL|NETTO|\bNET\b|CHANGE|ATLIKUM|CASH|SKAIDRA|RUCKGELD|TENDERED|IEMAKSAT|SANEMTS|DISCOUNT|ATLAIDE|SAVED/;
  const NOT_AMOUNT = /CHANGE|ATLIKUM|CASH|SKAIDRA|RUCKGELD|TENDERED|IEMAKSAT|SANEMTS/;

  const plain = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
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
    return {
      amount,
      sure: totals.length > 0,
      others,
      date: findDate(text, today),
      note: shop ? shop.replace(/\s+/g, ' ').slice(0, 40) : '',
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
      return { ...parse(data.text, today), text: data.text };
    } finally {
      worker.terminate();
    }
  }

  return { scan, parse };
})();
