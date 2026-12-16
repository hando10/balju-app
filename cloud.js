/*
 * 서버(Supabase) 저장소
 * 앱 화면은 예전처럼 db = { companies: [{ ..., rows: [...] }] } 모양으로 데이터를 다루고,
 * 이 파일이 바뀐 부분만 골라 서버에 저장하고, 서버의 최신 데이터를 받아와요.
 */
(function () {
  'use strict';

  const CACHE_KEY = 'balju-cache-v2'; // 빠르게 열기 위한 이 기기의 사본
  const PAGE = 1000;

  let client = null;
  let snapCompanies = new Map(); // 서버에 마지막으로 저장된 상태 (id → JSON)
  let snapRows = new Map();
  let flushing = null;
  let dirty = false;
  let retryTimer = null;
  let onError = () => {};
  let getDb = () => ({ companies: [] });
  let failed = false;   // 마지막 저장이 실패해서 아직 서버에 못 보낸 변경이 있음
  let saveCount = 0;
  let noSupplierCol = false;
  const dropSupplier = ({ supplier, ...rest }) => rest;

  function getClient() {
    if (!client) {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, storageKey: 'balju-auth' },
      });
    }
    return client;
  }

  /* ----- 앱 모양 ↔ 서버 표 모양 ----- */
  const companyToDb = (c) => ({
    id: c.id, no: c.no || null, name: c.name,
    created_ms: c.createdAt || Date.now(), updated_ms: c.updatedAt || null,
  });
  const rowToDb = (r, companyId) => ({
    id: r.id, company_id: companyId, date: r.date, orderer: r.orderer ?? null, supplier: r.supplier ?? null, item: r.item ?? null,
    color: r.color ?? null, qty: r.qty ?? null, unit: r.unit ?? null, memo: r.memo ?? '',
    time: r.time ?? null, created_ms: r.createdAt ?? null, edit_of: r.editOf ?? null,
    replaced_by: r.replacedBy ?? null, status: r.status ?? null, changed_ms: r.changedAt ?? null,
  });
  function rowFromDb(x) {
    const r = { id: x.id, date: x.date, orderer: x.orderer, item: x.item, color: x.color, qty: x.qty, unit: x.unit, memo: x.memo || '' };
    if (x.supplier) r.supplier = x.supplier;
    if (x.time) r.time = x.time;
    if (x.created_ms != null) r.createdAt = Number(x.created_ms);
    if (x.edit_of) r.editOf = x.edit_of;
    if (x.replaced_by) r.replacedBy = x.replaced_by;
    if (x.status) r.status = x.status;
    if (x.changed_ms != null) r.changedAt = Number(x.changed_ms);
    return r;
  }

  // 수정한 줄이 원래 줄 바로 아래에 오도록 순서를 맞춰요
  function orderRows(rows) {
    const ids = new Set(rows.map((r) => r.id));
    const children = new Map();
    const roots = [];
    rows.forEach((r) => {
      if (r.editOf && ids.has(r.editOf)) {
        if (!children.has(r.editOf)) children.set(r.editOf, []);
        children.get(r.editOf).push(r);
      } else roots.push(r);
    });
    const byTime = (a, b) => (a.createdAt || 0) - (b.createdAt || 0);
    roots.sort(byTime);
    const out = [];
    const walk = (r) => { out.push(r); (children.get(r.id) || []).sort(byTime).forEach(walk); };
    roots.forEach(walk);
    return out;
  }

  async function fetchAll(table) {
    const all = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await getClient().from(table).select('*').order('id').range(from, from + PAGE - 1);
      if (error) throw error;
      all.push(...data);
      if (data.length < PAGE) break;
    }
    return all;
  }

  function takeSnapshot(db) {
    snapCompanies = new Map();
    snapRows = new Map();
    db.companies.forEach((c) => {
      snapCompanies.set(c.id, JSON.stringify(companyToDb(c)));
      c.rows.forEach((r) => snapRows.set(r.id, JSON.stringify(rowToDb(r, c.id))));
    });
  }

  function saveCache(db) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(db)); } catch (e) { /* 공간 부족 등은 무시 */ }
  }

  async function flushOnce(db) {
    const sb = getClient();
    const companies = [], rows = [];
    const liveIds = new Set();
    db.companies.forEach((c) => {
      liveIds.add(c.id);
      const cj = companyToDb(c);
      const cs = JSON.stringify(cj);
      if (snapCompanies.get(c.id) !== cs) companies.push([cj, cs]);
      c.rows.forEach((r) => {
        const rj = rowToDb(r, c.id);
        const rs = JSON.stringify(rj);
        if (snapRows.get(r.id) !== rs) rows.push([rj, rs]);
      });
    });
    const removed = [...snapCompanies.keys()].filter((id) => !liveIds.has(id));

    if (removed.length) {
      const { error } = await sb.from('companies').delete().in('id', removed);
      if (error) throw error;
      removed.forEach((id) => snapCompanies.delete(id));
    }
    if (companies.length) {
      const { error } = await sb.from('companies').upsert(companies.map((x) => x[0]));
      if (error) throw error;
      companies.forEach(([cj, cs]) => snapCompanies.set(cj.id, cs));
    }
    for (let i = 0; i < rows.length; i += 500) {
      const part = rows.slice(i, i + 500);
      const payload = part.map((x) => x[0]);
      let { error } = await sb.from('order_rows').upsert(noSupplierCol ? payload.map(dropSupplier) : payload);
      // 서버 표에 아직 입고처 칸이 없으면(SQL 미실행) 입고처만 빼고 저장해요
      if (error && !noSupplierCol && /supplier/i.test(error.message || '')) {
        noSupplierCol = true;
        onError({ message: 'supplier-column-missing' });
        ({ error } = await sb.from('order_rows').upsert(payload.map(dropSupplier)));
      }
      if (error) throw error;
      part.forEach(([rj, rs]) => snapRows.set(rj.id, rs));
    }
  }

  const Cloud = {
    configured: () => typeof SUPABASE_URL === 'string' && !!window.supabase,

    setErrorHandler(fn) { onError = fn; },
    bind(fn) { getDb = fn; },

    loadCache() {
      try {
        const d = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
        if (d && Array.isArray(d.companies)) return d;
      } catch (e) { /* 무시 */ }
      return { companies: [] };
    },

    async session() {
      const { data } = await getClient().auth.getSession();
      return data.session;
    },
    async signIn(email, password) {
      const { data, error } = await getClient().auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data.session;
    },
    async signOut() {
      await getClient().auth.signOut();
      localStorage.removeItem(CACHE_KEY);
      snapCompanies = new Map(); snapRows = new Map();
      failed = false; dirty = false; clearTimeout(retryTimer);
    },
    onSignedOut(fn) {
      getClient().auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') fn(); });
    },

    // 서버의 전체 데이터를 받아 db 모양으로 만들어요
    async load() {
      let cs, rs;
      for (let tries = 0; ; tries++) {
        if (failed) { await Cloud.save(); if (failed) throw new Error('아직 서버에 저장하지 못한 변경이 있어요'); }
        await Cloud.waitIdle();
        const before = saveCount;
        [cs, rs] = await Promise.all([fetchAll('companies'), fetchAll('order_rows')]);
        // 받아오는 사이에 새로 저장한 게 있으면 한 번 더 받아요
        if (saveCount === before && !flushing || tries >= 3) break;
      }
      const byCompany = new Map();
      rs.forEach((x) => {
        if (!byCompany.has(x.company_id)) byCompany.set(x.company_id, []);
        byCompany.get(x.company_id).push(rowFromDb(x));
      });
      const db = {
        companies: cs.map((x) => ({
          id: x.id, no: x.no || undefined, name: x.name,
          createdAt: Number(x.created_ms) || 0, updatedAt: Number(x.updated_ms) || 0,
          rows: orderRows(byCompany.get(x.id) || []),
        })),
      };
      takeSnapshot(db);
      saveCache(db);
      return db;
    },

    // 바뀐 부분만 서버에 저장해요. 실패하면 잠시 뒤 다시 시도해요.
    save() {
      saveCache(getDb());
      dirty = true;
      saveCount++;
      if (!flushing) {
        flushing = (async () => {
          while (dirty) {
            dirty = false;
            try {
              await flushOnce(getDb());
              failed = false;
            } catch (e) {
              console.error(e);
              failed = true;
              onError(e);
              clearTimeout(retryTimer);
              retryTimer = setTimeout(() => Cloud.save(), 15000);
              break;
            }
          }
          flushing = null;
        })();
      }
      return flushing;
    },

    async waitIdle() {
      while (flushing) await flushing;
    },

    // 다른 직원이 먼저 바꿨는지 확인하려고 서버에 있는 그 줄의 상태를 봐요
    async rowStatus(id) {
      const { data, error } = await getClient().from('order_rows').select('id,status').eq('id', id);
      if (error) throw error;
      return data && data[0] ? (data[0].status || 'active') : 'missing';
    },

    hasPending() { return !!flushing || dirty || failed; },
  };

  window.Cloud = Cloud;
})();
