'use strict';

const { app, BrowserWindow, ipcMain, Tray, Menu, screen, nativeImage, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const notion = require('./notion');

const APP_VERSION = '1.1.0';
const WIN_W = 400;               // 공부메이트와 같은 크기 (v1.0.3)
const WIN_H = 740;
const MINI_W = 64;
const MINI_H = 246;              // 공부메이트 접은 크기(64×246)와 같게 (v1.0.2)

/* 펼쳤을 때 창 높이 (v1.0.6 — 공부메이트와 같은 계산)
   화면 작업영역에서 40px 를 뺀 만큼만 쓴다. 작업표시줄을 침범하지 않아서
   작은 노트북에서도 창 아래가 화면 밖으로 나가지 않는다. */
function expandedHeightFor(area) {
  const h = area && Number(area.height) ? Number(area.height) : WIN_H + 40;
  return Math.max(320, Math.min(WIN_H, h - 40));
}

const DATA_DIR = path.join(app.getPath('appData'), 'OndoMate-Widget');
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
app.setPath('userData', DATA_DIR);

const DATA_FILE = path.join(DATA_DIR, 'ondomate-data.json');
const NOTION_FILE = path.join(DATA_DIR, 'notion-config.json');
/* v1.1.0 — 기기 간 동기화 코드. 내장 화면(file://)과 웹 화면(https)이 같은 코드를 보도록
   브라우저 저장소가 아니라 앱 데이터 폴더에 적는다 (공부메이트와 같은 방식). */
const SYNC_FILE = path.join(DATA_DIR, 'sync-config.json');
const STATE_FILE = path.join(DATA_DIR, 'window-state.json');
const LOCAL_INDEX = path.join(__dirname, '..', 'app', 'index.html');

/* ── 화면(app/) 자동 갱신 (v1.0.5, 공부메이트 v1.4.2 방식) ────────────
   app/ 만 GitHub Pages 에 새로 올리면 exe 를 다시 받지 않아도 다음 실행·5분 안에 새 화면이 뜬다.
   첫 화면은 항상 내장 app/ 으로 띄우고, 웹에 더 새 버전이 있을 때만 넘어간다. */
const REMOTE_URL = 'https://jimingim993-hash.github.io/ondo-mate/';
const UPDATE_CHECK_TIMEOUT = 8000;
const AUTO_UPDATE_MS = 5 * 60 * 1000;

/* ── 설치한 exe 자동 업데이트 (v1.0.5, 공부메이트 v1.4.7 방식) ────────
   창·노션 저장 코드처럼 exe 안에 들어가는 부분은 GitHub 최신 릴리즈를 보고,
   설치형은 조용히 덮어 설치한 뒤 다시 켠다. portable 은 다운로드 페이지를 연다. */
const RELEASE_API = 'https://api.github.com/repos/jimingim993-hash/ondo-mate/releases/latest';
const EXE_UPDATE_MS = 6 * 60 * 60 * 1000;

const DEFAULT_PAGE_ID = notion.DEFAULT_PAGE_ID;

/* 저장된 노션 설정을 읽어 v1.0.5 형식으로 맞춘다.
   구버전의 데이터베이스 ID(290da987-…)가 남아 있으면 새 페이지 ID로 옮기고,
   시크릿 토큰과 사용자가 직접 바꾼 다른 페이지 ID는 그대로 둔다. */
function normalizeNotionConfig(raw) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  const storedId = notion.cleanNotionId(cfg.pageId || '');
  const migrated = !storedId || notion.isLegacyPageId(storedId);
  const pageId = migrated ? DEFAULT_PAGE_ID : storedId;
  let pageUrl = String(cfg.pageUrl || '');
  if (migrated || !pageUrl || notion.isLegacyPageId(pageUrl)) pageUrl = notion.pageUrlFor(pageId);
  return {
    token: String(cfg.token || ''),
    pageId,
    pageUrl,
    connectedTitle: String(cfg.connectedTitle || ''),
    migrated: migrated || pageUrl !== String(cfg.pageUrl || '')
  };
}

let win = null;
let tray = null;
let quitting = false;
let collapsed = false;
let pinned = false;
let normalBounds = null;
let miniPos = null;
let saveTimer = null;
let pendingData = null;
let usingLocalBuild = false;      // 내장 버전으로 실행 중인지
let loadedRemoteVersion = '';     // 웹 화면으로 실행 중이면 그 버전
let checkingRemote = false;       // 웹 버전 확인이 진행 중인지 (5분 주기·F5가 겹치지 않게)
let exeUpdateState = 'idle';      // idle | asking | downloading | later

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJSON(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
  } catch (err) {
    console.error('[ondomate] write failed', err);
  }
}

/* 버전 비교: 1.0.4 < 1.0.5 < 1.1.0 */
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

function getTargetWorkArea(x, y, w, h) {
  const rect = { x: Math.round(x || 0), y: Math.round(y || 0), width: w, height: h };
  const d = screen.getDisplayMatching(rect);
  return d ? d.workArea : screen.getPrimaryDisplay().workArea;
}

function clampBounds(x, y, w, h) {
  const wa = getTargetWorkArea(x, y, w, h);
  const nx = Math.max(wa.x, Math.min(wa.x + wa.width - w, Math.round(x)));
  const ny = Math.max(wa.y, Math.min(wa.y + wa.height - h, Math.round(y)));
  return { x: nx, y: ny, width: w, height: h };
}

function loadState() {
  const s = readJSON(STATE_FILE, {});
  pinned = !!s.pinned;
  collapsed = !!s.collapsed;
  normalBounds = s.normalBounds || null;
  miniPos = s.miniPos || null;
}

function saveState() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  if (collapsed) {
    miniPos = { x: b.x, y: b.y };
  } else {
    normalBounds = { x: b.x, y: b.y, width: WIN_W, height: expandedHeightFor(getTargetWorkArea(b.x, b.y, WIN_W, WIN_H)) };
  }
  writeJSON(STATE_FILE, { pinned, collapsed, normalBounds, miniPos });
}

/* 디바운스 중인 기록을 지금 바로 디스크에 쓴다 */
function flushPendingData() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (pendingData !== null) {
    writeJSON(DATA_FILE, pendingData);
    pendingData = null;
  }
}

function getAutoStart() {
  try {
    return !!app.getLoginItemSettings().openAtLogin;
  } catch {
    return false;
  }
}

function setAutoStart(enable) {
  try {
    const exePath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    app.setLoginItemSettings({
      openAtLogin: !!enable,
      path: exePath
    });
    if (win && !win.isDestroyed()) {
      win.webContents.send('autostart-changed', !!enable);
    }
    refreshTrayMenu();
  } catch (err) {
    console.error('[ondomate] autostart failed', err);
  }
}

function setPinned(next) {
  pinned = !!next;
  if (win && !win.isDestroyed() && !collapsed) {
    win.setAlwaysOnTop(pinned, 'floating');
  }
  if (win && !win.isDestroyed()) {
    win.webContents.send('pin-changed', pinned);
  }
  saveState();
  refreshTrayMenu();
  return pinned;
}

function setCollapsed(next) {
  if (!win || win.isDestroyed()) return;
  const nextCollapsed = !!next;
  if (nextCollapsed === collapsed) return;

  const cur = win.getBounds();
  if (nextCollapsed) {
    normalBounds = { x: cur.x, y: cur.y, width: WIN_W, height: WIN_H };
    const wa = getTargetWorkArea(cur.x, cur.y, WIN_W, WIN_H);
    const mx = miniPos ? miniPos.x : (wa.x + wa.width - MINI_W - 12);
    const my = miniPos ? miniPos.y : Math.max(wa.y + 40, cur.y + 20);
    const target = clampBounds(mx, my, MINI_W, MINI_H);
    collapsed = true;
    win.setAlwaysOnTop(true, 'floating');
    win.setBounds(target);
  } else {
    miniPos = { x: cur.x, y: cur.y };
    const wa = getTargetWorkArea(cur.x, cur.y, WIN_W, WIN_H);
    const nh = expandedHeightFor(wa);
    const nx = normalBounds ? normalBounds.x : (wa.x + wa.width - WIN_W - 24);
    const ny = normalBounds ? normalBounds.y : (wa.y + Math.max(20, Math.round((wa.height - nh) / 2)));
    const target = clampBounds(nx, ny, WIN_W, nh);
    collapsed = false;
    win.setAlwaysOnTop(pinned, 'floating');
    win.setBounds(target);
  }
  win.webContents.send('collapsed', collapsed);
  saveState();
  refreshTrayMenu();
}

/* ── 화면 로드: 내장 app/ 먼저 → 웹에 더 새 버전 있으면 교체 (v1.0.5) ── */
async function resetSessionStorage() {
  if (!win || win.isDestroyed()) return;
  const ses = win.webContents.session;
  const jobs = [
    ses.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] }),
    ses.clearCache()
  ];
  if (typeof ses.clearHostResolverCache === 'function') jobs.push(ses.clearHostResolverCache());
  const results = await Promise.allSettled(jobs);
  const failed = results.filter((r) => r.status === 'rejected');
  if (failed.length) console.error('[ondomate] 캐시 정리 일부 실패', failed.map((f) => String(f.reason)));
}

async function loadLatest() {
  if (!win || win.isDestroyed()) return;
  await resetSessionStorage();
  if (!win || win.isDestroyed()) return;
  loadLocalBuild(`내장 v${APP_VERSION} 화면`);
  checkRemoteUpdate().catch((err) => console.log('[ondomate] 웹 버전 확인 건너뜀', err && err.message));
}

function loadLocalBuild(reason) {
  if (!win || win.isDestroyed() || usingLocalBuild) return;
  usingLocalBuild = true;
  loadedRemoteVersion = '';
  console.log('[ondomate] 내장 화면으로 실행:', reason);
  win.loadFile(LOCAL_INDEX).catch((err) => console.error('[ondomate] 내장 버전 로드 실패', err));
}

/* F5 · Ctrl+R · 트레이 '화면 새로고침' (v1.0.5)
   — 캐시·서비스워커를 비우고, 웹에 더 새 버전이 있으면 바로 그 화면으로 간다.
     새 버전이 없거나 오프라인이면 최신 내장 화면으로 다시 그린다. */
async function hardReload() {
  if (!win || win.isDestroyed() || checkingRemote) return;
  loadedRemoteVersion = '';
  usingLocalBuild = false;
  await resetSessionStorage();
  if (!win || win.isDestroyed()) return;
  flushPendingData();
  saveState();
  let switched = false;
  try { switched = await checkRemoteUpdate({ force: true }); } catch (err) { switched = false; }
  if (!switched && win && !win.isDestroyed()) loadLocalBuild('강제 새로고침 — 내장 화면');
}

async function fetchRemoteVersion() {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, UPDATE_CHECK_TIMEOUT);
  let version = '';
  try {
    const doFetch = (net && typeof net.fetch === 'function') ? net.fetch.bind(net) : fetch;
    const res = await doFetch(`${REMOTE_URL}index.html?ts=${Date.now()}`, {
      cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined
    });
    if (res && res.ok) {
      const html = await res.text();
      const m = html.match(/data-app-version="([0-9]+(?:\.[0-9]+)*)"/);
      if (m) version = m[1];
    }
  } finally {
    clearTimeout(timer);
  }
  return version;
}

async function checkRemoteUpdate(opts) {
  if (!win || win.isDestroyed()) return false;
  if (checkingRemote) return false;
  checkingRemote = true;
  const auto = !!(opts && opts.auto);
  const force = !!(opts && opts.force);
  try {
    const version = await fetchRemoteVersion();
    if (!version) return false;
    if (usingLocalBuild && compareVersion(version, APP_VERSION) <= 0) {
      console.log(`[ondomate] 웹 버전 ${version} ≤ 내장 ${APP_VERSION} — 내장 화면 유지`);
      return false;
    }
    /* 이미 그 버전 웹 화면이면 새로고침하지 않는다 — 깜빡임·기록 손실 방지 */
    if (!usingLocalBuild && !force &&
        compareVersion(version, loadedRemoteVersion || APP_VERSION) <= 0) return false;
    if (!win || win.isDestroyed()) return false;
    console.log(`[ondomate] 웹에 더 새 버전 ${version} 있음 — 웹 화면으로 전환`);
    if (auto || force) {
      flushPendingData();
      saveState();
      try { await resetSessionStorage(); } catch (err) { /* 캐시 정리 실패해도 새 화면은 띄운다 */ }
      if (!win || win.isDestroyed()) return false;
    }
    usingLocalBuild = false;
    loadedRemoteVersion = version;
    await win.loadURL(REMOTE_URL, { extraHeaders: 'pragma: no-cache\r\ncache-control: no-cache\r\n' })
      .catch((err) => {
        loadedRemoteVersion = '';
        usingLocalBuild = false;
        loadLocalBuild(`웹 버전 로드 실패: ${(err && err.message) || ''}`);
      });
    return true;
  } finally {
    checkingRemote = false;
  }
}

/* ── 설치한 exe 업데이트 (v1.0.5) ───────────────────────────── */
async function checkExeUpdate() {
  if (!app.isPackaged || exeUpdateState !== 'idle') return;
  const res = await net.fetch(RELEASE_API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'OndoMate-Updater' } });
  if (!res.ok) return;
  const rel = await res.json();
  const latest = String((rel && rel.tag_name) || '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(latest) || compareVersion(latest, APP_VERSION) <= 0) return;
  const portable = !!process.env.PORTABLE_EXECUTABLE_FILE;
  const setup = (rel.assets || []).find((a) => a && a.name === `OndoMate-Setup-${latest}.exe`);
  const { dialog, shell } = require('electron');
  exeUpdateState = 'asking';
  const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
    type: 'info',
    title: '온도 메이트 업데이트',
    message: `새 버전 v${latest} 이 나왔어요`,
    detail: portable || !setup
      ? `지금 쓰는 버전은 v${APP_VERSION} 이에요. 다운로드 페이지를 열까요?`
      : `지금 쓰는 버전은 v${APP_VERSION} 이에요.\n지금 업데이트하면 잠깐 꺼졌다가 새 버전으로 다시 켜져요. 노션 연결과 기록은 그대로예요.`,
    buttons: portable || !setup ? ['다운로드 페이지 열기', '나중에'] : ['지금 업데이트', '나중에'],
    defaultId: 0, cancelId: 1, noLink: true
  });
  if (r.response !== 0) { exeUpdateState = 'later'; return; }
  if (portable || !setup) {
    shell.openExternal(rel.html_url || 'https://github.com/jimingim993-hash/ondo-mate/releases/latest');
    exeUpdateState = 'later';
    return;
  }
  exeUpdateState = 'downloading';
  try {
    const file = path.join(app.getPath('temp'), `OndoMate-Setup-${latest}.exe`);
    const dl = await net.fetch(setup.browser_download_url, { headers: { 'User-Agent': 'OndoMate-Updater' } });
    if (!dl.ok) throw new Error('HTTP ' + dl.status);
    const buf = Buffer.from(await dl.arrayBuffer());
    if (setup.size && buf.length !== setup.size) throw new Error('크기가 맞지 않아요');
    fs.writeFileSync(file, buf);
    const { spawn } = require('node:child_process');
    spawn(file, ['/S', '/currentuser', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    quitApp();
  } catch (err) {
    exeUpdateState = 'idle';
    console.error('[ondomate] exe 업데이트 실패', err);
    dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
      type: 'warning', title: '온도 메이트 업데이트', message: '업데이트를 받지 못했어요',
      detail: '인터넷 연결을 확인해 주세요. 다음에 다시 물어볼게요.', buttons: ['확인'], noLink: true
    }).catch(() => {});
  }
}

function quitApp() {
  quitting = true;
  flushPendingData();
  saveState();
  try { app.quit(); } catch (err) { console.error('[ondomate] quit failed', err); }
}

function refreshTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    {
      label: '꺼내기',
      click: () => {
        if (!win) return;
        if (collapsed) setCollapsed(false);
        win.show();
        win.focus();
      }
    },
    {
      label: collapsed ? '창 크게 펼치기' : '화면 끝에 넣기',
      click: () => {
        if (!win) return;
        win.show();
        setCollapsed(!collapsed);
      }
    },
    { type: 'separator' },
    {
      label: '컴퓨터 켜면 자동 실행',
      type: 'checkbox',
      checked: getAutoStart(),
      click: (item) => setAutoStart(item.checked)
    },
    {
      label: '항상 위에 고정',
      type: 'checkbox',
      checked: pinned,
      click: (item) => setPinned(item.checked)
    },
    { label: '화면 새로고침 (F5)', click: () => hardReload() },
    { type: 'separator' },
    {
      label: '완전히 끄기',
      click: () => quitApp()
    }
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'build', 'tray.png');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip(`온도 메이트 · OndoMate v${APP_VERSION}`);
  tray.on('click', () => {
    if (!win) return;
    if (win.isVisible()) {
      if (collapsed) setCollapsed(false);
      win.focus();
    } else {
      win.show();
      win.focus();
    }
  });
  refreshTrayMenu();
}

function createWindow() {
  loadState();
  const primary = screen.getPrimaryDisplay().workArea;
  const initW = collapsed ? MINI_W : WIN_W;
  const initH = collapsed ? MINI_H : expandedHeightFor(primary);
  const initX = collapsed
    ? (miniPos ? miniPos.x : primary.x + primary.width - MINI_W - 12)
    : (normalBounds ? normalBounds.x : primary.x + primary.width - WIN_W - 24);
  const initY = collapsed
    ? (miniPos ? miniPos.y : primary.y + 80)
    : (normalBounds ? normalBounds.y : primary.y + Math.max(20, Math.round((primary.height - initH) / 2)));
  const b = clampBounds(initX, initY, initW, initH);

  win = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    alwaysOnTop: collapsed ? true : pinned,
    hasShadow: false,
    acceptFirstMouse: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });

  /* 내장 화면을 먼저 띄우고, 뒤에서 웹에 더 새 화면이 있는지 확인한다 (v1.0.5) */
  loadLatest();

  /* F5 / Ctrl+R 로 강제 새로고침 (캐시·서비스 워커까지 비우고 다시) */
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const key = String(input.key || '').toLowerCase();
    if (key === 'f5' || (input.control && key === 'r')) {
      e.preventDefault();
      hardReload();
    }
  });

  /* 로드 실패(오프라인·서버 오류) → 내장 버전으로 폴백 */
  win.webContents.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    if (errorCode === -3) return; // ERR_ABORTED: 새 로드로 대체된 경우
    if (!validatedURL || validatedURL.startsWith('file://')) return;
    loadLocalBuild(`${errorCode} ${errorDescription}`);
  });

  /* 위젯 밖의 페이지로 이동하지는 않게 */
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(REMOTE_URL) || url.startsWith('file://')) return;
    e.preventDefault();
  });

  /* 웹 화면을 받아 왔을 때: preload 브리지와 버전 표시를 확인한다.
     하나라도 어긋나면 내장 화면으로 되돌린다 (예전 캐시·예전 배포 방지). */
  win.webContents.on('did-finish-load', async () => {
    if (!win || win.isDestroyed()) return;
    if (!win.webContents.getURL().startsWith('http')) return;
    let info = null;
    try {
      info = await win.webContents.executeJavaScript(`(() => {
        const v = document.documentElement.getAttribute('data-app-version') || window.ONDOMATE_VERSION || '';
        return {
          bridge: !!(window.ondomate && window.ondomate.load && window.ondomate.save),
          version: String(v || ''),
          ui: !!document.getElementById('temp-slider')
        };
      })()`);
    } catch (err) {
      return loadLocalBuild('preload 확인 실패');
    }
    if (!info || !info.bridge) return loadLocalBuild('preload 브리지가 연결되지 않음');
    if (!info.ui || compareVersion(info.version, APP_VERSION) < 0) {
      return loadLocalBuild(`웹 화면이 낡음 (${info.version || '버전 표시 없음'})`);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/.test(url)) require('electron').shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('moved', () => saveState());
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
  });
}

/* 노션 요청·블록 만들기는 electron/notion.js 에 있다 (v1.0.4: 일반 페이지에 누적) */
/* ── IPC 핸들러 ────────────────────────────── */
ipcMain.handle('data:load', () => readJSON(DATA_FILE, null));
ipcMain.on('data:save', (_e, json) => {
  pendingData = json;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (pendingData !== null) {
      writeJSON(DATA_FILE, pendingData);
      pendingData = null;
    }
  }, 250);
});

ipcMain.handle('notion:loadConfig', () => {
  const cfg = normalizeNotionConfig(readJSON(NOTION_FILE, {}));
  /* 옛 DB ID를 새 페이지 ID로 바꾼 경우 설정 파일에도 남겨, 다음 실행에서 또 옮기지 않게 한다 */
  if (cfg.migrated) {
    const { migrated, ...saved } = cfg;
    writeJSON(NOTION_FILE, saved);
    console.log('[ondomate] 노션 설정을 새 페이지 ID로 옮김:', saved.pageId);
  }
  return {
    token: cfg.token,
    pageId: cfg.pageId,
    pageUrl: cfg.pageUrl,
    connectedTitle: cfg.connectedTitle
  };
});

ipcMain.handle('notion:saveConfig', (_e, input) => {
  /* 사용자가 설정 화면에서 옛 ID를 그대로 저장해도 새 페이지 ID로 바꿔 저장한다 */
  const cfg = normalizeNotionConfig(input);
  const next = {
    token: cfg.token.trim(),
    pageId: cfg.pageId,
    pageUrl: cfg.pageUrl,
    connectedTitle: cfg.connectedTitle
  };
  writeJSON(NOTION_FILE, next);
  return next;
});

ipcMain.handle('notion:test', async (_e, cfg) => {
  const token = String((cfg && cfg.token) || '').trim();
  const pageId = notion.resolvePageId((cfg && cfg.pageId) || DEFAULT_PAGE_ID);
  return notion.testPage(token, pageId);
});

ipcMain.handle('notion:saveEntry', async (_e, entry) => {
  const cfg = normalizeNotionConfig(readJSON(NOTION_FILE, {}));
  if (cfg.migrated) {
    const { migrated, ...saved } = cfg;
    writeJSON(NOTION_FILE, saved);
  }
  const token = String((entry && entry.token) || cfg.token || '').trim();
  const pageId = notion.resolvePageId((entry && entry.pageId) || cfg.pageId || DEFAULT_PAGE_ID);
  return notion.appendEntry(token, pageId, entry);
});

ipcMain.on('win:collapse', (_e, v) => setCollapsed(v));
ipcMain.handle('win:isCollapsed', () => collapsed);

/* ── 아무 데나 끌어 옮기기 (v1.0.1) ──
   화면에서 끌기 시작하면 16ms 마다 커서를 따라 창을 옮기고, 놓으면 화면 안으로 맞춘다.
   setPosition 은 배율(125%·200%) 화면에서 창 크기가 조금씩 변하는 일이 있어 setBounds 로 크기를 고정한다. */
let dragTimer = null;
let dragFrom = null;
function stopDrag() {
  if (!dragTimer) return;
  clearInterval(dragTimer);
  dragTimer = null;
  if (win && !win.isDestroyed()) {
    const b = win.getBounds();
    win.setBounds(clampBounds(b.x, b.y, dragFrom.w, dragFrom.h));
    saveState();
  }
  dragFrom = null;
}
ipcMain.on('win:dragStart', () => {
  if (!win || win.isDestroyed()) return;
  stopDrag();
  const c = screen.getCursorScreenPoint();
  const b = win.getBounds();
  dragFrom = { dx: c.x - b.x, dy: c.y - b.y, w: b.width, h: b.height };
  dragTimer = setInterval(() => {
    if (!win || win.isDestroyed()) { stopDrag(); return; }
    const p = screen.getCursorScreenPoint();
    win.setBounds({ x: p.x - dragFrom.dx, y: p.y - dragFrom.dy, width: dragFrom.w, height: dragFrom.h });
  }, 16);
});
ipcMain.on('win:dragEnd', () => stopDrag());

ipcMain.handle('win:togglePin', () => setPinned(!pinned));
ipcMain.handle('win:isPinned', () => pinned);

ipcMain.handle('app:getAutoStart', () => getAutoStart());
ipcMain.handle('app:setAutoStart', (_e, v) => {
  setAutoStart(v);
  return getAutoStart();
});

/* ── v1.1.0 기기 간 동기화 코드 (창 두 종류가 같은 코드를 쓰도록 파일로 공유) ── */
ipcMain.handle('sync:load', () => {
  const f = readJSON(SYNC_FILE, null);
  if (!f || typeof f !== 'object') return null;
  return { code: String(f.code || ''), lastOkAt: Number(f.lastOkAt) || 0 };
});
ipcMain.on('sync:save', (_e, cfg) => {
  const c = cfg && typeof cfg === 'object' ? cfg : {};
  writeJSON(SYNC_FILE, { code: String(c.code || ''), lastOkAt: Number(c.lastOkAt) || 0 });
});

ipcMain.on('win:hide', () => { if (win && !win.isDestroyed()) win.hide(); });
ipcMain.on('app:quit', () => quitApp());

/* ── 앱 수명주기 ───────────────────────────── */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (!win.isVisible()) win.show();
      if (collapsed) setCollapsed(false);
      win.focus();
    }
  });

  app.whenReady().then(() => {
    createTray();
    createWindow();

    /* 켜 둔 동안 5분마다 웹에 새 화면이 있는지 확인 (v1.0.5)
       — app/ 만 올리면 앱을 껐다 켜지 않아도 5분 안에 저절로 바뀐다. */
    const updateTimer = setInterval(() => {
      checkRemoteUpdate({ auto: true }).catch((err) =>
        console.log('[ondomate] 자동 업데이트 확인 건너뜀', err && err.message));
    }, AUTO_UPDATE_MS);
    if (updateTimer.unref) updateTimer.unref();

    /* 설치한 앱(exe) 자체도 새 버전으로 — 켜고 20초 뒤, 그 뒤 6시간마다 GitHub 릴리스 확인 */
    const exeFirst = setTimeout(() => checkExeUpdate().catch(() => {}), 20 * 1000);
    const exeTimer = setInterval(() => checkExeUpdate().catch(() => {}), EXE_UPDATE_MS);
    if (exeFirst.unref) exeFirst.unref();
    if (exeTimer.unref) exeTimer.unref();
  });

  app.on('before-quit', () => {
    quitting = true;
    flushPendingData();
    saveState();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
