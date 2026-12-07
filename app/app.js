'use strict';

(function () {
  window.ONDOMATE_VERSION = '1.1.0';
  const api = window.ondomate || null;
  const IS_DESKTOP = !!(api && api.isDesktop);
  const STORAGE_KEY = 'ondomate_local_v1';
  /* 웹(PWA)에서만 쓰는 노션 설정 — 이 브라우저에만 저장된다 */
  const NOTION_WEB_KEY = 'ondomate.notion.v1';
  const SYNC_CFG_KEY = 'ondomate.sync.v1';

  /* ── 서버 (공부메이트와 같은 Supabase 프로젝트) ──────────────────────
     여기 들어가는 것은 공개 키(anon/publishable) 뿐이다.
     노션 통합 시크릿 같은 개인 키는 절대 코드에 넣지 않는다. */
  const SYNC_URL = 'https://vvepmaiqhahiwyqlefow.supabase.co';
  const SYNC_KEY = 'sb_publishable_4R8yyKDUkFrqwtbTilHNCw_kc80HI4y';
  const NOTION_PROXY_URL = `${SYNC_URL}/functions/v1/ondomate-notion-proxy`;
  const SYNC_PUSH_DELAY = 2000;        // 손이 멈춘 뒤 2초
  const SYNC_PULL_MS = 10000;          // 10초마다 내려받기
  const SYNC_MIN_CODE = 4;
  const SYNC_NEW_MIN = 8;
  const INSTALL_HIDE_KEY = 'ondomate.install.hide';
  const UPDATE_MS = 5 * 60 * 1000;     // 5분마다 새 화면 확인

  const EMOTIONS = [
    { name: '평온', emoji: '🌿' },
    { name: '기쁨', emoji: '☀️' },
    { name: '감사', emoji: '💛' },
    { name: '희망', emoji: '🌱' },
    { name: '슬픔', emoji: '🌧️' },
    { name: '불안', emoji: '🫧' },
    { name: '무기력', emoji: '🪫' },
    { name: '혼란', emoji: '🌫️' },
    { name: '분노', emoji: '🔥' }
  ];

  const ROUTINES = [
    '충분한 수면',
    '먹고싶은거 먹기',
    '명상',
    '운동',
    '자연 산책',
    '음악 감상',
    '독서',
    '일기 쓰기',
    '저널링',
    '목욕/스파',
    '취미 활동'
  ];

  /* 설정을 비워 두어도 지민 님의 '🌡️ 나의 온도 기록장'에 바로 쌓이도록 기본값을 둔다 (v1.0.4) */
  const DEFAULT_PAGE_ID = '42eda987-170a-81a4-bfc0-e462ac7d5510';
  /* v1.0.5 — 구버전 데이터베이스 ID가 설정 파일에 남아 있으면 새 페이지 ID로 보여 준다 */
  const LEGACY_PAGE_IDS = ['290da987-170a-804d-b2c0-ff47fe909418'];
  function cleanId(raw) {
    const v = String(raw || '').trim();
    const fromUrl = v.match(/([0-9a-fA-F]{32})(?:[?#/]|$)/);
    const hex = fromUrl ? fromUrl[1] : v.replace(/[^a-fA-F0-9]/g, '');
    if (hex.length !== 32) return v;
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  function pageIdForInput(raw) {
    const id = cleanId(raw);
    return (!id || LEGACY_PAGE_IDS.includes(id)) ? DEFAULT_PAGE_ID : raw;
  }

  const state = {
    temp: 6,
    emotions: [],          // v1.0.7 — 마음 상태도 여러 개 고를 수 있다 (고른 순서대로)
    routines: [],
    title: '',
    memo: '',
    theme: 'light',
    history: [],
    notionConnected: false,
    notionTitle: '',
    todayAt: 0,            // v1.1.0 — '오늘 기록'을 마지막으로 손댄 시각 (기기 간 동기화용)
    themeAt: 0,
    updatedAt: 0
  };

  function todayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function todayLabel() {
    const d = new Date();
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return `${d.getMonth() + 1}/${d.getDate()}(${days[d.getDay()]})`;
  }

  function tempQuote(temp) {
    const t = Number(temp);
    if (t <= 2) return '마음이 많이 차갑네. 오늘은 무리하지 말고 쉬어가자.';
    if (t <= 4) return '조금 서늘한 하루야. 따뜻한 물 한 잔 마시고 숨 돌리자.';
    if (t <= 6) return '적당히 잔잔한 하루야. 오늘도 여기까지 잘 버텼어.';
    if (t <= 8) return '마음이 꽤 포근하네! 이 온도를 잠깐이라도 기억해 두자.';
    return '오늘은 마음이 아주 따뜻하다! 좋은 기운을 그대로 기록해 볼까?';
  }

  function $(id) {
    return document.getElementById(id);
  }

  function showFeedback(el, ok, msg) {
    if (!el) return;
    el.textContent = msg;
    el.className = `feedback-msg ${ok ? 'ok' : 'err'}`;
    el.classList.remove('hidden');
  }

  function hideFeedback(el) {
    if (el) el.classList.add('hidden');
  }

  /* 토스트 — 화면 아래에 잠깐 떴다 사라진다 */
  let toastTimer = 0;
  function toast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  function applyTheme(theme) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    document.body.classList.toggle('theme-dark', state.theme === 'dark');
    document.body.classList.toggle('theme-light', state.theme !== 'dark');
    const toggle = $('toggle-theme');
    if (toggle) toggle.checked = state.theme === 'dark';
  }

  /* 노션·기록 목록에는 '기쁨, 감사' 처럼 이어 붙인 글자로 넘긴다 (예전 emotion 칸과 호환) */
  function emotionText() {
    return state.emotions.join(', ');
  }

  function snapshot() {
    return {
      v: 1,
      temp: state.temp,
      emotions: state.emotions.slice(),
      routines: state.routines.slice(),
      title: state.title,
      memo: state.memo,
      theme: state.theme,
      history: state.history.slice(0, 50),
      lastDate: todayStr(),
      todayAt: state.todayAt,
      themeAt: state.themeAt,
      updatedAt: state.updatedAt
    };
  }

  function persistLocal() {
    const payload = {
      temp: state.temp,
      emotions: state.emotions,
      emotion: emotionText(),
      routines: state.routines,
      title: state.title,
      memo: state.memo,
      theme: state.theme,
      history: state.history.slice(0, 50),
      lastDate: todayStr(),
      todayAt: state.todayAt,
      themeAt: state.themeAt,
      updatedAt: state.updatedAt
    };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(payload)); } catch {}
    if (api && api.save) api.save(payload);
    scheduleSyncPush();
  }

  /* 오늘 기록을 손댈 때마다 '지금 손댔다' 도장을 찍는다 */
  function touchToday() {
    const now = Date.now();
    state.todayAt = now;
    state.updatedAt = Math.max(state.updatedAt || 0, now);
  }

  function renderHero() {
    $('temp-display').textContent = `${state.temp}° / 10°`;
    $('temp-quote').textContent = tempQuote(state.temp);
    $('temp-slider').value = String(state.temp);
    $('mini-temp').textContent = `${state.temp}°`;

    /* 접은 캡슐에는 처음 고른 마음의 이모지 */
    const found = EMOTIONS.find((e) => e.name === state.emotions[0]);
    $('mini-emoji').textContent = found ? found.emoji : '🌡️';
  }

  function renderEmotions() {
    const wrap = $('emotion-chips');
    wrap.innerHTML = '';
    EMOTIONS.forEach((item) => {
      const selected = state.emotions.includes(item.name);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chip${selected ? ' selected' : ''}`;
      btn.textContent = `${item.emoji} ${item.name}`;
      btn.addEventListener('click', () => {
        state.emotions = selected
          ? state.emotions.filter((n) => n !== item.name)
          : [...state.emotions, item.name];
        touchToday();
        renderEmotions();
        renderHero();
        persistLocal();
      });
      wrap.appendChild(btn);
    });
    $('selected-emotion-label').textContent = state.emotions.length ? emotionText() : '선택 안 함';
  }

  function renderRoutines() {
    const wrap = $('routine-chips');
    wrap.innerHTML = '';
    ROUTINES.forEach((name) => {
      const selected = state.routines.includes(name);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chip${selected ? ' selected' : ''}`;
      btn.textContent = selected ? `✓ ${name}` : name;
      btn.addEventListener('click', () => {
        if (selected) {
          state.routines = state.routines.filter((r) => r !== name);
        } else {
          state.routines = [...state.routines, name];
        }
        touchToday();
        renderRoutines();
        persistLocal();
      });
      wrap.appendChild(btn);
    });
    $('routine-count-label').textContent = `${state.routines.length}개 체크`;
  }

  function renderNotionStatus() {
    const pill = $('notion-status-pill');
    if (state.notionConnected) {
      pill.textContent = state.notionTitle ? `✓ ${state.notionTitle}` : '✓ 노션 연결됨';
      pill.className = 'status-pill connected';
    } else {
      pill.textContent = '노션 미연결';
      pill.className = 'status-pill disconnected';
    }
  }

  function renderHistory() {
    const list = $('history-list');
    $('history-count').textContent = `${state.history.length}건`;
    if (!state.history.length) {
      list.innerHTML = '<p class="empty-history">아직 남긴 기록이 없어요. 오늘 온도를 첫 번째로 기록해 볼까요?</p>';
      return;
    }
    list.innerHTML = '';
    state.history.slice(0, 5).forEach((item) => {
      const div = document.createElement('div');
      div.className = 'history-item';

      const top = document.createElement('div');
      top.className = 'history-top';
      const left = document.createElement('span');
      left.textContent = item.title
        ? `${item.date} · ${item.title} (${item.temp}°)`
        : `${item.date} · ${item.emotion || '온도 기록'} (${item.temp}°)`;
      const right = document.createElement('span');
      right.textContent = item.synced ? '노션 ✓' : '로컬';
      top.appendChild(left);
      top.appendChild(right);
      div.appendChild(top);

      if (item.memo) {
        const memo = document.createElement('div');
        memo.className = 'history-memo';
        memo.textContent = item.memo;
        div.appendChild(memo);
      }
      list.appendChild(div);
    });
  }

  function setCollapsedUI(isCollapsed) {
    $('mini-view').classList.toggle('hidden', !isCollapsed);
    $('main-view').classList.toggle('hidden', isCollapsed);
  }

  function openSettings(open) {
    $('home-panel').classList.toggle('hidden', open);
    $('settings-panel').classList.toggle('hidden', !open);
    if (open) renderSync();
  }

  /* ─────────────── 노션 (PC: IPC · 웹: Edge Function 릴레이) ─────────────── */

  async function loadNotionConfig() {
    if (api && api.loadNotionConfig) return (await api.loadNotionConfig()) || {};
    try { return JSON.parse(localStorage.getItem(NOTION_WEB_KEY) || 'null') || {}; } catch { return {}; }
  }

  async function saveNotionConfig(cfg) {
    if (api && api.saveNotionConfig) return await api.saveNotionConfig(cfg);
    try { localStorage.setItem(NOTION_WEB_KEY, JSON.stringify(cfg)); } catch {}
    return cfg;
  }

  /* 브라우저는 api.notion.com 을 직접 부를 수 없어(CORS) 릴레이 함수를 거친다.
     토큰은 그 요청에만 실려 가고 서버에 남지 않는다. */
  async function notionProxy(action, payload) {
    try {
      const res = await fetch(NOTION_PROXY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': SYNC_KEY,
          'Authorization': `Bearer ${SYNC_KEY}`
        },
        body: JSON.stringify({ action, ...payload })
      });
      const data = await res.json().catch(() => null);
      if (!data) return { ok: false, error: `노션 연결에 실패했어요 (HTTP ${res.status})` };
      return data;
    } catch (err) {
      return { ok: false, error: '네트워크 연결을 확인해 주세요.' };
    }
  }

  async function testNotion(cfg) {
    if (api && api.testNotion) return await api.testNotion(cfg);
    return await notionProxy('test', { token: cfg.token, pageId: cfg.pageId });
  }

  async function appendNotionEntry(entry, token, pageId) {
    if (api && api.saveNotionEntry) return await api.saveNotionEntry(entry);
    return await notionProxy('append', { token, pageId, entry });
  }

  /* ─────────────── 기기 간 자동 동기화 (v1.1.0) ─────────────── */

  const syncCfg = { code: '', lastOkAt: 0 };
  let syncState = 'off';
  let syncBusy = false;
  let syncPulling = false;
  let syncPushTimer = 0;
  let syncPullTimer = 0;

  function syncOn() {
    return syncCfg.code.length >= SYNC_MIN_CODE;
  }

  function normSyncCode(v) {
    return String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, '-').slice(0, 64);
  }

  /* Supabase RPC — 공개 키(apikey) + 코드. 코드를 아는 기기만 자기 줄을 읽고 쓴다. */
  async function rpc(fn, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(`${SYNC_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: {
          'apikey': SYNC_KEY,
          'Authorization': `Bearer ${SYNC_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    } finally {
      clearTimeout(timer);
    }
  }

  function loadSyncCfg() {
    try {
      const raw = localStorage.getItem(SYNC_CFG_KEY);
      if (!raw) return;
      const o = JSON.parse(raw) || {};
      if (typeof o.code === 'string') syncCfg.code = normSyncCode(o.code);
      if (Number.isFinite(Number(o.lastOkAt))) syncCfg.lastOkAt = Number(o.lastOkAt);
    } catch {}
    syncState = syncOn() ? 'idle' : 'off';
  }

  function saveSyncCfg() {
    try {
      localStorage.setItem(SYNC_CFG_KEY, JSON.stringify({ code: syncCfg.code, lastOkAt: syncCfg.lastOkAt }));
    } catch {}
    /* PC 앱: 내장 화면(file://)과 웹 화면(https)이 같은 코드를 보도록 앱 데이터 폴더에도 적는다 */
    try {
      if (api && api.saveSync) api.saveSync({ code: syncCfg.code, lastOkAt: syncCfg.lastOkAt });
    } catch {}
  }

  /* PC 앱의 공용 동기화 코드 파일을 읽어 이 화면에 맞춘다 */
  async function loadDesktopSyncCfg() {
    if (!(api && api.loadSync)) return;
    let f = null;
    try { f = await api.loadSync(); } catch { f = null; }
    if (f && typeof f.code === 'string') {
      const code = normSyncCode(f.code);
      if (code !== syncCfg.code) {
        syncCfg.code = code;
        syncCfg.lastOkAt = Math.max(Number(f.lastOkAt) || 0, code ? syncCfg.lastOkAt : 0);
        try { localStorage.setItem(SYNC_CFG_KEY, JSON.stringify({ code: syncCfg.code, lastOkAt: syncCfg.lastOkAt })); } catch {}
      }
    } else if (syncCfg.code) {
      saveSyncCfg();
    }
    syncState = syncOn() ? 'idle' : 'off';
  }

  function hasSnapshot(s) {
    if (!s || typeof s !== 'object') return false;
    if (Number(s.todayAt) > 0 || Number(s.themeAt) > 0 || Number(s.updatedAt) > 0) return true;
    return Array.isArray(s.history) && s.history.length > 0;
  }

  function historyKey(item) {
    if (!item) return '';
    if (item.id) return 'id:' + item.id;
    return [item.date, item.temp, item.title || '', (item.memo || '').slice(0, 40)].join('|');
  }

  function unionHistory(a, b) {
    const map = new Map();
    [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])].forEach((item) => {
      if (!item || !item.date) return;
      const key = historyKey(item);
      const prev = map.get(key);
      if (!prev || (Number(item.createdAt) || 0) >= (Number(prev.createdAt) || 0)) map.set(key, item);
    });
    return [...map.values()]
      .sort((x, y) => (Number(y.createdAt) || 0) - (Number(x.createdAt) || 0) || String(y.date).localeCompare(String(x.date)))
      .slice(0, 50);
  }

  /* 두 기기 자료를 합친다 — 기록 목록은 합집합, 오늘 기록·테마는 더 나중에 손댄 쪽 */
  function mergeSnapshots(local, remote) {
    const out = Object.assign({}, local || {});
    if (!remote) return out;
    out.history = unionHistory(local && local.history, remote.history);
    const lt = Number(local && local.todayAt) || 0;
    const rt = Number(remote.todayAt) || 0;
    if (rt > lt) {
      out.temp = remote.temp;
      out.emotions = Array.isArray(remote.emotions) ? remote.emotions : [];
      out.routines = Array.isArray(remote.routines) ? remote.routines : [];
      out.title = remote.title || '';
      out.memo = remote.memo || '';
      out.todayAt = rt;
      out.lastDate = remote.lastDate || out.lastDate;
    }
    const lth = Number(local && local.themeAt) || 0;
    const rth = Number(remote.themeAt) || 0;
    if (rth > lth) {
      out.theme = remote.theme === 'dark' ? 'dark' : 'light';
      out.themeAt = rth;
    }
    out.updatedAt = Math.max(Number(local && local.updatedAt) || 0, Number(remote.updatedAt) || 0);
    return out;
  }

  function applySnapshot(s) {
    if (!s) return;
    if (typeof s.temp === 'number') state.temp = Math.min(10, Math.max(1, Math.round(s.temp)));
    const names = EMOTIONS.map((e) => e.name);
    if (Array.isArray(s.emotions)) state.emotions = s.emotions.filter((n) => names.includes(n));
    if (Array.isArray(s.routines)) state.routines = s.routines.filter((r) => typeof r === 'string');
    if (typeof s.title === 'string' && document.activeElement !== $('title-input')) {
      state.title = s.title;
      $('title-input').value = s.title;
    }
    if (typeof s.memo === 'string' && document.activeElement !== $('memo-input')) {
      state.memo = s.memo;
      $('memo-input').value = s.memo;
    }
    if (s.theme) applyTheme(s.theme);
    if (Array.isArray(s.history)) state.history = s.history.slice(0, 50);
    if (Number(s.todayAt)) state.todayAt = Number(s.todayAt);
    if (Number(s.themeAt)) state.themeAt = Number(s.themeAt);
    if (Number(s.updatedAt)) state.updatedAt = Number(s.updatedAt);
    renderHero();
    renderEmotions();
    renderRoutines();
    renderHistory();
  }

  async function syncPush(opts) {
    if (!syncOn() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return false;
    if (syncBusy && !(opts && opts.force)) return false;
    syncBusy = true;
    setSyncState('syncing');
    try {
      /* 올리기 전에 클라우드를 한 번 읽어 다른 기기 것이 있으면 합친다 */
      if (!(opts && opts.noMerge)) {
        try {
          const remote = await rpc('ondomate_pull', { p_code: syncCfg.code });
          if (remote && hasSnapshot(remote)) {
            const merged = mergeSnapshots(snapshot(), remote);
            const before = JSON.stringify(snapshot());
            const after = JSON.stringify(merged);
            if (before !== after) {
              applySnapshot(merged);
              try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.assign(merged, { emotion: (merged.emotions || []).join(', ') }))); } catch {}
              if (api && api.save) api.save(merged);
            }
            state.updatedAt = Math.max(state.updatedAt || 0, Number(remote.updatedAt) || 0);
          }
        } catch { /* 합치기 확인만 실패 — 올리기는 그대로 진행 */ }
      }
      const now = Date.now();
      state.updatedAt = Math.max(state.updatedAt || 0, now);
      const body = snapshot();
      await rpc('ondomate_push', { p_code: syncCfg.code, p_data: body, p_updated_at: body.updatedAt });
      syncCfg.lastOkAt = Date.now();
      saveSyncCfg();
      setSyncState('ok');
      return true;
    } catch {
      setSyncState('error');
      return false;
    } finally {
      syncBusy = false;
    }
  }

  /* 내려받기 → 더 새롭거나 이 기기가 비었으면 반영, 클라우드가 비면 이 기기 것을 올린다 */
  async function syncPull(opts) {
    if (!syncOn() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 'none';
    if (syncPulling) return 'none';
    if (syncBusy && !(opts && opts.force)) return 'none';
    syncPulling = true;
    let out = 'none';
    try {
      setSyncState('syncing');
      const remote = await rpc('ondomate_pull', { p_code: syncCfg.code });
      syncCfg.lastOkAt = Date.now();
      saveSyncCfg();
      const mine = snapshot();
      if (remote && !hasSnapshot(remote) && hasSnapshot(mine)) {
        await syncPush({ force: true, noMerge: true });
        out = 'pushed';
      } else if (remote && hasSnapshot(remote)) {
        const merged = mergeSnapshots(mine, remote);
        if (JSON.stringify(merged) !== JSON.stringify(mine)) {
          applySnapshot(merged);
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.assign(merged, { emotion: (merged.emotions || []).join(', ') }))); } catch {}
          if (api && api.save) api.save(merged);
          out = 'adopted';
        }
      } else if (!remote && hasSnapshot(mine)) {
        await syncPush({ force: true, noMerge: true });
        out = 'pushed';
      }
      setSyncState('ok');
    } catch {
      setSyncState('error');
    } finally {
      syncPulling = false;
    }
    return out;
  }

  function scheduleSyncPush() {
    if (!syncOn() || syncPushTimer) return;
    syncPushTimer = setTimeout(() => {
      syncPushTimer = 0;
      syncPush();
    }, SYNC_PUSH_DELAY);
  }

  function startSyncLoops() {
    if (syncPullTimer) return;
    syncPullTimer = setInterval(() => {
      if (document.visibilityState === 'visible') syncPull();
    }, SYNC_PULL_MS);
  }

  function setSyncState(st) {
    syncState = st;
    renderSync();
  }

  function agoText(ms) {
    if (!ms) return '';
    const d = Math.max(0, Date.now() - Number(ms));
    if (d < 20000) return '방금 동기화됨';
    if (d < 60000) return Math.round(d / 1000) + '초 전 동기화';
    if (d < 3600000) return Math.round(d / 60000) + '분 전 동기화';
    if (d < 86400000) return Math.round(d / 3600000) + '시간 전 동기화';
    return Math.round(d / 86400000) + '일 전 동기화';
  }

  function renderSync() {
    const badge = $('sync-badge');
    if (!badge) return;
    const on = syncOn();
    let text = '미연결';
    let cls = 'disconnected';
    if (on) {
      if (syncState === 'syncing') { text = '동기화 중…'; cls = 'disconnected'; }
      else if (syncState === 'error') { text = '연결 안 됨'; cls = 'disconnected'; }
      else { text = '연결됨'; cls = 'connected'; }
    }
    badge.textContent = text;
    badge.className = `status-pill ${cls}`;

    const input = $('sync-code');
    if (input && document.activeElement !== input) input.value = syncCfg.code;

    const when = $('sync-when');
    if (when) {
      if (!on) when.textContent = '';
      else if (syncState === 'syncing') when.textContent = '잠시만요…';
      else if (syncState === 'error') when.textContent = '네트워크를 확인해 주세요.';
      else when.textContent = syncCfg.lastOkAt ? agoText(syncCfg.lastOkAt) : '기다리는 중';
    }
    const nowBtn = $('btn-sync-now');
    if (nowBtn) nowBtn.disabled = !on;
    const offBtn = $('btn-sync-off');
    if (offBtn) offBtn.disabled = !on;
    const copyBtn = $('btn-sync-copy');
    if (copyBtn) copyBtn.disabled = !on;
    const hint = $('sync-hint');
    if (hint) {
      hint.textContent = on
        ? '코드는 이 기기에만 저장돼요. 폰·패드·PC에서 같은 코드를 넣으면 10초 안에 서로 맞춰져요.'
        : '폰·패드·PC에 같은 코드를 넣으면 서로 맞춰져요. 코드는 이 기기에만 저장돼요.';
    }
  }

  /* 사람마다 다른 코드 — 헷갈리는 글자(0·o·1·l·i)를 뺀 31자에서 12자 */
  function makeSyncCode() {
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    let s = '';
    try {
      const buf = new Uint32Array(12);
      crypto.getRandomValues(buf);
      s = [...buf].map((v) => alphabet[v % alphabet.length]).join('');
    } catch {
      for (let i = 0; i < 12; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    return `om-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
  }

  /* 화면·설명서에 예시로 나온 코드, 짧은 코드는 남과 겹칠 수 있다 */
  const PUBLIC_EXAMPLE_CODES = ['jimin-0809', 'test', 'test1234', 'abcd1234', 'ondomate', '온도메이트'];
  function isWeakSyncCode(code) {
    const c = normSyncCode(code);
    if (!c) return false;
    if (PUBLIC_EXAMPLE_CODES.includes(c)) return true;
    if (c.length < SYNC_NEW_MIN) return true;
    if (/^\d+$/.test(c) && c.length < 12) return true;
    if (/^(.)\1+$/.test(c.replace(/-/g, ''))) return true;
    return false;
  }

  function setSyncPlaceholder() {
    const input = $('sync-code');
    if (input) input.placeholder = `예: ${makeSyncCode()}`;
  }

  function randomSyncCode() {
    const code = makeSyncCode();
    if ($('sync-code')) { $('sync-code').value = code; $('sync-code').focus(); }
    toast('나만의 코드를 만들었어요 · [연결]을 누르면 시작해요');
    return code;
  }

  async function connectSync() {
    const code = normSyncCode($('sync-code') ? $('sync-code').value : '');
    const fb = $('sync-feedback');
    if (code.length < SYNC_MIN_CODE) {
      showFeedback(fb, false, `동기화 코드를 ${SYNC_NEW_MIN}글자 이상으로 정해 주세요.`);
      if ($('sync-code')) $('sync-code').focus();
      return;
    }
    if (code !== syncCfg.code && isWeakSyncCode(code) &&
        !confirm('이 코드는 짧거나 예전에 화면에 예시로 나왔던 코드라 다른 사람과 겹칠 수 있어요.\n같은 코드를 넣은 사람은 내 기록을 보고 고칠 수 있어요.\n\n그래도 이 코드로 연결할까요?\n(연결한 뒤 [랜덤]으로 나만의 새 코드를 만들어 쓰면 안전해요)')) {
      return;
    }
    syncCfg.code = code;
    syncCfg.lastOkAt = 0;
    saveSyncCfg();
    startSyncLoops();
    syncState = 'syncing';
    renderSync();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      showFeedback(fb, false, '오프라인이에요 · 연결되면 자동으로 맞춰져요.');
      setSyncState('error');
      return;
    }
    const r = await syncPull({ force: true });
    if (r === 'none') {
      const ok = await syncPush({ force: true });
      showFeedback(fb, ok, ok ? '이 기기 기록을 올렸어요 · 다른 기기에 같은 코드를 넣어 보세요' : '연결하지 못했어요 · 잠시 뒤 다시 해 주세요');
    } else if (r === 'pushed') {
      showFeedback(fb, true, '이 기기 기록을 올렸어요 · 다른 기기에 같은 코드를 넣어 보세요');
    } else if (r === 'adopted') {
      showFeedback(fb, true, '연결됐어요 · 다른 기기의 기록을 받았어요');
    } else {
      showFeedback(fb, true, '연결됐어요 · 이제 자동으로 맞춰져요');
    }
    renderSync();
  }

  function disconnectSync() {
    const fb = $('sync-feedback');
    if (!syncOn()) { showFeedback(fb, false, '아직 연결된 동기화가 없어요.'); return; }
    if (!confirm('기기 간 동기화를 끊을까요?\\n(이 기기의 기록은 그대로 남고, 클라우드 저장본은 지우지 않아요)')) return;
    syncCfg.code = '';
    syncCfg.lastOkAt = 0;
    saveSyncCfg();
    clearTimeout(syncPushTimer); syncPushTimer = 0;
    if ($('sync-code')) $('sync-code').value = '';
    hideFeedback(fb);
    setSyncState('off');
    toast('기기 간 동기화를 끊었어요 · 기록은 이 기기에 그대로 있어요');
  }

  async function copySyncCode() {
    if (!syncOn()) return;
    try {
      await navigator.clipboard.writeText(syncCfg.code);
      toast('동기화 코드를 복사했어요');
    } catch {
      toast(`코드: ${syncCfg.code}`);
    }
  }

  /* ─────────────── 앱 설치(PWA) · 새 버전 확인 ─────────────── */

  let installEvt = null;
  const inStandalone = () => {
    try {
      if (IS_DESKTOP) return true;
      if (window.matchMedia('(display-mode: standalone)').matches) return true;
      if (window.navigator.standalone === true) return true;
    } catch {}
    return false;
  };

  function installHidden() {
    try { return localStorage.getItem(INSTALL_HIDE_KEY) === '1'; } catch { return false; }
  }

  function renderInstall() {
    const banner = $('install-banner');
    if (!banner) return;
    let touch = false;
    try { touch = window.matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent); } catch {}
    const can = !IS_DESKTOP && touch && !inStandalone() && !installHidden();
    banner.classList.toggle('hidden', !can);
    document.body.classList.toggle('has-install-banner', can);
    const hint = $('install-hint');
    if (hint) {
      hint.textContent = installEvt
        ? '아래 버튼을 누르면 홈 화면에 앱처럼 설치돼요.'
        : '브라우저 메뉴(⋮) → "앱 설치" 또는 "홈 화면에 추가"를 누르면 앱처럼 열려요.';
    }
  }

  async function doInstall() {
    if (installEvt) {
      try {
        installEvt.prompt();
        const choice = await installEvt.userChoice;
        installEvt = null;
        if (choice && choice.outcome === 'accepted') {
          toast('홈 화면에 설치했어요');
          renderInstall();
          return;
        }
      } catch {}
    }
    const ua = String(navigator.userAgent || '');
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const msg = isIOS
      ? 'Safari 공유(□↑) → "홈 화면에 추가"를 누르면 앱처럼 열려요.'
      : (installEvt ? '설치 창을 여는 중이에요…' : '브라우저 메뉴(⋮) → "앱 설치"를 누르면 앱처럼 열려요.');
    toast(msg);
  }

  function setupPWA() {
    if (IS_DESKTOP) return;

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      installEvt = e;
      renderInstall();
    });
    window.addEventListener('appinstalled', () => {
      installEvt = null;
      try { localStorage.setItem(INSTALL_HIDE_KEY, '1'); } catch {}
      renderInstall();
      toast('홈 화면에 설치했어요');
    });

    /* 서비스 워커 — 오프라인에서도 열리고, 새 버전은 다음 새로고침에 반영 */
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    renderInstall();
    checkAppUpdate();
    setInterval(checkAppUpdate, UPDATE_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkAppUpdate();
    });
    $('update-chip') && $('update-chip').addEventListener('click', () => {
      location.href = `./index.html?v=${Date.now()}`;
    });
  }

  /* 웹에 더 새 버전이 올라왔는지 5분마다 확인 (PC 앱은 main.js 가 따로 확인한다) */
  let updateChecking = false;
  async function checkAppUpdate() {
    if (IS_DESKTOP || updateChecking || !location.protocol.startsWith('http')) return;
    updateChecking = true;
    try {
      const res = await fetch(`./index.html?ts=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const html = await res.text();
      const m = html.match(/data-app-version="([0-9]+(?:\.[0-9]+)*)"/);
      if (!m) return;
      if (compareVersion(m[1], window.ONDOMATE_VERSION) > 0) {
        const chip = $('update-chip');
        if (chip) {
          chip.textContent = `새 버전 v${m[1]} 이 있어요 · 눌러서 새로고침`;
          chip.classList.remove('hidden');
        }
      }
    } catch {} finally {
      updateChecking = false;
    }
  }

  function compareVersion(a, b) {
    const pa = String(a || '').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '').split('.').map((n) => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  /* ─────────────── 시작 ─────────────── */

  async function init() {
    document.body.classList.toggle('is-desktop', IS_DESKTOP);
    document.body.classList.toggle('is-web', !IS_DESKTOP);
    $('today-date-label').textContent = todayLabel();

    let saved = null;
    if (api && api.load) {
      saved = await api.load();
    }
    if (!saved) {
      try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch {}
    }

    if (saved) {
      if (typeof saved.temp === 'number') state.temp = saved.temp;
      if (saved.theme) applyTheme(saved.theme);
      if (Array.isArray(saved.history)) state.history = saved.history;
      /* 예전(한 개만 고르던) 기록은 emotion 글자 하나 → 배열로 옮긴다 */
      const names = EMOTIONS.map((e) => e.name);
      if (Array.isArray(saved.emotions)) {
        state.emotions = saved.emotions.filter((n) => names.includes(n));
      } else if (saved.emotion) {
        state.emotions = String(saved.emotion).split(/,\s*/).filter((n) => names.includes(n));
      }
      if (saved.lastDate === todayStr()) {
        state.routines = Array.isArray(saved.routines) ? saved.routines : [];
        state.title = saved.title || '';
        state.memo = saved.memo || '';
      }
      /* v1.1.0 이전 기록에는 시각 도장이 없다 — 아주 오래된 것으로 두고 동기화한다 */
      state.todayAt = Number(saved.todayAt) || 1;
      state.themeAt = Number(saved.themeAt) || 1;
      state.updatedAt = Number(saved.updatedAt) || 0;
    }

    $('title-input').value = state.title;
    $('memo-input').value = state.memo;

    const cfg = await loadNotionConfig();
    $('input-notion-token').value = cfg.token || '';
    $('input-notion-db').value = pageIdForInput(cfg.pageUrl || cfg.pageId || DEFAULT_PAGE_ID);
    state.notionConnected = !!(cfg.token && cfg.token.trim());
    state.notionTitle = cfg.connectedTitle || '🌡️ 나의 온도 기록장';

    if (api) {
      const pinned = await api.isPinned();
      $('btn-pin').classList.toggle('active', !!pinned);

      const collapsed = await api.isCollapsed();
      setCollapsedUI(!!collapsed);

      const autoStart = await api.getAutoStart();
      $('toggle-autostart').checked = !!autoStart;

      api.onCollapsed((v) => setCollapsedUI(v));
      api.onPinChanged((v) => $('btn-pin').classList.toggle('active', !!v));
      api.onAutoStartChanged((v) => { $('toggle-autostart').checked = !!v; });
    }

    /* 동기화 코드 — 이 기기에 저장된 것, PC 앱은 앱 데이터 폴더의 공용 코드를 따른다 */
    loadSyncCfg();
    await loadDesktopSyncCfg();
    if (syncOn()) startSyncLoops();

    renderHero();
    renderEmotions();
    renderRoutines();
    renderNotionStatus();
    renderHistory();
    renderSync();
    setSyncPlaceholder();
    setupPWA();

    /* 이벤트 연결 */
    $('temp-slider').addEventListener('input', (e) => {
      state.temp = Number(e.target.value);
      touchToday();
      renderHero();
      persistLocal();
    });

    $('memo-input').addEventListener('input', (e) => {
      state.memo = e.target.value;
      touchToday();
      persistLocal();
    });

    $('title-input').addEventListener('input', (e) => {
      state.title = e.target.value;
      touchToday();
      persistLocal();
    });

    $('btn-collapse').addEventListener('click', () => {
      if (api) api.setCollapsed(true);
      else setCollapsedUI(true);
    });

    $('btn-expand').addEventListener('click', () => {
      if (api) api.setCollapsed(false);
      else setCollapsedUI(false);
    });

    $('btn-pin').addEventListener('click', async () => {
      if (api) {
        const next = await api.togglePin();
        $('btn-pin').classList.toggle('active', !!next);
      }
    });

    $('btn-hide').addEventListener('click', () => {
      if (api) api.hideToTray();
    });

    $('btn-settings').addEventListener('click', () => openSettings(true));
    $('btn-back').addEventListener('click', () => openSettings(false));

    $('btn-toggle-token').addEventListener('click', () => {
      const inp = $('input-notion-token');
      const isPw = inp.type === 'password';
      inp.type = isPw ? 'text' : 'password';
      $('btn-toggle-token').textContent = isPw ? '숨김' : '보기';
    });

    $('toggle-theme').addEventListener('change', (e) => {
      applyTheme(e.target.checked ? 'dark' : 'light');
      state.themeAt = Date.now();
      state.updatedAt = Math.max(state.updatedAt || 0, state.themeAt);
      persistLocal();
    });

    $('toggle-autostart').addEventListener('change', async (e) => {
      if (api) await api.setAutoStart(e.target.checked);
    });

    /* 기기 간 동기화 */
    $('btn-sync-connect').addEventListener('click', connectSync);
    $('btn-sync-random').addEventListener('click', randomSyncCode);
    $('btn-sync-copy').addEventListener('click', copySyncCode);
    $('btn-sync-off').addEventListener('click', disconnectSync);
    $('btn-sync-now').addEventListener('click', async () => {
      const fb = $('sync-feedback');
      if (!syncOn()) { showFeedback(fb, false, '먼저 동기화 코드를 넣고 [연결]을 눌러 주세요.'); return; }
      const r = await syncPull({ force: true });
      showFeedback(fb, r !== 'none' || syncState === 'ok',
        r === 'adopted' ? '다른 기기의 최신 기록을 받았어요' : (syncState === 'error' ? '동기화하지 못했어요 · 네트워크를 확인해 주세요' : '지금 최신 상태예요'));
    });

    /* 앱 설치 */
    $('btn-install').addEventListener('click', doInstall);
    $('btn-install-banner').addEventListener('click', doInstall);
    $('btn-install-close').addEventListener('click', () => {
      try { localStorage.setItem(INSTALL_HIDE_KEY, '1'); } catch {}
      renderInstall();
    });

    /* 폰에서 앱을 다시 열 때·네트워크가 살아날 때 한 번 맞춘다 */
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && syncOn()) syncPull();
    });
    window.addEventListener('online', () => { if (syncOn()) syncPull({ force: true }); });

    /* 앱을 끄기 전에 밀린 올리기를 보낸다 */
    window.addEventListener('pagehide', () => {
      if (syncOn() && syncPushTimer) {
        clearTimeout(syncPushTimer);
        syncPushTimer = 0;
        syncPush({ force: true });
      }
    });

    $('btn-test-notion').addEventListener('click', async () => {
      const fb = $('notion-cfg-feedback');
      const token = $('input-notion-token').value.trim();
      const pageId = $('input-notion-db').value.trim() || DEFAULT_PAGE_ID;
      if (!token) {
        showFeedback(fb, false, '노션 통합 시크릿(ntn_…)을 먼저 넣어 주세요.');
        return;
      }
      $('btn-test-notion').disabled = true;
      const res = await testNotion({ token, pageId });
      $('btn-test-notion').disabled = false;
      if (res && res.ok) {
        state.notionTitle = res.title;
        showFeedback(fb, true, `연결 성공! 페이지 "${res.title}" 확인됨 ✓`);
      } else {
        showFeedback(fb, false, `연결 실패: ${(res && res.error) || '토큰과 페이지 연결을 확인해 주세요.'}`);
      }
    });

    $('btn-save-notion-cfg').addEventListener('click', async () => {
      const fb = $('notion-cfg-feedback');
      const token = $('input-notion-token').value.trim();
      const pageId = $('input-notion-db').value.trim() || DEFAULT_PAGE_ID;
      await saveNotionConfig({ token, pageId, pageUrl: pageId, connectedTitle: state.notionTitle || '🌡️ 나의 온도 기록장' });
      state.notionConnected = !!token;
      renderNotionStatus();
      showFeedback(fb, true, token ? '노션 설정이 저장됐어요 ✓' : '토큰이 비워졌어요.');
    });

    $('btn-save-notion').addEventListener('click', async () => {
      const fb = $('save-feedback');
      const btn = $('btn-save-notion');
      const date = todayStr();
      const pageId = $('input-notion-db').value.trim() || DEFAULT_PAGE_ID;
      const title = state.title.trim();
      const token = $('input-notion-token').value.trim();

      const entry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: Date.now(),
        title,
        date,
        temp: state.temp,
        emotion: emotionText(),
        emotions: state.emotions.slice(),
        routines: [...state.routines],
        memo: state.memo.trim(),
        pageId
      };

      /* 노션이 아직 연결되지 않았으면 이 기기의 기록 목록에만 남긴다 */
      if (!token) {
        state.history.unshift({ ...entry, synced: false });
        state.updatedAt = Math.max(state.updatedAt || 0, Date.now());
        renderHistory();
        persistLocal();
        showFeedback(fb, false, '이 기기에 기록했어요. 노션에도 쌓으려면 설정(⚙️)에서 토큰을 연결해 주세요.');
        return;
      }

      btn.disabled = true;
      const res = await appendNotionEntry(entry, token, pageId);
      btn.disabled = false;

      if (res && res.ok) {
        state.history.unshift({ ...entry, synced: true });
        state.title = '';
        state.memo = '';
        $('title-input').value = '';
        $('memo-input').value = '';
        state.todayAt = Date.now();
        state.updatedAt = Math.max(state.updatedAt || 0, state.todayAt);
        renderHistory();
        persistLocal();
        showFeedback(fb, true, '온도 기록장에 차곡차곡 쌓였어요 ✓');
      } else {
        showFeedback(fb, false, (res && res.error) || '저장에 실패했어요. 설정(⚙️)을 확인해 주세요.');
      }
    });

    bindDragAnywhere();
  }

  /* 아무 데나 잡고 끌면 창이 따라온다 (v1.0.1, PC 앱 전용)
     -webkit-app-region:drag 는 Windows 에서 그 위 버튼 클릭을 '창 끌기'로 먹는 일이 있어 쓰지 않고,
     눌러서 4px 이상 움직이면 main 이 커서를 따라 창을 옮긴다. 버튼·입력칸·슬라이더는 평소대로 동작하고,
     접은 캡슐(펼치기 버튼)은 끌면 옮겨지고 그냥 누르면 펼쳐진다. */
  function bindDragAnywhere() {
    if (!api || !api.dragStart) return;
    const NO_DRAG = 'input,textarea,select,a,label,[contenteditable],button:not([data-drag-ok])';
    let start = null;
    let dragging = false;
    let suppressClick = false;

    const finish = () => {
      if (dragging) {
        api.dragEnd();
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 0);
      }
      dragging = false;
      start = null;
    };

    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest(NO_DRAG)) return;
      const t = e.target;
      /* 스크롤바를 잡은 경우는 스크롤만 */
      if (t.clientWidth && e.offsetX > t.clientWidth) return;
      start = { x: e.screenX, y: e.screenY, id: e.pointerId, el: t };
      dragging = false;
    });
    document.addEventListener('pointermove', (e) => {
      if (!start || dragging) return;
      if (Math.abs(e.screenX - start.x) + Math.abs(e.screenY - start.y) < 4) return;
      dragging = true;
      try { start.el.setPointerCapture(start.id); } catch {}
      api.dragStart();
    });
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', finish);
    document.addEventListener('lostpointercapture', finish);
    window.addEventListener('blur', finish);
    /* 끌고 난 직후의 클릭(캡슐 펼치기 등)은 무시 */
    document.addEventListener('click', (e) => {
      if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; }
    }, true);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
