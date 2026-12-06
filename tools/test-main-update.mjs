/* Electron 없이 electron/main.js 의 새 화면 자동 갱신·F5·노션 설정 마이그레이션을 검증한다 (v1.0.5).
   A) 기본: 웹 확인 전에 내장 app/ 화면을 먼저 띄운다
   B) 웹에 더 새 버전이 있으면 웹 화면으로 전환
   C) 웹이 낡은 버전이면 내장 화면 유지
   D) 오프라인이면 내장 화면 그대로
   E) 웹 화면에 preload 브리지·화면 요소가 없으면 내장으로 폴백
   F) F5(강제 새로고침) → 캐시를 비우고 새 버전 화면으로
   G) 5분 주기 확인 → 새 버전이 생기면 자동 전환
   H) 구버전 DB ID(290da987-…)가 저장돼 있으면 새 페이지 ID로 옮김 (토큰 유지)
   I) 설정 화면에서 옛 ID를 저장해도 새 페이지 ID로 저장
   J) 트레이 메뉴 — 항상 위·화면 새로고침 포함
   실행: node tools/test-main-update.mjs
*/
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';

const MAIN = path.resolve(import.meta.dirname, '..', 'electron', 'main.js');
const REMOTE = 'https://jimingim993-hash.github.io/ondo-mate/';
/* 버전은 package.json 을 따른다 — 버전을 올릴 때마다 테스트를 고치지 않게 (v1.0.6) */
const APP_VERSION = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', 'package.json'), 'utf8')).version;
const NEXT_VERSION = (() => { const p = APP_VERSION.split('.').map(Number); p[2] += 1; return p.join('.'); })();
const PREV_VERSION = (() => { const p = APP_VERSION.split('.').map(Number); p[2] -= 1; return p.join('.'); })();
const NEW_PAGE_ID = '42eda987-170a-81a4-bfc0-e462ac7d5510';
const OLD_PAGE_ID = '290da987-170a-804d-b2c0-ff47fe909418';

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function makeFake({ appData, remoteVersion = null, loadURLRejects = false, page = null, screenHeight = 1040 }) {
  let currentRemote = remoteVersion;
  const calls = {
    loadURL: [], loadFile: [], cleared: [], setPath: [], quit: 0, created: null,
    handles: {}, events: {}, trayTemplates: [], loginSet: [], loginOpen: false
  };
  const wcHandlers = {};
  const winHandlers = {};

  class WC {
    constructor() {
      this.currentURL = '';
      this.page = page;
      this.session = {
        clearCache: () => { calls.cleared.push('cache'); return Promise.resolve(true); },
        clearStorageData: (o) => { calls.cleared.push('storage:' + (o && o.storages ? o.storages.join(',') : '')); return Promise.resolve(true); },
        clearHostResolverCache: () => { calls.cleared.push('dns'); return Promise.resolve(true); }
      };
      this.sent = [];
    }
    on(ev, cb) { wcHandlers[ev] = cb; }
    once(ev, cb) { wcHandlers['once:' + ev] = cb; }
    send(ch, ...a) { this.sent.push([ch, ...a]); }
    setWindowOpenHandler() {}
    focus() {}
    getURL() { return this.currentURL; }
    executeJavaScript() {
      if (this.page) return Promise.resolve(this.page);
      return Promise.resolve({ bridge: true, version: APP_VERSION, ui: true });
    }
  }

  class BW {
    constructor(opts) {
      this.opts = opts;
      this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.visible = true;
      calls.created = { ...this.bounds };
      calls.bw = this;
      this.webContents = new WC();
    }
    setAlwaysOnTop() {}
    loadURL(url) {
      calls.loadURL.push([url]);
      this.webContents.currentURL = url;
      return loadURLRejects ? Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED')) : Promise.resolve();
    }
    loadFile(file) {
      calls.loadFile.push(file);
      this.webContents.currentURL = 'file://' + file;
      return Promise.resolve();
    }
    on(ev, cb) { winHandlers[ev] = cb; }
    once(ev, cb) { winHandlers['once:' + ev] = cb; }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() {}
    isVisible() { return this.visible; }
    isMinimized() { return false; }
    restore() {}
    getBounds() { return { ...this.bounds }; }
    setBounds(b) { this.bounds = { ...this.bounds, ...b }; }
    isDestroyed() { return false; }
  }

  const appHandlers = {};
  const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: screenHeight } }];

  const electron = {
    app: {
      getPath: (name) => (name === 'appData' ? appData : path.join(appData, 'userdata')),
      setPath: (name, p) => { calls.setPath.push([name, p]); },
      requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(),
      on(ev, cb) { appHandlers[ev] = cb; },
      quit() { calls.quit++; },
      isPackaged: true,
      getLoginItemSettings: () => ({ openAtLogin: calls.loginOpen }),
      setLoginItemSettings: (o) => { calls.loginSet.push({ ...o }); calls.loginOpen = !!o.openAtLogin; }
    },
    BrowserWindow: BW,
    ipcMain: {
      handle(ch, fn) { calls.handles[ch] = fn; },
      on(ch, fn) { calls.events[ch] = fn; }
    },
    Tray: class {
      setToolTip() {}
      setContextMenu(menu) { calls.trayTemplates.push(menu && menu.template ? menu.template : []); }
      on() {}
    },
    Menu: { buildFromTemplate: (tpl) => ({ template: tpl }) },
    screen: {
      getPrimaryDisplay: () => displays[0],
      getAllDisplays: () => displays,
      getDisplayMatching: () => displays[0],
      getCursorScreenPoint: () => ({ x: 0, y: 0 })
    },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true, resize: () => ({}) }), createEmpty: () => ({}) },
    shell: { openExternal() {} },
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    net: {
      fetch: async (url) => {
        if (String(url).startsWith('https://api.github.com/')) {
          return { ok: true, json: async () => ({ tag_name: `v${APP_VERSION}`, assets: [] }) };
        }
        if (!currentRemote) throw new Error('offline');
        return { ok: true, text: async () => `<html data-app-version="${currentRemote}">` };
      }
    }
  };

  return {
    electron, calls, wcHandlers, winHandlers, appHandlers,
    get window() { return calls.bw || null; },
    setRemote: (v) => { currentRemote = v; }
  };
}

async function run(name, opts, check) {
  const appData = mkdtempSync(path.join(os.tmpdir(), 'ondomate-test-'));
  const dataDir = path.join(appData, 'OndoMate-Widget');
  mkdirSync(dataDir, { recursive: true });
  if (opts.notionConfig) {
    writeFileSync(path.join(dataDir, 'notion-config.json'), JSON.stringify(opts.notionConfig), 'utf8');
  }

  const fake = makeFake({ ...opts, appData });
  const intervals = [];
  const origSetInterval = globalThis.setInterval;
  globalThis.setInterval = (fn, ms, ...a) => {
    intervals.push({ fn, ms });
    return { unref() {}, ref() {} };
  };
  fake.tickAuto = async () => {
    const it = intervals.find((x) => x.ms >= 5 * 60 * 1000);
    if (!it) return false;
    it.fn();
    await wait(160);
    return true;
  };
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return fake.electron;
    return origLoad.call(this, req, parent, isMain);
  };
  const src = readFileSync(MAIN, 'utf8');
  const mod = new Module(MAIN, null);
  mod.filename = MAIN;
  mod.paths = Module._nodeModulePaths(path.dirname(MAIN));
  try { mod._compile(src, MAIN); } catch (e) { throw e; }

  await wait(80);                    // loadLatest(): 캐시 정리 → 내장 로드 → 웹 버전 확인
  fake.wcHandlers['did-finish-load']?.();
  await wait(40);
  if (opts.after) await opts.after(fake);
  globalThis.setInterval = origSetInterval;
  Module._load = origLoad;

  const result = check(fake.calls, { appData, dataDir });
  console.log(`${result ? 'PASS' : 'FAIL'} — ${name}:`, JSON.stringify({
    loadURL: fake.calls.loadURL.map((x) => x[0]),
    loadFile: fake.calls.loadFile.map((x) => path.basename(x)),
    cleared: fake.calls.cleared
  }));
  return result;
}

const loadedLocalLast = (c) => c.loadFile.length > 0 && c.loadFile[c.loadFile.length - 1].endsWith(path.join('app', 'index.html'));

let ok = true;

ok = await run('A) 기본 → 내장 먼저 · 웹 버전 같으면 내장 유지', { remoteVersion: APP_VERSION }, (c) => {
  return c.loadFile.length === 1 && loadedLocalLast(c) && c.loadURL.length === 0
    && c.cleared.some((x) => x.includes('serviceworkers'));
}) && ok;

ok = await run('B) 웹에 더 새 버전 → 웹 화면으로 전환', { remoteVersion: NEXT_VERSION }, (c) => {
  return c.loadFile.length === 1 && c.loadURL.length === 1 && c.loadURL[0][0] === REMOTE;
}) && ok;

ok = await run(`C) 웹이 낡은 버전(${PREV_VERSION}) → 내장 유지`, { remoteVersion: PREV_VERSION }, (c) => {
  return c.loadFile.length === 1 && c.loadURL.length === 0;
}) && ok;

ok = await run('D) 오프라인 → 내장 화면 그대로', { remoteVersion: null }, (c) => {
  return c.loadFile.length === 1 && c.loadURL.length === 0;
}) && ok;

ok = await run('E) 웹 화면에 브리지·화면 요소 없음 → 내장으로 폴백', {
  remoteVersion: NEXT_VERSION,
  page: { bridge: false, version: NEXT_VERSION, ui: true }
}, (c) => {
  return c.loadURL.length === 1 && c.loadFile.length === 2 && loadedLocalLast(c);
}) && ok;

ok = await run('F) F5 → 캐시 비우고 새 버전 화면으로', {
  remoteVersion: APP_VERSION,
  after: async (fake) => {
    fake.setRemote(NEXT_VERSION);
    const ev = { prevented: 0, preventDefault() { this.prevented++; } };
    fake.wcHandlers['before-input-event'](ev, { type: 'keyDown', key: 'F5' });
    await wait(240);
    fake.calls.f5Prevented = ev.prevented;
  }
}, (c) => c.loadURL.length === 1 && c.loadURL[0][0] === REMOTE
   && c.cleared.filter((x) => x.includes('serviceworkers')).length >= 2 && c.f5Prevented === 1) && ok;

ok = await run('G) 5분 주기 확인 → 새 버전이 생기면 자동 전환', {
  remoteVersion: APP_VERSION,
  after: async (fake) => { fake.setRemote(NEXT_VERSION); await fake.tickAuto(); }
}, (c) => c.loadURL.length === 1 && c.loadURL[0][0] === REMOTE) && ok;

ok = await run('H) 구버전 DB ID → 새 페이지 ID로 옮김 (토큰 유지)', {
  remoteVersion: APP_VERSION,
  notionConfig: { token: 'secret_test_token', pageId: OLD_PAGE_ID, pageUrl: `https://www.notion.so/old-${OLD_PAGE_ID.replace(/-/g, '')}`, connectedTitle: '🌡️ 나의 온도 기록장' },
  after: async (fake) => {
    fake.calls.loadedCfg = await fake.calls.handles['notion:loadConfig']();
  }
}, (c, { dataDir }) => {
  const saved = JSON.parse(readFileSync(path.join(dataDir, 'notion-config.json'), 'utf8'));
  return c.loadedCfg.pageId === NEW_PAGE_ID
    && c.loadedCfg.token === 'secret_test_token'
    && !String(c.loadedCfg.pageUrl).includes(OLD_PAGE_ID.replace(/-/g, ''))
    && saved.pageId === NEW_PAGE_ID && saved.token === 'secret_test_token';
}) && ok;

ok = await run('I) 설정 화면에서 옛 ID를 저장해도 새 페이지 ID로 저장', {
  remoteVersion: APP_VERSION,
  notionConfig: { token: 'secret_test_token', pageId: NEW_PAGE_ID },
  after: async (fake) => {
    fake.calls.savedCfg = await fake.calls.handles['notion:saveConfig'](null, { token: 'secret_test_token', pageId: OLD_PAGE_ID });
  }
}, (c, { dataDir }) => {
  const saved = JSON.parse(readFileSync(path.join(dataDir, 'notion-config.json'), 'utf8'));
  return c.savedCfg.pageId === NEW_PAGE_ID && saved.pageId === NEW_PAGE_ID && saved.token === 'secret_test_token';
}) && ok;

ok = await run('J) 트레이 메뉴 — 항상 위·화면 새로고침 포함', { remoteVersion: APP_VERSION }, (c) => {
  const tpl = c.trayTemplates[c.trayTemplates.length - 1] || [];
  const labels = tpl.filter((x) => x.label).map((x) => x.label);
  return labels.includes('항상 위에 고정') && labels.includes('화면 새로고침 (F5)')
    && tpl.find((x) => x.label === '항상 위에 고정').type === 'checkbox';
}) && ok;

/* v1.0.6 — 펼친 높이는 화면 작업영역 - 40 (공부메이트와 같은 계산) */
ok = await run('K) 펼친 창 높이 = 작업영역(1040) - 40 이되 최대 740', { remoteVersion: APP_VERSION }, (c) => {
  return c.created.width === 400 && c.created.height === 740;
}) && ok;

ok = await run('L) 작은 화면(작업영역 700) → 펼친 높이 660 으로 작업표시줄 침범 없음', {
  remoteVersion: APP_VERSION,
  screenHeight: 700
}, (c) => {
  return c.created.width === 400 && c.created.height === 660 && c.bw.bounds.height === 660;
}) && ok;

ok = await run('M) 작은 화면에서 접기 → 펼치기 왕복해도 높이 660 유지', {
  remoteVersion: APP_VERSION,
  screenHeight: 700,
  after: async (fake) => {
    fake.calls.events['win:collapse'](null, true);
    await wait(20);
    fake.calls.collapsedSize = { ...fake.calls.bw.bounds };
    fake.calls.events['win:collapse'](null, false);
    await wait(20);
  }
}, (c) => {
  const mini = c.collapsedSize || {};
  return mini.width === 64 && mini.height === 246 && c.bw.bounds.width === 400 && c.bw.bounds.height === 660;
}) && ok;

console.log(ok ? '\nALL PASS' : '\nSOME FAILED');
process.exit(ok ? 0 : 1);
