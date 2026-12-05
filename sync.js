/* Sharing between phones. The shared data is encrypted on the phone (AES-GCM) before it is
   stored in one row of a Supabase database, so the service only ever holds scrambled text.
   Phones merge record by record: the newest edit of each entry wins, deletions are remembered. */
window.DaybookSync = (() => {
  'use strict';

  /* Run once in the Supabase SQL editor. */
  const SQL = `create table if not exists public.daybook_vaults (
  id text primary key check (char_length(id) between 32 and 64),
  data text not null check (char_length(data) < 8000000),
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.daybook_vaults enable row level security;

create or replace function public.daybook_get(vault_id text)
returns table (data text, version bigint)
language sql security definer set search_path = public as $$
  select v.data, v.version from public.daybook_vaults v where v.id = vault_id;
$$;

create or replace function public.daybook_put(vault_id text, new_data text, expected_version bigint)
returns bigint
language plpgsql security definer set search_path = public as $$
declare result bigint;
begin
  if expected_version = 0 then
    insert into public.daybook_vaults (id, data) values (vault_id, new_data)
    on conflict (id) do nothing returning version into result;
  else
    update public.daybook_vaults set data = new_data, version = version + 1, updated_at = now()
    where id = vault_id and version = expected_version returning version into result;
  end if;
  return coalesce(result, -1);
end;
$$;

grant execute on function public.daybook_get(text) to anon;
grant execute on function public.daybook_put(text, text, bigint) to anon;`;

  /* ---------- encoding and encryption ---------- */
  const enc = new TextEncoder(), dec = new TextDecoder();
  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const random = n => crypto.getRandomValues(new Uint8Array(n));
  const hex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  const aesKey = secret => crypto.subtle.importKey('raw', unb64(secret), 'AES-GCM', false, ['encrypt', 'decrypt']);

  async function seal(text, secret) {
    const iv = random(12);
    const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), enc.encode(text)));
    const out = new Uint8Array(12 + body.length);
    out.set(iv); out.set(body, 12);
    return b64(out);
  }
  async function open(data, secret) {
    const raw = unb64(data);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, await aesKey(secret), raw.subarray(12));
    return JSON.parse(dec.decode(plain));
  }

  /* ---------- connection details and invite codes ---------- */
  function cleanUrl(url) {
    const u = String(url).trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
    if (!/^https:\/\/[\w.-]+$/.test(u) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(u)) throw new Error('That does not look like a project URL. It should look like https://abcdefgh.supabase.co');
    return u;
  }
  const newConfig = (url, key) => ({ url: cleanUrl(url), key: String(key).trim(), id: hex(random(24)), secret: b64(random(32)) });
  const invite = c => 'DAYBOOK-' + btoa(JSON.stringify({ u: c.url, k: c.key, i: c.id, e: c.secret })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  function parseInvite(code) {
    try {
      const m = String(code).replace(/\s+/g, '').match(/DAYBOOK-([\w-]+)/);
      const o = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (!o.i || !o.e || !o.k) throw 0;
      return { url: cleanUrl(o.u), key: o.k, id: o.i, secret: o.e };
    } catch (e) { throw new Error('That is not a Daybook invite code. Copy the whole code, starting with DAYBOOK-.'); }
  }

  /* ---------- talking to the database ---------- */
  async function rpc(cfg, fn, body) {
    let res;
    try {
      res = await fetch(`${cfg.url}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (e) { throw new Error('No connection to the database. Check the internet connection and the project URL.'); }
    if (res.ok) return res.json();
    const text = await res.text().catch(() => '');
    if (res.status === 401 || res.status === 403) throw new Error('The database refused the key. Check that you pasted the whole API key.');
    if (res.status === 404) throw new Error('The database is reachable but the setup script has not been run in it yet.');
    throw new Error(`The database answered with an error (${res.status}). ${text.slice(0, 120)}`);
  }
  async function get(cfg) {
    const rows = await rpc(cfg, 'daybook_get', { vault_id: cfg.id });
    const row = Array.isArray(rows) ? rows[0] : rows;
    return row && row.data ? { data: row.data, version: +row.version } : null;
  }
  const put = async (cfg, data, expected) => +(await rpc(cfg, 'daybook_put', { vault_id: cfg.id, new_data: data, expected_version: expected }));

  /* ---------- what is shared, and how two copies are merged ---------- */
  const stable = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.keys(x).sort().reduce((o, key) => { o[key] = x[key]; return o; }, {}) : x));
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  /* Money, shared tasks and their tick marks, deletions, and the shared settings. */
  function payload(S) {
    const shared = S.tasks.filter(t => t.shared);
    const ids = new Set(shared.map(t => t.id));
    const marks = {};
    Object.keys(S.markTs).forEach(k => {
      const [id, date] = k.split('|');
      if (ids.has(id)) marks[k] = { v: (S.done[date] || []).includes(id) ? 1 : 0, u: S.markTs[k] };
    });
    return {
      v: 1, tx: [...S.tx].sort(byId), debts: [...S.debts].sort(byId), tasks: shared.sort(byId), marks, gone: S.gone,
      set: { u: S.setU || 0, currency: S.currency, cats: S.cats, itemCats: S.itemCats },
    };
  }
  const canon = p => stable({ ...p, tx: [...(p.tx || [])].sort(byId), debts: [...(p.debts || [])].sort(byId), tasks: [...(p.tasks || [])].sort(byId) });

  /* Folds the other copy into S. Returns true when S changed. */
  function merge(S, R) {
    let changed = false;
    const newer = (r, m) => (r.u || 0) > (m.u || 0) || ((r.u || 0) === (m.u || 0) && stable(r) > stable(m));
    Object.entries(R.gone || {}).forEach(([id, ts]) => { if (!(S.gone[id] >= ts)) { S.gone[id] = ts; changed = true; } });
    const old = Date.now() - 180 * 864e5;
    Object.keys(S.gone).forEach(id => { if (S.gone[id] < old) delete S.gone[id]; });

    const fold = (mine, theirs) => {
      const map = new Map(mine.map(x => [x.id, x]));
      (theirs || []).forEach(r => {
        const m = map.get(r.id);
        if (!m || newer(r, m)) { map.set(r.id, r); changed = true; }
      });
      const kept = [...map.values()].filter(x => !(S.gone[x.id] >= (x.u || 0)));
      if (kept.length !== mine.length) changed = true;
      return kept;
    };
    S.tx = fold(S.tx, R.tx);
    S.debts = fold(S.debts, R.debts);
    const shared = fold(S.tasks.filter(t => t.shared), R.tasks);
    S.tasks = [...S.tasks.filter(t => !t.shared), ...shared];

    const ids = new Set(shared.map(t => t.id));
    Object.entries(R.marks || {}).forEach(([k, m]) => {
      const [id, date] = k.split('|');
      if (!ids.has(id) || !(m.u > (S.markTs[k] || 0))) return;
      S.markTs[k] = m.u;
      const list = (S.done[date] || []).filter(x => x !== id);
      if (m.v) list.push(id);
      if (list.length) S.done[date] = list; else delete S.done[date];
      changed = true;
    });

    const mineSet = { u: S.setU || 0, currency: S.currency, cats: S.cats, itemCats: S.itemCats };
    if (R.set && newer(R.set, mineSet)) {
      S.setU = R.set.u; S.currency = R.set.currency; S.cats = R.set.cats; S.itemCats = R.set.itemCats || {};
      changed = true;
    }
    return changed;
  }

  return { SQL, seal, open, newConfig, invite, parseInvite, get, put, payload, canon, merge };
})();
