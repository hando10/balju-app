/* 발주 관리 앱 */
(function () {
  'use strict';

  const ETC = '기타';

  /* ---------- 저장소 ----------
   * 데이터는 서버(Supabase)에 저장돼요. 저장/불러오기는 cloud.js가 맡아요.
   * 예전에 이 기기에만 저장했던 데이터(balju-data-v1)는 로그인 후 서버로 옮길 수 있어요.
   */
  const OLD_KEY = 'balju-data-v1';
  const MIGRATED_KEY = 'balju-data-v1-migrated';
  let db = Cloud.loadCache();
  Cloud.bind(() => db);
  let currentId = null;     // 지금 보고 있는 상호
  let editingRowId = null;  // 수정 중인 줄
  let unit = UNITS[0];

  const $ = (id) => document.getElementById(id);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const persist = () => { Cloud.save(); };
  // 예전에 "야드"로 저장된 내역도 "Y"로 보여줘요
  const unitLabel = (u) => (u === '야드' ? 'Y' : (u || ''));
  const current = () => db.companies.find((c) => c.id === currentId);

  function todayKST() {
    // 한국 시간 기준 오늘 날짜 (YYYY-MM-DD)
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }

  /* ---------- 알림 / 팝업 ---------- */
  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
  }

  // buttons: [{label, cls, value}], input: {value, placeholder} 또는 null
  function modal({ title, text = '', input = null, buttons, vertical = false }) {
    return new Promise((resolve) => {
      $('modalTitle').textContent = title;
      $('modalText').textContent = text;
      const inp = $('modalInput');
      inp.classList.toggle('hidden', !input);
      if (input) { inp.value = input.value || ''; inp.placeholder = input.placeholder || ''; }
      const box = $('modalActions');
      box.className = 'modal-actions' + (vertical ? ' vertical' : '');
      box.innerHTML = '';
      const close = (v) => {
        $('modal').classList.add('hidden');
        document.removeEventListener('keydown', onKey);
        resolve(v);
      };
      buttons.forEach((b) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'btn ' + (b.cls || '');
        el.textContent = b.label;
        el.onclick = () => close(b.value === 'input' ? inp.value.trim() : b.value);
        box.appendChild(el);
      });
      const onKey = (e) => {
        if (e.key === 'Enter' && input) { e.preventDefault(); close(inp.value.trim()); }
        if (e.key === 'Escape') close(null);
      };
      document.addEventListener('keydown', onKey);
      $('modal').onclick = (e) => { if (e.target.id === 'modal') close(null); };
      $('modal').classList.remove('hidden');
      if (input) setTimeout(() => inp.focus(), 50);
    });
  }
  const confirmBox = (title, text, okLabel = '확인', okCls = 'primary') =>
    modal({ title, text, buttons: [{ label: '취소', value: false }, { label: okLabel, cls: okCls, value: true }] });
  const promptBox = (title, value = '', placeholder = '') =>
    modal({ title, input: { value, placeholder }, buttons: [{ label: '취소', value: null }, { label: '확인', cls: 'primary', value: 'input' }] });

  /* ---------- 화면 전환 ---------- */
  let tab = 'entry';

  function hideAll() {
    ['entry', 'companies', 'calendar', 'detail'].forEach((id) => $(id).classList.add('hidden'));
  }

  // 아래 탭: 발주 입력 / 상호 목록
  function showTab(name) {
    tab = name;
    currentId = null;
    hideAll();
    $(name).classList.remove('hidden');
    $('tabBar').classList.remove('hidden');
    $('tabBar').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    if (name === 'entry') {
      $('entryFormHost').appendChild($('orderForm'));
      $('orderForm').classList.remove('hidden');
      if (editingRowId) resetForm(false);
      fillCompanySelect();
    } else if (name === 'calendar') {
      renderCalendar();
    } else {
      renderCompanies();
    }
    if (name !== 'entry' && Date.now() - lastLoad > 3000) refresh(true);
    window.scrollTo(0, 0);
  }

  $('tabBar').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (b) showTab(b.dataset.tab);
  });

  function showDetail(id) {
    currentId = id;
    hideAll();
    $('tabBar').classList.add('hidden');
    $('detail').classList.remove('hidden');
    // 상세 화면에서는 줄을 눌렀을 때만 수정 칸이 보여요
    $('detailFormHost').appendChild($('orderForm'));
    clearRange();
    resetForm(false);
    if (loggedIn && Date.now() - lastLoad > 3000) refresh(true);
    $('orderForm').classList.add('hidden');
    renderDetail();
    window.scrollTo(0, 0);
  }

  /* ---------- 상호 목록 ---------- */
  // 처음 발주를 넣은 순서대로 (먼저 넣은 것이 위)
  const sortedCompanies = () => [...db.companies].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const labelOf = (c) => (c.no ? `${c.no}. ${c.name}` : c.name);

  function renderCompanies() {
    const list = $('companyList');
    const items = sortedCompanies();
    list.innerHTML = items.map((c) => `
      <li data-id="${c.id}">
        <span class="name">${c.no ? `<span class="no">${c.no}.</span> ` : ''}${esc(c.name)}</span>
        <span class="meta">${activeCount(c.rows)}건</span>
        <span class="chev">›</span>
      </li>`).join('');
    $('emptyHome').classList.toggle('hidden', items.length > 0);
  }

  $('companyList').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (li) showDetail(li.dataset.id);
  });

  /* ---------- 달력 ----------
   * 날짜는 발주 입력 때 고른 "일자" 기준이에요.
   */
  let calMonth = null;   // 'YYYY-MM'
  let calSelected = null; // 'YYYY-MM-DD'

  function ordersByDate() {
    const map = {};
    db.companies.forEach((c, ci) => {
      const byId = Object.fromEntries(c.rows.map((r) => [r.id, r]));
      c.rows.forEach((r, i) => {
        // 수정한 줄이 원래 줄 바로 아래에 오도록, 맨 처음 줄의 시각으로 정렬해요
        let root = r;
        while (root.editOf && byId[root.editOf]) root = byId[root.editOf];
        const key = `${rowTimeFull(root)}|${String(ci).padStart(4, '0')}|${String(i).padStart(6, '0')}`;
        (map[r.date] = map[r.date] || []).push({ c, r, key });
      });
    });
    return map;
  }

  function renderCalendar() {
    const today = todayKST();
    if (!calMonth) calMonth = today.slice(0, 7);
    if (!calSelected) calSelected = today;
    const [y, m] = calMonth.split('-').map(Number);
    $('calTitle').textContent = `${y}년 ${m}월`;
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const map = ordersByDate();
    let html = '';
    for (let i = 0; i < first; i++) html += '<span class="cal-day empty"></span>';
    for (let d = 1; d <= days; d++) {
      const ymd = `${calMonth}-${String(d).padStart(2, '0')}`;
      const n = activeCount((map[ymd] || []).map((x) => x.r));
      const dow = (first + d - 1) % 7;
      const cls = ['cal-day', dow === 0 ? 'sun' : '', dow === 6 ? 'sat' : '', ymd === today ? 'today' : '', ymd === calSelected ? 'selected' : '', n ? 'has' : ''].join(' ');
      html += `<button type="button" class="${cls}" data-date="${ymd}"><span class="num">${d}</span>${n ? `<span class="cnt">${n}건</span>` : ''}</button>`;
    }
    $('calGrid').innerHTML = html;
    renderCalendarDay(map);
  }

  function renderCalendarDay(map) {
    const list = ((map || ordersByDate())[calSelected] || [])
      .slice()
      .sort((a, b) => a.key.localeCompare(b.key));
    $('calDayTitle').textContent = `${formatDate(calSelected)} 발주 ${activeCount(list.map((x) => x.r))}건`;
    $('calRows').innerHTML = list.map(({ c, r }) => `
      <tr data-company="${c.id}" class="${isStruck(r) ? 'struck' : ''}">
        <td class="nowrap">${esc(rowTime(r) || '-')}</td>
        <td class="nowrap"><b>${esc(labelOf(c))}</b></td>
        <td>${esc(r.supplier || '')}</td>
        <td>${esc(r.item)}</td>
        <td>${esc(r.color)}</td>
        <td class="nowrap">${esc(r.qty)} ${esc(unitLabel(r.unit))}</td>
        <td class="memo">${rowTag(r)}${esc(r.memo)}</td>
        <td class="nowrap">${esc(r.orderer)}</td>
      </tr>`).join('');
    $('calEmpty').classList.toggle('hidden', list.length > 0);
  }

  function moveMonth(delta) {
    const [y, m] = calMonth.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    calMonth = d.toISOString().slice(0, 7);
    renderCalendar();
  }
  $('calPrev').addEventListener('click', () => moveMonth(-1));
  $('calNext').addEventListener('click', () => moveMonth(1));
  $('calTitle').addEventListener('click', () => { calMonth = todayKST().slice(0, 7); calSelected = todayKST(); renderCalendar(); });
  $('calGrid').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-date]');
    if (!b) return;
    calSelected = b.dataset.date;
    renderCalendar();
  });
  $('calRows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-company]');
    if (tr) showDetail(tr.dataset.company);
  });

  /* ---------- 상호 선택 칸 ----------
   * 상호 목록의 한 칸은 "번호 + 상호" 조합이에요. 1. XX 와 2. XX 는 서로 다른 주문이에요.
   * 상호 선택 칸에는 상호 이름만 나오고, 번호는 직접 입력해요.
   */
  const sameEntry = (c, no, name) => c.name === name && (c.no || null) === (no || null);
  const findEntry = (no, name) => db.companies.find((c) => sameEntry(c, no, name));

  // 상호 후보: data.js의 거래처 목록 + 직접 입력해서 쓴 적 있는 상호
  function companyNames() {
    const preset = typeof COMPANIES !== 'undefined' ? COMPANIES : [];
    const seen = new Set();
    return [...preset, ...sortedCompanies().map((c) => c.name)].filter((n) => n && !seen.has(n) && seen.add(n));
  }

  // 상호 칸: 글자를 치면 목록에서 찾아 보여주고, 목록에 없으면 친 그대로 새 상호가 돼요
  function fillCompanySelect(name) {
    if (name != null) $('fCompany').value = name;
  }
  const norm = (t) => t.toLowerCase().replace(/\(주\)/g, '').replace(/[\s()㈜]/g, '');

  // 검색해서 고르거나 직접 입력하는 칸 (상호, 출고처에 같이 써요)
  function makeCombo(inputId, suggestId, clearId, getNames, newLabel) {
    const input = $(inputId), box = $(suggestId);
    const show = () => {
      const text = input.value.trim();
      const q = norm(text);
      const names = getNames();
      const hits = q ? names.filter((n) => norm(n).includes(q)) : names;
      const exact = names.includes(text);
      box.innerHTML = hits.slice(0, 200).map((n) => `<button type="button" data-name="${esc(n)}">${esc(n)}</button>`).join('') +
        (q && !exact ? `<div class="suggest-new">목록에 없으면 "${esc(text)}" 그대로 ${newLabel}로 들어가요</div>` : '');
      box.classList.toggle('hidden', !box.innerHTML);
    };
    const hide = () => box.classList.add('hidden');
    input.addEventListener('input', show);
    input.addEventListener('focus', show);
    input.addEventListener('blur', () => setTimeout(hide, 150));
    $(clearId).addEventListener('click', () => { input.value = ''; input.focus(); show(); });
    // 목록을 누를 때 입력 칸 포커스가 빠지지 않게 해요
    box.addEventListener('pointerdown', (e) => e.preventDefault());
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-name]');
      if (!b) return;
      input.value = b.dataset.name;
      hide();
      input.blur();
    });
  }
  makeCombo('fCompany', 'companySuggest', 'companyClear', companyNames, '새 상호');

  // 출고처 후보: data.js의 출고처 목록 + 입력한 적 있는 출고처
  function supplierNames() {
    const preset = typeof SUPPLIERS !== 'undefined' ? SUPPLIERS : [];
    const used = [];
    db.companies.forEach((c) => c.rows.forEach((r) => { if (r.supplier) used.push(r.supplier); }));
    const seen = new Set();
    return [...preset, ...used].filter((n) => n && !seen.has(n) && seen.add(n));
  }
  makeCombo('fSupplier', 'supplierSuggest', 'supplierClear', supplierNames, '새 출고처');

  $('fNo').addEventListener('input', () => {
    const v = $('fNo').value.replace(/[^0-9]/g, '');
    if (v !== $('fNo').value) $('fNo').value = v;
  });

  function checkCompanyNumber() {
    const n = Number($('fNo').value);
    if (!$('fNo').value) return '번호를 입력하세요';
    if (!Number.isInteger(n) || n < 1) return '번호는 1 이상의 숫자로 입력하세요';
    return '';
  }
  // 번호 + 상호로 찾고, 처음이면 새로 만들어요
  function resolveCompanyWithNumber() {
    const name = $('fCompany').value.trim();
    const no = Number($('fNo').value);
    let c = findEntry(no, name);
    if (!c) {
      c = { id: uid(), no, name, rows: [], createdAt: Date.now(), updatedAt: Date.now() };
      db.companies.push(c);
    }
    return c;
  }

  /* ---------- 상호 화면 ---------- */
  function renderDetail() {
    const c = current();
    if (!c) return showTab('companies');
    $('companyTitle').textContent = labelOf(c);
    const rows = filteredRows(c);
    $('orderRows').innerHTML = rows.map((r) => `
      <tr data-id="${r.id}" class="${r.id === editingRowId ? 'editing' : ''} ${isStruck(r) ? 'struck' : ''}">
        <td class="nowrap">${esc(formatDate(r.date))}${rowTime(r) ? ` <span class="time">${esc(rowTime(r))}</span>` : ''}</td>
        <td>${esc(r.supplier || '')}</td>
        <td>${esc(r.item)}</td>
        <td>${esc(r.color)}</td>
        <td class="nowrap">${esc(r.qty)} ${esc(unitLabel(r.unit))}</td>
        <td class="memo">${rowTag(r)}${esc(r.memo)}</td>
        <td class="nowrap">${esc(r.orderer)}</td>
      </tr>`).join('');
    const filtered = rangeActive();
    const n = activeCount(rows), total = activeCount(c.rows);
    $('rowCount').textContent = filtered ? `${n}건 / 전체 ${total}건` : (c.rows.length ? total + '건' : '');
    $('emptyRows').textContent = filtered && c.rows.length ? '이 기간에 발주한 내역이 없어요.' : '아직 발주 내역이 없어요.';
    $('emptyRows').classList.toggle('hidden', rows.length > 0);
    $('exportBtn').disabled = $('pngBtn').disabled = rows.length === 0;
    updateChips();
  }

  /* ---------- 기간 선택 ----------
   * 표에 보이는 "일자 + 발주 시각"을 기준으로 시작~끝 사이의 내역만 보여주고 변환해요.
   * 비워 둔 칸은 제한 없음(처음부터 / 끝까지)이에요.
   */
  const RANGE_IDS = ['rStartDate', 'rStartTime', 'rEndDate', 'rEndTime'];

  function normTime(t, fallback) {
    if (!t) return fallback;
    return t.length === 5 ? t + ':00' : t.slice(0, 8);
  }
  function rangeBounds() {
    const sd = $('rStartDate').value, ed = $('rEndDate').value;
    return {
      start: sd ? `${sd} ${normTime($('rStartTime').value, '00:00:00')}` : '',
      end: ed ? `${ed} ${normTime($('rEndTime').value, '23:59:59')}` : '',
    };
  }
  const rangeActive = () => { const b = rangeBounds(); return !!(b.start || b.end); };
  const rowStamp = (r) => `${r.date} ${rowTime(r) ? normTime(rowTime(r)) : '00:00:00'}`;

  function filteredRows(c) {
    const { start, end } = rangeBounds();
    return c.rows.filter((r) => {
      const t = rowStamp(r);
      return (!start || t >= start) && (!end || t <= end);
    });
  }
  function rangeText() {
    const { start, end } = rangeBounds();
    if (!start && !end) return '';
    const f = (v) => (v ? shortDate(v.slice(0, 10)) + ' ' + v.slice(11, 16) : '');
    return `${f(start) || '처음'} ~ ${f(end) || '현재'}`;
  }

  function syncRangeTexts() {
    $('rStartDateText').textContent = $('rStartDate').value ? formatDate($('rStartDate').value) : '처음부터';
    $('rEndDateText').textContent = $('rEndDate').value ? formatDate($('rEndDate').value) : '끝까지';
    $('rStartTimeText').textContent = $('rStartDate').value ? normTime($('rStartTime').value, '00:00:00').slice(0, 5) : '시간';
    $('rEndTimeText').textContent = $('rEndDate').value ? normTime($('rEndTime').value, '23:59:59').slice(0, 5) : '시간';
  }
  function clearRange() {
    RANGE_IDS.forEach((id) => { $(id).value = ''; });
    syncRangeTexts();
  }
  RANGE_IDS.forEach((id) => {
    const on = () => {
      // 시간만 고르고 날짜가 비어 있으면 오늘 날짜로 채워요
      const dateId = id.replace('Time', 'Date');
      if (dateId !== id && $(id).value && !$(dateId).value) $(dateId).value = todayKST();
      syncRangeTexts();
      renderDetail();
    };
    $(id).addEventListener('input', on);
    $(id).addEventListener('change', on);
  });
  // 빠른 선택: 전체 / 오늘 / 어제 / 최근 7일 / 이번 달
  function shiftDay(ymd, days) {
    const d = new Date(ymd + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
  function presetRange(name) {
    const t = todayKST();
    switch (name) {
      case 'today': return [t, t];
      case 'yesterday': { const y = shiftDay(t, -1); return [y, y]; }
      case 'week': return [shiftDay(t, -6), t];
      case 'month': return [t.slice(0, 8) + '01', t];
      default: return ['', ''];
    }
  }
  function updateChips() {
    const noTime = !$('rStartTime').value && !$('rEndTime').value;
    let active = null;
    if (noTime) {
      for (const b of $('rangeChips').querySelectorAll('button')) {
        const [a, z] = presetRange(b.dataset.preset);
        if (a === $('rStartDate').value && z === $('rEndDate').value) { active = b.dataset.preset; break; }
      }
    }
    $('rangeChips').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.preset === active));
    const c = current();
    $('rangeSummary').textContent = c && rangeActive() ? `${filteredRows(c).length}건` : '';
  }
  $('rangeChips').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-preset]');
    if (!b) return;
    const [a, z] = presetRange(b.dataset.preset);
    clearRange();
    $('rStartDate').value = a;
    $('rEndDate').value = z;
    syncRangeTexts();
    renderDetail();
  });

  // 발주 버튼을 누른 한국 시각 (예: 14:30:05)
  function timeKST(ms, withSec) {
    const o = { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false };
    if (withSec) o.second = '2-digit';
    return new Intl.DateTimeFormat('en-GB', o).format(new Date(ms));
  }
  // 화면에는 분까지만 보여줘요 (예: 14:30)
  const rowTime = (r) => (r.createdAt ? timeKST(r.createdAt) : (r.time || '').slice(0, 5));
  const rowTimeFull = (r) => (r.createdAt ? timeKST(r.createdAt, true) : normTime(r.time || '', '00:00:00'));

  /* 수정/삭제 기록
   *  - 수정하면 원래 줄은 그대로 두고 빨간 줄을 긋고(status: 'edited'), 바로 아래에 수정한 줄을 새로 만들어요(editOf).
   *  - 삭제하면 줄을 지우지 않고 빨간 줄을 그어 둬요(status: 'deleted').
   */
  const isStruck = (r) => r.status === 'edited' || r.status === 'deleted';
  const activeCount = (rows) => rows.filter((r) => !isStruck(r)).length;
  function rowTag(r) {
    if (r.status === 'deleted') return '<span class="tag del">삭제</span>';
    if (r.status === 'edited') return '<span class="tag old">수정 전</span>';
    if (r.editOf) return '<span class="tag new">수정</span>';
    return '';
  }

  // 일자 칸은 휴대폰 언어 설정과 상관없이 연.월.일로 보여줘요
  function syncDateText() {
    $('fDateText').textContent = formatDate($('fDate').value) || '날짜 선택';
  }
  $('fDate').addEventListener('input', syncDateText);
  $('fDate').addEventListener('change', syncDateText);

  // PDF/PNG용 짧은 날짜: 2026-12-16 → 26.12.16
  const shortDate = (d) => formatDate(d).slice(2);

  function formatDate(d) {
    // 2026-12-15 → 2026.12.15
    return (d || '').replace(/-/g, '.');
  }

  $('backBtn').addEventListener('click', () => showTab(tab === 'entry' ? 'companies' : tab));

  $('companyMenuBtn').addEventListener('click', async () => {
    const c = current();
    const choice = await modal({
      title: c.name, vertical: true,
      buttons: [
        { label: '번호 바꾸기', value: 'number' },
        { label: '상호 이름 바꾸기', value: 'rename' },
        { label: '상호 삭제', cls: 'danger', value: 'delete' },
        { label: '닫기', cls: '', value: null },
      ],
    });
    if (choice === 'number') {
      const v = await promptBox(`${c.name} 번호 바꾸기`, c.no ? String(c.no) : '', '숫자를 입력하세요');
      if (v == null || v === '') return;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1) return toast('번호는 1 이상의 숫자로 입력하세요');
      const other = db.companies.find((x) => x !== c && sameEntry(x, n, c.name));
      if (other) return toast(`${n}. ${c.name}이(가) 이미 있어요`);
      c.no = n; persist(); renderDetail(); fillCompanySelect();
      return toast(`${n}번으로 바꿨어요`);
    }
    if (choice === 'rename') {
      const name = await promptBox('상호 이름 바꾸기', c.name);
      if (!name || name === c.name) return;
      if (db.companies.some((x) => x !== c && sameEntry(x, c.no, name))) return toast(`${labelOf({ no: c.no, name })}이(가) 이미 있어요`);
      c.name = name; c.updatedAt = Date.now(); persist(); renderDetail(); fillCompanySelect();
      toast('이름을 바꿨어요');
    } else if (choice === 'delete') {
      const ok = await confirmBox('상호 삭제', `"${c.name}"과(와) 발주 내역 ${activeCount(c.rows)}건이 모두 지워져요.\n되돌릴 수 없어요.`, '삭제', 'danger');
      if (!ok) return;
      db.companies = db.companies.filter((x) => x.id !== c.id);
      persist(); showTab('companies'); toast('삭제했어요');
    }
  });

  /* ---------- 입력 폼 ---------- */
  function fillSelect(sel, values, placeholder) {
    sel.innerHTML = `<option value="" disabled>${placeholder}</option>` +
      values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
    sel.value = '';
  }

  function setupStaticOptions() {
    fillSelect($('fOrderer'), [...ORDERERS, ETC], '발주자 선택');
    fillSelect($('fItem'), [...Object.keys(ITEMS), ETC], '품목 선택');
    $('fUnit').innerHTML = UNITS.map((u) => `<button type="button" data-unit="${esc(u)}">${esc(u)}</button>`).join('');
    setUnit(UNITS[0]);
  }

  function setUnit(u) {
    unit = u;
    $('fUnit').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.unit === u));
  }
  $('fUnit').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-unit]');
    if (b) setUnit(b.dataset.unit);
  });

  function updateColorOptions() {
    const item = $('fItem').value;
    const colors = item && item !== ETC ? (ITEMS[item] || []) : [];
    fillSelect($('fColor'), [...colors, ETC], item ? '색상 선택' : '품목을 먼저 고르세요');
    $('fColor').disabled = !item;
    // 품목이 '기타'면 색상도 직접 입력
    if (item === ETC) $('fColor').value = ETC;
    toggleEtc();
  }

  function toggleEtc() {
    $('fOrdererEtc').classList.toggle('hidden', $('fOrderer').value !== ETC);
    $('fItemEtc').classList.toggle('hidden', $('fItem').value !== ETC);
    $('fColorEtc').classList.toggle('hidden', $('fColor').value !== ETC);
  }

  $('fOrderer').addEventListener('change', () => {
    toggleEtc();
    if ($('fOrderer').value === ETC) $('fOrdererEtc').focus();
  });
  $('fItem').addEventListener('change', () => {
    updateColorOptions();
    if ($('fItem').value === ETC) $('fItemEtc').focus();
  });
  $('fColor').addEventListener('change', () => {
    toggleEtc();
    if ($('fColor').value === ETC) $('fColorEtc').focus();
  });
  $('fMemo').addEventListener('input', () => {
    $('memoCount').textContent = `${$('fMemo').value.length}/200`;
  });
  // 수량은 숫자만
  $('fQty').addEventListener('input', () => {
    const v = $('fQty').value.replace(/[^0-9]/g, '');
    if (v !== $('fQty').value) $('fQty').value = v;
  });

  function showError(msg) {
    $('formError').textContent = msg;
    $('formError').classList.toggle('hidden', !msg);
  }

  function readForm() {
    const date = $('fDate').value;
    const ordererSel = $('fOrderer').value;
    const orderer = ordererSel === ETC ? $('fOrdererEtc').value.trim() : ordererSel;
    const itemSel = $('fItem').value;
    const item = itemSel === ETC ? $('fItemEtc').value.trim() : itemSel;
    const colorSel = $('fColor').value;
    const color = colorSel === ETC ? $('fColorEtc').value.trim() : colorSel;
    const qtyStr = $('fQty').value.trim();
    const memo = $('fMemo').value.slice(0, 200);
    const supplier = $('fSupplier').value.trim();

    if (!editingRowId) {
      if (!$('fCompany').value.trim()) return showError('상호를 입력하세요');
      const noErr = checkCompanyNumber();
      if (noErr) return showError(noErr);
    }
    if (!date) return showError('일자를 입력하세요');
    if (!ordererSel) return showError('발주자를 고르세요');
    if (!orderer) return showError('발주자를 직접 입력하세요');
    if (!itemSel) return showError('품목을 고르세요');
    if (!item) return showError('품목을 직접 입력하세요');
    if (!colorSel) return showError('색상을 고르세요');
    if (!color) return showError('색상을 직접 입력하세요');
    if (!/^\d+$/.test(qtyStr) || Number(qtyStr) <= 0) return showError('수량을 1 이상의 정수로 입력하세요');
    showError('');
    return { date, orderer, supplier, item, color, qty: Number(qtyStr), unit, memo };
  }

  // keepFields: 발주자/일자 등은 다음 입력을 위해 남겨둘지 여부
  function resetForm(full) {
    const keepDate = $('fDate').value;
    const keepOrderer = $('fOrderer').value;
    editingRowId = null;
    $('orderForm').classList.remove('editing');
    $('formTitle').parentElement.classList.add('hidden');
    $('companyField').classList.remove('hidden');
    $('addActions').classList.remove('hidden');
    $('editActions').classList.add('hidden');
    $('fDate').value = full || !keepDate ? todayKST() : keepDate;
    syncDateText();
    $('fOrderer').value = full ? '' : keepOrderer;
    if (full) $('fOrdererEtc').value = '';
    $('fItem').value = '';
    $('fItemEtc').value = '';
    $('fSupplier').value = '';
    $('fColorEtc').value = '';
    updateColorOptions();
    $('fQty').value = '';
    setUnit(UNITS[0]);
    $('fMemo').value = '';
    $('memoCount').textContent = '0/200';
    showError('');
  }

  function loadRowIntoForm(r) {
    editingRowId = r.id;
    $('orderForm').classList.add('editing');
    $('formTitle').textContent = '발주 내역 수정';
    $('formTitle').parentElement.classList.remove('hidden');
    $('companyField').classList.add('hidden');
    $('orderForm').classList.remove('hidden');
    $('addActions').classList.add('hidden');
    $('editActions').classList.remove('hidden');
    $('fDate').value = r.date;
    syncDateText();
    // 목록에 없는 값이면 직접 입력(기타)으로 보여줘요
    if (ORDERERS.includes(r.orderer)) $('fOrderer').value = r.orderer;
    else $('fOrderer').value = ETC;
    $('fOrdererEtc').value = ORDERERS.includes(r.orderer) ? '' : r.orderer;
    const knownItem = Object.prototype.hasOwnProperty.call(ITEMS, r.item);
    $('fItem').value = knownItem ? r.item : ETC;
    $('fItemEtc').value = knownItem ? '' : r.item;
    $('fSupplier').value = r.supplier || '';
    updateColorOptions();
    const knownColor = knownItem && ITEMS[r.item].includes(r.color);
    $('fColor').value = knownColor ? r.color : ETC;
    $('fColorEtc').value = knownColor ? '' : r.color;
    toggleEtc();
    $('fQty').value = r.qty;
    setUnit(UNITS.includes(unitLabel(r.unit)) ? unitLabel(r.unit) : UNITS[0]);
    $('fMemo').value = r.memo || '';
    $('memoCount').textContent = `${(r.memo || '').length}/200`;
    showError('');
    renderDetail();
    $('orderForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $('orderRows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const r = current().rows.find((x) => x.id === tr.dataset.id);
    if (!r) return;
    if (r.status === 'edited') return toast('이미 수정된 줄이에요. 아래 새 줄을 눌러 수정하세요');
    if (r.status === 'deleted') return toast('삭제된 줄이에요');
    loadRowIntoForm(r);
  });

  let busy = false;
  $('orderForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const data = readForm();
    if (!data) return;
    if (editingRowId) {
      const rowId = editingRowId;
      const r0 = current().rows.find((x) => x.id === rowId);
      const same = ['date', 'orderer', 'supplier', 'item', 'color', 'qty', 'unit', 'memo'].every((k) =>
        (k === 'unit' ? unitLabel(r0.unit) === data.unit : String(r0[k] ?? '') === String(data[k] ?? '')));
      if (same) return toast('바뀐 내용이 없어요');
      busy = true;
      const ok = await stillEditable(rowId).finally(() => { busy = false; });
      if (!ok) return;
      const c = current();
      const idx = c ? c.rows.findIndex((x) => x.id === rowId) : -1;
      if (idx < 0) return;
      const r = c.rows[idx];
      const now = Date.now();
      const newRow = { id: uid(), ...data, createdAt: now, editOf: r.id };
      r.status = 'edited';
      r.replacedBy = newRow.id;
      r.changedAt = now;
      c.rows.splice(idx + 1, 0, newRow); // 원래 줄 바로 아래에 새 줄
      c.updatedAt = now;
      persist();
      closeDetailEdit();
      toast('수정했어요. 원래 줄에는 빨간 줄이 그어져요');
    } else {
      const c = resolveCompanyWithNumber();
      c.rows.push({ id: uid(), ...data, createdAt: Date.now() });
      c.updatedAt = Date.now();
      persist();
      resetForm(false);
      fillCompanySelect(c.name); // 같은 상호와 번호로 이어서 입력할 수 있게 남겨둬요
      toast(`"${labelOf(c)}"에 발주했어요 (총 ${activeCount(c.rows)}건)`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  function closeDetailEdit() {
    resetForm(false);
    $('orderForm').classList.add('hidden');
    renderDetail();
  }

  $('cancelEditBtn').addEventListener('click', closeDetailEdit);

  $('deleteRowBtn').addEventListener('click', async () => {
    const ok = await confirmBox('이 줄을 삭제할까요?', '줄은 남아 있고 빨간 줄이 그어져 삭제 표시가 돼요.\n되돌릴 수 없어요.', '삭제', 'danger');
    if (!ok) return;
    const rowId = editingRowId;
    if (!(await stillEditable(rowId))) return;
    const c = current();
    const r = c && c.rows.find((x) => x.id === rowId);
    if (!r) return;
    r.status = 'deleted';
    r.changedAt = Date.now();
    c.updatedAt = Date.now();
    persist();
    closeDetailEdit();
    toast('삭제했어요');
  });

  /* ---------- PDF 변환 ---------- */
  /* ----- 카톡용 PNG -----
   * 카톡 미리보기에서 바로 읽히도록 폭을 좁히고 글씨를 크게 해요.
   * 모든 줄이 비어 있는 칸은 빼고, 모든 줄이 같은 값(일자·출고처·발주자)은 위쪽에 한 번만 써요.
   */
  // 줄을 바꿔도 되는 자리: 띄어쓰기, '/' 뒤, 전화번호 앞. 전화번호 자체는 한 덩어리로 둬요.
  function breakable(v, loose) {
    const phone = /0\d{1,2}-?\d{3,4}-?\d{4}/g;
    return esc(String(v)).replace(/\//g, '/<wbr>')
      .replace(phone, (m) => `<wbr><span class="${loose ? '' : 'nb'}">${m}</span>`);
  }

  function kakaoLayout(c) {
    const all = c.rows;
    const cols = [
      { key: 'date', label: '일자', val: (r) => shortDate(r.date), hoist: true, cls: 'nowrap' },
      { key: 'supplier', label: '출고처', val: (r) => r.supplier || '', hoist: true, text: true },
      { key: 'item', label: '품목', val: (r) => r.item || '', text: true },
      { key: 'color', label: '색상', val: (r) => r.color || '', text: true },
      { key: 'qty', label: '수량', val: (r) => `${r.qty} ${unitLabel(r.unit)}`, cls: 'nowrap' },
      { key: 'orderer', label: '발주자', val: (r) => r.orderer || '', hoist: true, cls: 'orderer nowrap' },
    ];
    const head = [];
    const sub = [];
    const shown = cols.filter((col) => {
      const vals = all.map(col.val);
      const anyTag = col.keepIf && all.some(col.keepIf);
      if (vals.every((v) => !v) && !anyTag) return false;           // 전부 비어 있으면 빼요
      if (col.hoist && all.length > 0 && vals.every((v) => v === vals[0])) { // 전부 같으면 위로
        head.push([col.label, vals[0]]);
        return false;
      }
      if (c.moved && c.moved.includes(col.key)) { sub.push(col); return false; } // 표가 너무 좁으면 줄 아래로
      return true;
    });
    return { shown, head, sub };
  }

  // 비고(와 수정/삭제 표시)는 줄 아래에 따로 한 줄로 써요. 다른 칸은 글자가 중간에 끊기지 않아요.
  function kakaoPageHtml(c, rows, pageNo, pageCount) {
    const { shown, head, sub } = kakaoLayout(c);
    const strike = (r) => (isStruck(r) ? '<i class="strike"></i>' : '');
    const memoRow = (r) => {
      const subs = sub.filter((col) => col.val(r)).map((col) => `<div class="sub-line"><b>${col.label}</b> ${breakable(col.val(r))}</div>`).join('');
      const memo = rowTag(r) + esc(r.memo || '');
      const html = subs + (memo ? `<div>${r.memo ? '<b>비고</b> ' : ''}${memo}</div>` : '');
      return html ? `<tr class="memo-row ${isStruck(r) ? 'pdf-struck' : ''}"><td colspan="${shown.length}">${html}${strike(r)}</td></tr>` : '';
    };
    return `
      <div class="pdf-page kakao ${c.measure || ''} ${c.colW ? 'fixed' : ''} name-s${c.nameLevel || 0}">
        <div class="pdf-head">
          <div class="pdf-title">${c.no ? `<div class="pdf-no">${esc(c.no)}</div>` : ''}<h1>${esc(c.name)}</h1></div>
          <div class="kakao-info">${head.map(([k, v]) => `<div><b>${esc(k)}</b><span>${breakable(v)}</span></div>`).join('')}<div><b>건수</b><span>${activeCount(c.rows)}건</span></div></div>
        </div>
        <table class="pdf-table">
          ${c.colW ? `<colgroup>${c.colW.map((w) => `<col style="width:${w}px">`).join('')}</colgroup>` : ''}
          <thead><tr>${shown.map((col) => `<th>${col.label}</th>`).join('')}</tr></thead>
          <tbody>${rows.map((r) => `
            <tr class="main-row ${isStruck(r) ? 'pdf-struck' : ''} ${(r.memo || rowTag(r) || sub.some((col) => col.val(r))) ? 'has-memo' : ''}">${shown.map((col) =>
              `<td class="${col.cls || ''}">${col.text ? breakable(col.val(r), c.loose) : esc(col.val(r))}${strike(r)}</td>`).join('')}
            </tr>${memoRow(r)}`).join('')}
          </tbody>
        </table>
        ${pageCount > 1 ? `<div class="pdf-foot">${pageNo} / ${pageCount}</div>` : '<div class="pdf-foot"></div>'}
      </div>`;
  }

  function pageHtml(c, rows, pageNo, pageCount) {
    if (c.mode === 'kakao') return kakaoPageHtml(c, rows, pageNo, pageCount);
    return `
      <div class="pdf-page">
        <div class="pdf-head">
          <div class="pdf-title">${c.no ? `<div class="pdf-no">${esc(c.no)}</div>` : ''}<h1>${esc(c.name)}</h1></div>
          <div class="sub">${c.range ? `기간 ${esc(c.range)}<br>` : ''}발주 내역 ${activeCount(c.rows)}건<br>출력일 ${esc(shortDate(todayKST()))}</div>
        </div>
        <table class="pdf-table">
          <colgroup><col style="width:12%"><col style="width:14%"><col style="width:14%"><col style="width:12%"><col style="width:11%"><col style="width:26%"><col style="width:11%"></colgroup>
          <thead><tr><th>일자</th><th>출고처</th><th>품목</th><th>색상</th><th>수량</th><th>비고</th><th>발주자</th></tr></thead>
          <tbody>${rows.map((r) => `
            <tr class="${isStruck(r) ? 'pdf-struck' : ''}">${[
              [esc(shortDate(r.date)), 'style="white-space:nowrap"'], // 출력물에는 시간 없이 일자만
              [esc(r.supplier || '')], [esc(r.item)], [esc(r.color)], [`${esc(r.qty)} ${esc(unitLabel(r.unit))}`],
              [rowTag(r) + esc(r.memo), 'class="memo"'], [esc(r.orderer)],
            ].map(([html, attr]) => `<td ${attr || ''}>${html}${isStruck(r) ? '<i class="strike"></i>' : ''}</td>`).join('')}
            </tr>`).join('')}
          </tbody>
        </table>
        ${pageCount > 1 ? `<div class="pdf-foot">${pageNo} / ${pageCount}</div>` : '<div class="pdf-foot"></div>'}
      </div>`;
  }

  /* 카톡 PNG 표 폭 맞추기 (어떤 내용이 와도 그림 밖으로 안 나가게, 글씨 크기는 그대로)
   * 1) 다 한 줄로 들어가면 그대로 써요.
   * 2) 넘치면 발주자 이름 글씨만 한 단계씩 줄여요 (24→20→17→14px).
   * 3) 그래도 넘치면 띄어쓰기·'/'·전화번호 앞에서만 줄을 바꾸고, 남는 폭은 긴 칸에 더 줘요.
   * 4) 그래도 안 되면 출고처를, 그다음엔 일자를 표에서 빼서 그 줄 아래(비고 자리)에 크게 써요.
   * 5) 마지막으로(띄어쓰기 없는 아주 긴 단어) 긴 칸 안에서 단어를 나눠요. 칸마다 최소 몇 글자 폭은 지켜요.
   */
  function kakaoFit(c, stage) {
    c.colW = null; c.loose = false; c.measure = ''; c.moved = [];
    stage.innerHTML = pageHtml(c, c.rows, 1, 1);
    const pg = stage.querySelector('.pdf-page'); const pcs = getComputedStyle(pg);
    const W = pg.clientWidth - parseFloat(pcs.paddingLeft) - parseFloat(pcs.paddingRight) - 2;
    const widths = (mode) => {
      c.measure = mode;
      stage.innerHTML = pageHtml(c, c.rows, 1, 1);
      c.measure = '';
      return [...stage.querySelector('.pdf-table thead tr').cells].map((th) => th.getBoundingClientRect().width);
    };
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    for (const moved of [[], ['supplier'], ['supplier', 'date']]) {
      c.moved = moved;
      if (!kakaoLayout(c).shown.length) return;
      let max;
      for (c.nameLevel = 0; c.nameLevel <= 3; c.nameLevel++) {
        max = widths('m-max');
        if (sum(max) <= W) return; // 한 줄로 다 들어가요
      }
      c.nameLevel = 3;
      const min = widths('m-min');
      if (sum(min) <= W) {
        const want = max.map((x, i) => Math.max(0, x - min[i]));
        const extra = W - sum(min); const tw = sum(want) || 1;
        c.colW = min.map((x, i) => Math.floor(x + Math.min(want[i], extra * want[i] / tw)));
        return;
      }
    }
    // 마지막 단계: 글자 칸(품목·색상 등)이 남는 폭을 나눠 가져요
    c.loose = true;
    const { shown } = kakaoLayout(c);
    const min = widths('m-min'); const max = widths('m-max');
    const isText = shown.map((col) => !!col.text);
    const fixedSum = sum(min.filter((_, i) => !isText[i]));
    const nText = isText.filter(Boolean).length;
    const room = Math.max(nText * 40, W - fixedSum);
    // 짧은 칸부터 통째로 들어가게 채워 주고(예: 카멜베이지), 남은 폭은 가장 긴 칸이 가져요
    const w = shown.map((_, i) => (isText[i] ? 0 : min[i]));
    let left = room;
    const order = shown.map((_, i) => i).filter((i) => isText[i]).sort((a, b) => max[a] - max[b]);
    order.forEach((i, k) => { const share = left / (order.length - k); w[i] = Math.min(max[i], share); left -= w[i]; });
    if (left > 0 && order.length) w[order[order.length - 1]] += left;
    c.colW = w.map((x) => Math.max(20, Math.floor(x)));
  }

  // 줄 높이를 재서 한 페이지에 들어갈 만큼씩 나눠요 (줄이 페이지 중간에 잘리지 않게)
  function paginate(c) {
    const stage = $('pdfStage');
    if (c.mode === 'kakao') {
      kakaoFit(c, stage);
    }
    stage.innerHTML = pageHtml(c, c.rows, 1, 1);
    const page = stage.querySelector('.pdf-page');
    const table = stage.querySelector('.pdf-table');
    // PDF는 A4 한 장 높이, 카톡용 PNG는 휴대폰 화면 두 장 정도 높이로 나눠요
    const pageInner = c.mode === 'kakao' ? 1500 - 60 : 1123 - 56 * 2;
    const headH = stage.querySelector('.pdf-head').offsetHeight + 18;
    const theadH = table.tHead.offsetHeight;
    const footH = stage.querySelector('.pdf-foot').offsetHeight + 4;
    const avail = pageInner - headH - theadH - footH;
    // 한 발주의 높이 = 그 줄 + (있으면) 바로 아래 비고 줄
    const trs = [...table.tBodies[0].rows];
    const heights = [];
    trs.forEach((tr) => {
      if (tr.classList.contains('memo-row')) heights[heights.length - 1] += tr.offsetHeight;
      else heights.push(tr.offsetHeight);
    });
    const pages = [];
    let cur = [], used = 0;
    c.rows.forEach((r, i) => {
      if (cur.length && used + heights[i] > avail) { pages.push(cur); cur = []; used = 0; }
      cur.push(r); used += heights[i];
    });
    if (cur.length) pages.push(cur);
    return pages;
  }

  // 표를 A4 크기 페이지 이미지(canvas)로 만들어요. PDF와 PNG가 같이 써요.
  async function renderPageCanvases(c) {
    const stage = $('pdfStage');
    try {
      const pages = paginate(c);
      const canvases = [];
      for (let i = 0; i < pages.length; i++) {
        stage.innerHTML = pageHtml(c, pages[i], i + 1, pages.length);
        canvases.push(await window.html2canvas(stage.firstElementChild, { scale: 2, backgroundColor: '#ffffff', logging: false }));
      }
      return canvases;
    } finally {
      stage.innerHTML = '';
    }
  }

  const baseFileName = (c) => `${c.name.replace(/[\\/:*?"<>|]/g, '_')}_발주내역_${todayKST()}`;
  const canvasToBlob = (cv, type, q) => new Promise((res) => cv.toBlob(res, type, q));

  async function runExport(btn, busyLabel, work) {
    const full = current();
    if (!full) return;
    const c = { no: full.no, name: full.name, rows: filteredRows(full), range: rangeText() };
    if (!c.rows.length) return toast('변환할 내역이 없어요');
    if (!window.jspdf || !window.html2canvas) return toast('변환 기능을 불러오는 중이에요. 잠시 후 다시 눌러주세요');
    const label = btn.textContent;
    $('exportBtn').disabled = $('pngBtn').disabled = true;
    btn.textContent = busyLabel;
    try {
      await work(c);
    } catch (err) {
      console.error(err);
      toast('변환하지 못했어요. 다시 시도해 주세요');
    } finally {
      $('exportBtn').disabled = $('pngBtn').disabled = false;
      btn.textContent = label;
    }
  }

  function exportPdf() {
    return runExport($('exportBtn'), 'PDF 만드는 중...', async (c) => {
      const canvases = await renderPageCanvases(c);
      const { jsPDF } = window.jspdf;
      // 페이지 높이를 내용 길이에 맞춰요 (가로는 A4 폭 210mm 그대로)
      const size = (cv) => {
        const h = Math.round((210 * cv.height / cv.width) * 100) / 100;
        return { h, format: [210, h], orientation: h >= 210 ? 'portrait' : 'landscape' };
      };
      const first = size(canvases[0]);
      const pdf = new jsPDF({ unit: 'mm', format: first.format, orientation: first.orientation, compress: true });
      canvases.forEach((cv, i) => {
        const sz = size(cv);
        if (i > 0) pdf.addPage(sz.format, sz.orientation);
        pdf.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, sz.h);
      });
      const name = baseFileName(c) + '.pdf';
      await saveFiles([new File([pdf.output('blob')], name, { type: 'application/pdf' })], 'PDF');
    });
  }

  function exportPng() {
    return runExport($('pngBtn'), 'PNG 만드는 중...', async (c0) => {
      const c = { ...c0, mode: 'kakao' };
      const canvases = await renderPageCanvases(c);
      const base = baseFileName(c);
      const files = [];
      for (let i = 0; i < canvases.length; i++) {
        const blob = await canvasToBlob(canvases[i], 'image/png');
        const name = canvases.length > 1 ? `${base}_${i + 1}.png` : `${base}.png`;
        files.push(new File([blob], name, { type: 'image/png' }));
      }
      await saveFiles(files, '이미지');
    });
  }

  // 아이폰: 공유 창으로 "파일에 저장", "이미지 저장"(사진), 카카오톡 등으로 보낼 수 있어요
  // 컴퓨터: 파일로 바로 내려받아요
  async function saveFiles(files, kind) {
    const isTouch = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isTouch && navigator.canShare && navigator.canShare({ files })) {
      try {
        await navigator.share({ files });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return; // 사용자가 공유 창을 닫음
        // 만드는 데 시간이 걸려 공유 창이 막히면, 버튼을 한 번 더 눌러 열어요
        const go = await modal({
          title: `${kind}가 준비됐어요`,
          text: files.length > 1 ? `${files.length}장이에요. 아래 버튼을 눌러 저장하거나 보내세요.` : '아래 버튼을 눌러 저장하거나 다른 앱으로 보내세요.',
          buttons: [{ label: '닫기', value: false }, { label: '저장/공유', cls: 'primary', value: true }],
        });
        if (!go) return;
        try { await navigator.share({ files }); return; }
        catch (e2) { if (e2 && e2.name === 'AbortError') return; }
      }
    }
    files.forEach((f, i) => setTimeout(() => {
      const url = URL.createObjectURL(f);
      const a = document.createElement('a');
      a.href = url; a.download = f.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }, i * 400));
    toast(`${kind}를 저장했어요`);
  }

  $('exportBtn').addEventListener('click', exportPdf);
  $('pngBtn').addEventListener('click', exportPng);

  /* ---------- 로그인 / 서버 동기화 ---------- */
  let loggedIn = false;
  let lastLoad = 0;

  Cloud.setErrorHandler((e) => {
    if (e && e.message === 'supplier-column-missing') return toast('출고처를 서버에 저장하려면 설정 SQL을 한 번 더 실행해야 해요 (나머지는 저장됐어요)');
    const auth = e && (e.status === 401 || /JWT|token/i.test(e.message || ''));
    toast(auth ? '로그인이 만료됐어요. 다시 로그인해 주세요' : '서버에 저장하지 못했어요. 인터넷 연결을 확인하세요 (잠시 뒤 자동으로 다시 저장해요)');
  });

  function showLogin(msg) {
    loggedIn = false;
    hideAll();
    $('tabBar').classList.add('hidden');
    $('loading').classList.add('hidden');
    $('login').classList.remove('hidden');
    $('loginError').textContent = msg || '';
    $('loginError').classList.toggle('hidden', !msg);
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    // 아이디만 쓰면 뒤에 @balju.app 을 붙여서 로그인해요 (이메일을 그대로 써도 돼요)
    const id = $('loginEmail').value.trim().toLowerCase();
    const email = id.includes('@') ? id : `${id}@${LOGIN_DOMAIN}`;
    const pw = $('loginPw').value;
    if (!id || !pw) return showLoginError('아이디와 비밀번호를 입력하세요');
    $('loginBtn').disabled = true;
    $('loginBtn').textContent = '로그인 중...';
    try {
      await Cloud.signIn(email, pw);
      $('loginPw').value = '';
      await startApp();
    } catch (err) {
      console.error(err);
      const m = (err && err.message) || '';
      showLoginError(/invalid login|credentials/i.test(m) ? '아이디 또는 비밀번호가 맞지 않아요'
        : /email not confirmed/i.test(m) ? '아직 확인되지 않은 계정이에요. 관리자에게 문의하세요'
        : /fetch|network/i.test(m) ? '인터넷 연결을 확인하세요' : '로그인하지 못했어요: ' + m);
    } finally {
      $('loginBtn').disabled = false;
      $('loginBtn').textContent = '로그인';
    }
  });
  function showLoginError(msg) {
    $('loginError').textContent = msg;
    $('loginError').classList.remove('hidden');
  }

  $('logoutBtn').addEventListener('click', async () => {
    const ok = await confirmBox('로그아웃할까요?', '다시 쓰려면 아이디와 비밀번호로 로그인해야 해요.', '로그아웃', 'danger');
    if (!ok) return;
    if (Cloud.hasPending()) await Cloud.waitIdle();
    await Cloud.signOut();
    db = { companies: [] };
    showLogin();
  });

  // 서버의 최신 데이터를 받아 지금 화면을 다시 그려요
  async function refresh(quiet) {
    if (!loggedIn) return;
    try {
      db = await Cloud.load();
      lastLoad = Date.now();
    } catch (e) {
      console.error(e);
      if (!quiet) toast('서버에서 최신 내역을 받아오지 못했어요');
      return false;
    }
    if (!$('detail').classList.contains('hidden')) {
      if (current()) { if (!editingRowId) renderDetail(); } else showTab('companies');
    } else if (!$('companies').classList.contains('hidden')) renderCompanies();
    else if (!$('calendar').classList.contains('hidden')) renderCalendar();
    else if (!$('entry').classList.contains('hidden')) fillCompanySelect();
    return true;
  }

  async function startApp() {
    loggedIn = true;
    $('login').classList.add('hidden');
    $('loading').classList.remove('hidden');
    $('loadingText').textContent = '발주 내역을 불러오는 중...';
    $('loadingRetry').classList.add('hidden');
    try {
      db = await Cloud.load();
      lastLoad = Date.now();
    } catch (e) {
      console.error(e);
      const m = (e && e.message) || '';
      $('loadingText').textContent = /relation|does not exist|schema cache/i.test(m)
        ? '서버에 발주 표가 아직 없어요. 설정 안내의 SQL을 먼저 실행해 주세요.'
        : '서버에서 내역을 불러오지 못했어요. 인터넷 연결을 확인하세요.';
      $('loadingRetry').classList.remove('hidden');
      return;
    }
    $('loading').classList.add('hidden');
    resetForm(true);
    showTab('entry');
    offerMigration();
  }
  $('loadingRetry').addEventListener('click', startApp);
  $('loadingLogout').addEventListener('click', async () => { await Cloud.signOut(); showLogin(); });

  // 앱으로 다시 돌아오면 다른 직원이 넣은 내역을 받아와요
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && loggedIn && Date.now() - lastLoad > 3000) refresh(true);
  });
  // 화면을 보고 있는 동안 1분마다 최신 내역을 받아와요 (입력·수정 중에는 쉬어요)
  setInterval(() => {
    if (loggedIn && document.visibilityState === 'visible' && !editingRowId && Date.now() - lastLoad > 55000) refresh(true);
  }, 60000);

  // 수정/삭제 전에 다른 직원이 이미 바꾼 줄인지 확인해요
  async function stillEditable(id) {
    try {
      const st = await Cloud.rowStatus(id);
      if (st === 'active') return true;
      toast(st === 'missing' ? '이 줄이 서버에 없어요. 최신 내역으로 새로고침할게요' : '다른 직원이 먼저 이 줄을 수정하거나 삭제했어요. 최신 내역으로 새로고침할게요');
    } catch (e) {
      console.error(e);
      toast('서버에 연결하지 못했어요. 인터넷 연결을 확인하세요');
      return false;
    }
    closeDetailEdit();
    await refresh(true);
    return false;
  }
  window.addEventListener('online', () => { if (loggedIn) Cloud.save(); });

  // 예전에 이 기기에만 저장한 내역을 서버로 옮겨요
  async function offerMigration() {
    if (localStorage.getItem(MIGRATED_KEY)) return;
    let old;
    try { old = JSON.parse(localStorage.getItem(OLD_KEY) || 'null'); } catch (e) { old = null; }
    if (!old || !Array.isArray(old.companies)) return;
    const count = old.companies.reduce((n, c) => n + (c.rows ? c.rows.length : 0), 0);
    if (!count) return;
    const go = await modal({
      title: '이 기기의 발주 내역 옮기기',
      text: `서버로 바꾸기 전에 이 기기에 저장한 발주 내역이 ${old.companies.length}개 상호, ${count}줄 있어요.\n서버로 옮겨서 다른 직원도 볼 수 있게 할까요?`,
      vertical: true,
      buttons: [
        { label: '서버로 옮기기', cls: 'primary', value: 'yes' },
        { label: '나중에', value: 'later' },
        { label: '옮기지 않기', value: 'no' },
      ],
    });
    if (go === 'no') { localStorage.setItem(MIGRATED_KEY, 'skipped'); return; }
    if (go !== 'yes') return;
    const have = new Set(db.companies.map((c) => c.id));
    old.companies.forEach((c) => {
      if (have.has(c.id)) return; // 이미 옮긴 상호는 건너뛰어요
      db.companies.push({ ...c, rows: Array.isArray(c.rows) ? c.rows : [] });
    });
    await Cloud.save();
    if (Cloud.hasPending()) return toast('옮기는 중 문제가 생겼어요. 인터넷 연결을 확인하고 앱을 다시 열어주세요');
    localStorage.setItem(MIGRATED_KEY, new Date().toISOString());
    await refresh(true);
    toast(`${count}줄을 서버로 옮겼어요`);
  }

  /* ---------- 시작 ---------- */
  setupStaticOptions();
  hideAll();
  $('tabBar').classList.add('hidden');
  Cloud.onSignedOut(() => { if (loggedIn) showLogin('로그인이 만료됐어요. 다시 로그인해 주세요'); });
  Cloud.session().then((sess) => (sess ? startApp() : showLogin())).catch(() => showLogin());

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
