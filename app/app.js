'use strict';

(function () {
  window.ONDOMATE_VERSION = '1.0.7';
  const api = window.ondomate || null;
  const STORAGE_KEY = 'ondomate_local_v1';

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
    notionTitle: ''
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
    el.textContent = msg;
    el.className = `feedback-msg ${ok ? 'ok' : 'err'}`;
    el.classList.remove('hidden');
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

  function persistLocal() {
    const payload = {
      temp: state.temp,
      emotions: state.emotions,
      emotion: emotionText(),
      routines: state.routines,
      title: state.title,
      memo: state.memo,
      theme: state.theme,
      history: state.history.slice(0, 20),
      lastDate: todayStr()
    };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(payload)); } catch {}
    if (api && api.save) api.save(payload);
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
  }

  async function init() {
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
      if (saved.lastDate === todayStr()) {
        /* 예전(한 개만 고르던) 기록은 emotion 글자 하나 → 배열로 옮긴다 */
        const names = EMOTIONS.map((e) => e.name);
        state.emotions = Array.isArray(saved.emotions)
          ? saved.emotions.filter((n) => names.includes(n))
          : (saved.emotion ? String(saved.emotion).split(/,\s*/).filter((n) => names.includes(n)) : []);
        state.routines = Array.isArray(saved.routines) ? saved.routines : [];
        state.title = saved.title || '';
        state.memo = saved.memo || '';
      }
    }

    $('title-input').value = state.title;
    $('memo-input').value = state.memo;

    if (api) {
      const cfg = await api.loadNotionConfig();
      $('input-notion-token').value = cfg.token || '';
      $('input-notion-db').value = pageIdForInput(cfg.pageUrl || cfg.pageId || DEFAULT_PAGE_ID);
      state.notionConnected = !!(cfg.token && cfg.token.trim());
      state.notionTitle = cfg.connectedTitle || '🌡️ 나의 온도 기록장';

      const pinned = await api.isPinned();
      $('btn-pin').classList.toggle('active', !!pinned);

      const collapsed = await api.isCollapsed();
      setCollapsedUI(!!collapsed);

      const autoStart = await api.getAutoStart();
      $('toggle-autostart').checked = !!autoStart;

      api.onCollapsed((v) => setCollapsedUI(v));
      api.onPinChanged((v) => $('btn-pin').classList.toggle('active', !!v));
      api.onAutoStartChanged((v) => { $('toggle-autostart').checked = !!v; });
    } else {
      $('input-notion-db').value = DEFAULT_PAGE_ID;
    }

    renderHero();
    renderEmotions();
    renderRoutines();
    renderNotionStatus();
    renderHistory();

    /* 이벤트 연결 */
    $('temp-slider').addEventListener('input', (e) => {
      state.temp = Number(e.target.value);
      renderHero();
      persistLocal();
    });

    $('memo-input').addEventListener('input', (e) => {
      state.memo = e.target.value;
      persistLocal();
    });

    $('title-input').addEventListener('input', (e) => {
      state.title = e.target.value;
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
      persistLocal();
    });

    $('toggle-autostart').addEventListener('change', async (e) => {
      if (api) await api.setAutoStart(e.target.checked);
    });

    $('btn-test-notion').addEventListener('click', async () => {
      const fb = $('notion-cfg-feedback');
      const token = $('input-notion-token').value.trim();
      const pageId = $('input-notion-db').value.trim() || DEFAULT_PAGE_ID;
      if (!api) {
        showFeedback(fb, false, 'PC 위젯(.exe)에서 실행할 때 노션 연결 테스트가 동작해요.');
        return;
      }
      $('btn-test-notion').disabled = true;
      const res = await api.testNotion({ token, pageId });
      $('btn-test-notion').disabled = false;
      if (res.ok) {
        state.notionTitle = res.title;
        showFeedback(fb, true, `연결 성공! 페이지 "${res.title}" 확인됨 ✓`);
      } else {
        showFeedback(fb, false, `연결 실패: ${res.error || '토큰과 페이지 연결을 확인해 주세요.'}`);
      }
    });

    $('btn-save-notion-cfg').addEventListener('click', async () => {
      const fb = $('notion-cfg-feedback');
      const token = $('input-notion-token').value.trim();
      const pageId = $('input-notion-db').value.trim() || DEFAULT_PAGE_ID;
      if (!api) return;
      await api.saveNotionConfig({ token, pageId, connectedTitle: state.notionTitle || '🌡️ 나의 온도 기록장' });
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

      const entry = {
        title,
        date,
        temp: state.temp,
        emotion: emotionText(),
        emotions: state.emotions.slice(),
        routines: [...state.routines],
        memo: state.memo.trim(),
        pageId
      };

      if (!api) {
        state.history.unshift({ ...entry, synced: false });
        renderHistory();
        persistLocal();
        showFeedback(fb, true, '로컬에 기록됐어요 (노션 연동은 PC 앱에서 동작해요).');
        return;
      }

      btn.disabled = true;
      const res = await api.saveNotionEntry(entry);
      btn.disabled = false;

      if (res.ok) {
        state.history.unshift({ ...entry, synced: true });
        state.title = '';
        state.memo = '';
        $('title-input').value = '';
        $('memo-input').value = '';
        renderHistory();
        persistLocal();
        showFeedback(fb, true, '온도 기록장에 차곡차곡 쌓였어요 ✓');
      } else {
        showFeedback(fb, false, res.error || '저장에 실패했어요. 설정(⚙️)을 확인해 주세요.');
      }
    });

    bindDragAnywhere();
  }

  /* 아무 데나 잡고 끌면 창이 따라온다 (v1.0.1)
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
