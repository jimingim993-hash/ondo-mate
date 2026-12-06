'use strict';

const { app, BrowserWindow, ipcMain, Tray, Menu, screen, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const https = require('node:https');

const APP_VERSION = '1.0.3';
const WIN_W = 400;               // 공부메이트와 같은 크기 (v1.0.3)
const WIN_H = 740;
const MINI_W = 64;
const MINI_H = 246;              // 공부메이트 접은 크기(64×246)와 같게 (v1.0.2)

const DATA_DIR = path.join(app.getPath('appData'), 'OndoMate-Widget');
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
app.setPath('userData', DATA_DIR);

const DATA_FILE = path.join(DATA_DIR, 'ondomate-data.json');
const NOTION_FILE = path.join(DATA_DIR, 'notion-config.json');
const STATE_FILE = path.join(DATA_DIR, 'window-state.json');
const LOCAL_INDEX = path.join(__dirname, '..', 'app', 'index.html');

const DEFAULT_DATABASE_ID = '290da987-170a-804d-b2c0-ff47fe909418';

let win = null;
let tray = null;
let quitting = false;
let collapsed = false;
let pinned = false;
let normalBounds = null;
let miniPos = null;
let saveTimer = null;
let pendingData = null;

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
    normalBounds = { x: b.x, y: b.y, width: WIN_W, height: WIN_H };
  }
  writeJSON(STATE_FILE, { pinned, collapsed, normalBounds, miniPos });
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
    const nx = normalBounds ? normalBounds.x : (wa.x + wa.width - WIN_W - 24);
    const ny = normalBounds ? normalBounds.y : (wa.y + Math.max(20, Math.round((wa.height - WIN_H) / 2)));
    const target = clampBounds(nx, ny, WIN_W, WIN_H);
    collapsed = false;
    win.setAlwaysOnTop(pinned, 'floating');
    win.setBounds(target);
  }
  win.webContents.send('collapsed', collapsed);
  saveState();
  refreshTrayMenu();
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
    { type: 'separator' },
    {
      label: '완전히 끄기',
      click: () => {
        quitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'build', 'tray.png');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('온도 메이트 · 오늘의 마음 온도');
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
  const initH = collapsed ? MINI_H : WIN_H;
  const initX = collapsed
    ? (miniPos ? miniPos.x : primary.x + primary.width - MINI_W - 12)
    : (normalBounds ? normalBounds.x : primary.x + primary.width - WIN_W - 24);
  const initY = collapsed
    ? (miniPos ? miniPos.y : primary.y + 80)
    : (normalBounds ? normalBounds.y : primary.y + Math.max(20, Math.round((primary.height - WIN_H) / 2)));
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
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.loadFile(LOCAL_INDEX);

  win.on('moved', () => saveState());
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
}

/* ── Notion HTTPS 요청 헬퍼 ─────────────────── */
function cleanNotionId(raw) {
  const hex = String(raw || '').replace(/[^a-fA-F0-9]/g, '');
  if (hex.length !== 32) return String(raw || '').trim();
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

function notionRequest(method, apiPath, token, body) {
  return new Promise((resolve) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = https.request({
      hostname: 'api.notion.com',
      port: 443,
      path: apiPath,
      method,
      headers: {
        'Authorization': `Bearer ${String(token || '').trim()}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload, 'utf8') } : {})
      }
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data || '{}');
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ ok: true, status: res.statusCode, data: parsed });
          } else {
            resolve({ ok: false, status: res.statusCode, error: parsed.message || `HTTP ${res.statusCode}`, code: parsed.code });
          }
        } catch {
          resolve({ ok: false, status: res.statusCode, error: '노션 응답을 읽지 못했어요.' });
        }
      });
    });
    req.on('error', (err) => {
      resolve({ ok: false, status: 0, error: err.message || '네트워크 연결 오류' });
    });
    req.setTimeout(12000, () => {
      req.destroy(new Error('요청 시간이 초과됐어요.'));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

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
  const cfg = readJSON(NOTION_FILE, {});
  return {
    token: String(cfg.token || ''),
    databaseId: String(cfg.databaseId || DEFAULT_DATABASE_ID),
    connectedTitle: String(cfg.connectedTitle || '')
  };
});

ipcMain.handle('notion:saveConfig', (_e, cfg) => {
  const next = {
    token: String((cfg && cfg.token) || '').trim(),
    databaseId: cleanNotionId((cfg && cfg.databaseId) || DEFAULT_DATABASE_ID),
    connectedTitle: String((cfg && cfg.connectedTitle) || '')
  };
  writeJSON(NOTION_FILE, next);
  return next;
});

ipcMain.handle('notion:test', async (_e, cfg) => {
  const token = String((cfg && cfg.token) || '').trim();
  const dbId = cleanNotionId((cfg && cfg.databaseId) || DEFAULT_DATABASE_ID);
  if (!token) return { ok: false, error: '노션 통합 시크릿 토큰을 입력해 주세요.' };
  const res = await notionRequest('GET', `/v1/databases/${dbId}`, token);
  if (!res.ok) return res;
  const titleArr = (res.data && res.data.title) || [];
  const title = titleArr.map((t) => t.plain_text || '').join('') || '자기 탐색 저널';
  return { ok: true, title, databaseId: dbId };
});

ipcMain.handle('notion:saveEntry', async (_e, entry) => {
  const cfg = readJSON(NOTION_FILE, {});
  const token = String((entry && entry.token) || cfg.token || '').trim();
  const dbId = cleanNotionId((entry && entry.databaseId) || cfg.databaseId || DEFAULT_DATABASE_ID);
  if (!token) return { ok: false, error: '설정(⚙️)에서 노션 토큰을 먼저 연결해 주세요.' };

  const titleText = String((entry && entry.title) || '').trim() || `${entry.date} · 마음 기록`;
  const props = {
    '제목': { title: [{ text: { content: titleText } }] },
    '날짜': { date: { start: String(entry.date) } },
    '감정 강도': { number: Number(entry.temp) || 5 }
  };
  if (entry.emotion) {
    props['감정 상태'] = { select: { name: String(entry.emotion) } };
  }
  if (Array.isArray(entry.routines) && entry.routines.length > 0) {
    props['자기 돌봄 활동'] = { multi_select: entry.routines.map((name) => ({ name: String(name) })) };
  }
  if (entry.memo && String(entry.memo).trim()) {
    props['생각의 흐름'] = { rich_text: [{ text: { content: String(entry.memo).trim().slice(0, 1900) } }] };
  }

  const children = [];
  const summaryLine = `오늘 마음 온도 ${entry.temp}/10 · 감정: ${entry.emotion || '미선택'}${entry.routines && entry.routines.length ? ' · 돌봄: ' + entry.routines.join(', ') : ''}`;
  children.push({
    object: 'block',
    type: 'callout',
    callout: {
      icon: { type: 'emoji', emoji: '🌡️' },
      rich_text: [{ type: 'text', text: { content: summaryLine } }]
    }
  });
  if (entry.memo && String(entry.memo).trim()) {
    children.push({
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [{ type: 'text', text: { content: String(entry.memo).trim() } }]
      }
    });
  }

  const res = await notionRequest('POST', '/v1/pages', token, {
    parent: { database_id: dbId },
    icon: { type: 'emoji', emoji: '🧡' },
    properties: props,
    children
  });
  if (!res.ok) return res;
  return { ok: true, id: res.data.id, url: res.data.url || '' };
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

ipcMain.handle('win:togglePin', () => {
  pinned = !pinned;
  if (win && !win.isDestroyed() && !collapsed) {
    win.setAlwaysOnTop(pinned, 'floating');
  }
  if (win && !win.isDestroyed()) {
    win.webContents.send('pin-changed', pinned);
  }
  saveState();
  return pinned;
});
ipcMain.handle('win:isPinned', () => pinned);

ipcMain.handle('app:getAutoStart', () => getAutoStart());
ipcMain.handle('app:setAutoStart', (_e, v) => {
  setAutoStart(v);
  return getAutoStart();
});

ipcMain.on('win:hide', () => { if (win && !win.isDestroyed()) win.hide(); });
ipcMain.on('app:quit', () => { quitting = true; app.quit(); });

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
  });

  app.on('before-quit', () => {
    quitting = true;
    if (pendingData !== null) {
      writeJSON(DATA_FILE, pendingData);
      pendingData = null;
    }
    saveState();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
