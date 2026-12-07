'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

function checkSyntax(relPath) {
  const full = path.join(root, relPath);
  const code = fs.readFileSync(full, 'utf8');
  new vm.Script(code, { filename: relPath });
  console.log('[OK] syntax:', relPath);
}

checkSyntax('electron/main.js');
checkSyntax('electron/preload.js');
checkSyntax('electron/notion.js');
checkSyntax('app/app.js');

/* 노션 블록 형식 점검 (v1.0.4: 일반 페이지에 날짜별 누적) */
const notion = require('../electron/notion.js');

const urlId = notion.cleanNotionId('https://app.notion.com/p/42eda987170a81a4bfc0e462ac7d5510?pvs=4');
if (urlId !== '42eda987-170a-81a4-bfc0-e462ac7d5510') {
  throw new Error(`URL -> ID 변환 실패: ${urlId}`);
}
const bareId = notion.cleanNotionId('42eda987170a81a4bfc0e462ac7d5510');
if (bareId !== '42eda987-170a-81a4-bfc0-e462ac7d5510') {
  throw new Error(`32자리 ID -> 하이픈 변환 실패: ${bareId}`);
}
console.log('[OK] notion page id extraction (URL · 32자리)')

const sample = notion.buildEntryBlocks({
  date: '2026-12-06',
  temp: 6,
  emotion: '무기력',
  routines: ['충분한 수면', '명상'],
  memo: '오늘은 조금 가라앉았다.\n그래도 밥은 챙겨 먹었다.',
  title: ''
});
const types = sample.map((b) => b.type);
const expected = ['divider', 'heading_3', 'quote', 'bulleted_list_item', 'bulleted_list_item', 'bulleted_list_item'];
if (JSON.stringify(types) !== JSON.stringify(expected)) {
  throw new Error(`블록 순서가 다름: ${types.join(', ')}`);
}
const textOf = (b) => {
  const payload = b[b.type];
  return (payload.rich_text || []).map((t) => t.text && t.text.content).join('');
};
const heading = textOf(sample[1]);
if (heading !== '📅 2026-12-06 (일) · 무기력 (6/10)') {
  throw new Error(`제목 형식이 다름: ${heading}`);
}
const quote = textOf(sample[2]);
if (quote !== '오늘의 한 줄: "오늘은 조금 가라앉았다."') {
  throw new Error(`한 줄 형식이 다름: ${quote}`);
}
if (textOf(sample[3]) !== '핵심 감정 & 강도: 무기력 / 6점') {
  throw new Error(`감정 줄이 다름: ${textOf(sample[3])}`);
}
if (!textOf(sample[4]).startsWith('생각의 흐름: 오늘은 조금 가라앉았다.')) {
  throw new Error(`본문 줄이 다름: ${textOf(sample[4])}`);
}
if (textOf(sample[5]) !== '자기 돌봄: 충분한 수면, 명상') {
  throw new Error(`돌봄 줄이 다름: ${textOf(sample[5])}`);
}

const titled = notion.buildEntryBlocks({ date: '2026-12-06', temp: 8, emotion: '기쁨', title: '작은 성공의 날', memo: '', routines: [] });
if (textOf(titled[1]) !== '📅 2026-12-06 (일) : 작은 성공의 날') {
  throw new Error(`제목 입력 형식이 다름: ${textOf(titled[1])}`);
}
console.log('[OK] 노션 기록 블록 형식 (구분선·제목·한 줄·감정·본문·돌봄)');

const html = fs.readFileSync(path.join(root, 'app/index.html'), 'utf8');
const requiredIds = [
  'mini-view', 'main-view', 'btn-expand', 'btn-collapse',
  'btn-pin', 'btn-settings', 'btn-back', 'btn-hide',
  'temp-slider', 'temp-display', 'emotion-chips', 'routine-chips',
  'memo-input', 'btn-save-notion', 'input-notion-token', 'input-notion-db',
  'title-input',
  'btn-test-notion', 'btn-save-notion-cfg', 'toggle-theme', 'toggle-autostart',
  /* v1.1.0 — 기기 간 동기화 · 앱 설치 */
  'sync-badge',
  'sync-code', 'btn-sync-connect', 'btn-sync-random', 'btn-sync-now',
  'btn-sync-copy', 'btn-sync-off', 'sync-hint', 'sync-when', 'sync-feedback',
  'install-banner', 'btn-install', 'btn-install-banner', 'update-chip', 'toast'
];

for (const id of requiredIds) {
  if (!html.includes(`id="${id}"`)) {
    throw new Error(`Missing element id="${id}" in app/index.html`);
  }
}
console.log(`[OK] all ${requiredIds.length} UI IDs present in app/index.html`);

for (const icon of ['build/icon.png', 'build/icon.ico', 'build/tray.png']) {
  if (!fs.existsSync(path.join(root, icon))) {
    throw new Error(`Missing icon: ${icon}`);
  }
}
console.log('[OK] icons present');

/* ── v1.0.5: 버전 표기 일치 · 자동 업데이트 배선 · 노션 ID 마이그레이션 ── */
const EXPECTED_VERSION = '1.1.0';
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const mainSrc = fs.readFileSync(path.join(root, 'electron/main.js'), 'utf8');
const preloadSrc = fs.readFileSync(path.join(root, 'electron/preload.js'), 'utf8');
const appJsSrc = fs.readFileSync(path.join(root, 'app/app.js'), 'utf8');

const mainVersion = (mainSrc.match(/const APP_VERSION = '([0-9.]+)'/) || [])[1];
const preloadVersion = (preloadSrc.match(/version: '([0-9.]+)'/) || [])[1];
if (pkg.version !== EXPECTED_VERSION) throw new Error(`package.json 버전이 ${EXPECTED_VERSION} 이 아님: ${pkg.version}`);
if (mainVersion !== pkg.version) throw new Error(`main.js APP_VERSION 불일치: ${mainVersion}`);
if (preloadVersion !== pkg.version) throw new Error(`preload.js version 불일치: ${preloadVersion}`);
if (!html.includes(`data-app-version="${pkg.version}"`)) throw new Error('index.html 에 data-app-version 이 없음');
if (!appJsSrc.includes(`ONDOMATE_VERSION = '${pkg.version}'`)) throw new Error('app.js ONDOMATE_VERSION 불일치');
if (!html.includes(`온도 메이트 v${pkg.version}`)) throw new Error('index.html 설정 화면 버전 표기가 다름');
console.log(`[OK] version ${pkg.version} (package.json · main · preload · index · app.js)`);

/* ── v1.0.6: 접힘 캡슐·펼침 여백을 공부메이트와 같게 ── */
const cssSrc = fs.readFileSync(path.join(root, 'app/styles.css'), 'utf8');
const miniBlock = (cssSrc.match(/\.mini-view\s*\{([^}]*)\}/) || [])[1];
if (!miniBlock) throw new Error('.mini-view 규칙을 찾지 못함');
for (const needle of [
  'position: fixed',
  'right: 3px',
  'top: 50%',
  'transform: translateY(-50%)',
  'width: 58px',
  'height: auto',
  'padding: 12px 6px',
  'gap: 9px',
  'border-radius: 18px'
]) {
  if (!miniBlock.includes(needle)) throw new Error(`.mini-view 에 '${needle}' 가 없음 (공부메이트 .mini 와 같은 캡슐)`);
}
if (/width:\s*100%/.test(miniBlock) || /height:\s*100%/.test(miniBlock)) {
  throw new Error('.mini-view 가 아직 64×246 창을 다 채우는 막대 (width/height: 100%)');
}
if (!/body\s*\{[^}]*padding:\s*6px/.test(cssSrc)) {
  throw new Error('body 바깥 여백 6px 이 없음 (공부메이트 .shell padding:6px 와 같은 카드 크기)');
}
if (!/function expandedHeightFor\s*\(\s*area\s*\)/.test(mainSrc)) throw new Error('main.js 에 expandedHeightFor 가 없음');
if (!/Math\.min\(WIN_H,\s*h - 40\)/.test(mainSrc)) throw new Error('펼친 높이 계산이 Math.min(WIN_H, 작업영역 - 40) 이 아님');
const heightUses = (mainSrc.match(/expandedHeightFor\(/g) || []).length;
if (heightUses < 4) throw new Error(`expandedHeightFor 사용처가 ${heightUses}곳뿐 (createWindow·setCollapsed·saveState 모두 필요)`);
console.log('[OK] v1.0.6 — 접힘 캡슐 58px×내용높이·18px 둥글게, 펼침 여백 6px·높이 Math.min(WIN_H, 작업영역-40)');

for (const needle of [
  'https://jimingim993-hash.github.io/ondo-mate/',
  "before-input-event",
  'hardReload',
  'checkRemoteUpdate',
  'AUTO_UPDATE_MS',
  'api.github.com/repos/jimingim993-hash/ondo-mate/releases/latest',
  'OndoMate-Setup-',
  '화면 새로고침 (F5)'
]) {
  if (!mainSrc.includes(needle)) throw new Error(`main.js 에 ${needle} 배선이 없음`);
}
console.log('[OK] F5 · 5분 웹 갱신 · GitHub 릴리스 exe 업데이트 배선');

const LEGACY_ID = '290da987-170a-804d-b2c0-ff47fe909418';
if (notion.resolvePageId(LEGACY_ID) !== notion.DEFAULT_PAGE_ID) throw new Error('하이픈 있는 옛 DB ID 마이그레이션 실패');
if (notion.resolvePageId('290da987170a804db2c0ff47fe909418') !== notion.DEFAULT_PAGE_ID) throw new Error('32자리 옛 DB ID 마이그레이션 실패');
if (notion.resolvePageId(`https://www.notion.so/old-290da987170a804db2c0ff47fe909418`) !== notion.DEFAULT_PAGE_ID) throw new Error('옛 DB URL 마이그레이션 실패');
if (notion.resolvePageId('') !== notion.DEFAULT_PAGE_ID) throw new Error('빈 값 → 기본 페이지 ID 실패');
if (notion.resolvePageId('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee') !== 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee') throw new Error('직접 지정한 페이지 ID 를 덮어씀');
if (notion.pageUrlFor(notion.DEFAULT_PAGE_ID) !== notion.DEFAULT_PAGE_URL) throw new Error('기본 페이지 URL 불일치');
console.log('[OK] 노션 옛 DB ID → 새 페이지 ID 마이그레이션');

/* ── v1.0.7: 마음 상태 여러 개 고르기 ── */
{
  const blocks = notion.buildEntryBlocks({ date: '2026-12-06', temp: 7, emotion: '기쁨, 감사', emotions: ['기쁨', '감사'], title: '', memo: '', routines: ['명상', '운동'] });
  const text = JSON.stringify(blocks);
  if (!text.includes('기쁨, 감사')) throw new Error('여러 감정이 노션 블록에 들어가지 않음');
  if (!text.includes('명상') || !text.includes('운동')) throw new Error('여러 루틴이 노션 블록에 들어가지 않음');
  const ui = fs.readFileSync(path.join(root, 'app/app.js'), 'utf8');
  if (!/emotions:\s*\[\]/.test(ui) || !ui.includes('state.emotions.includes(item.name)')) throw new Error('마음 상태 다중 선택 코드 없음');
  console.log('[OK] 마음 상태·포근 루틴 여러 개 고르기 (노션 블록 포함)');
}

/* ── v1.1.0: 폰·패드 앱(PWA) + 기기 간 자동 동기화 + 노션 웹 릴레이 ── */
{
  for (const rel of ['app/manifest.webmanifest', 'app/sw.js', 'app/icons/icon-192.png', 'app/icons/icon-512.png', 'app/icons/icon-512-maskable.png']) {
    if (!fs.existsSync(path.join(root, rel))) throw new Error(`PWA 파일이 없음: ${rel}`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'app/manifest.webmanifest'), 'utf8'));
  if (manifest.name !== '온도 메이트') throw new Error(`manifest name 이 다름: ${manifest.name}`);
  if (manifest.display !== 'standalone') throw new Error('manifest display 가 standalone 이 아님');
  if (!Array.isArray(manifest.icons) || manifest.icons.length < 2) throw new Error('manifest 아이콘 부족');
  const iconSizes = manifest.icons.map((i) => i.sizes).join(',');
  if (!iconSizes.includes('192x192') || !iconSizes.includes('512x512')) throw new Error('manifest 아이콘 크기 192·512 없음');

  const sw = fs.readFileSync(path.join(root, 'app/sw.js'), 'utf8');
  if (!sw.includes('ondomate-v110')) throw new Error('sw.js 캐시 이름이 ondomate-v110 이 아님');
  if (!/ALWAYS_FRESH/.test(sw) || !sw.includes("cache: 'no-store'")) throw new Error('sw.js 가 새 파일을 네트워크에서 먼저 받지 않음');

  if (!html.includes('href="manifest.webmanifest"')) throw new Error('index.html 에 manifest 링크 없음');
  if (!html.includes('name="color-scheme" content="only light"')) throw new Error('안드로이드 강제 다크 방지 meta(color-scheme only light) 없음');
  if (!/color-scheme:\s*only light/.test(cssSrc)) throw new Error('styles.css 에 color-scheme: only light 없음');
  if (!/display-mode:\s*standalone/.test(cssSrc)) throw new Error('styles.css 에 standalone 전체화면 규칙 없음');
  if (!/pointer:\s*coarse/.test(cssSrc)) throw new Error('styles.css 에 폰(터치) 전용 반응형 규칙 없음');

  /* 동기화 — 공부메이트와 같은 Supabase · 코드 일치 RPC */
  for (const needle of ['ondomate_pull', 'ondomate_push', 'vvepmaiqhahiwyqlefow.supabase.co', 'makeSyncCode', 'syncPush', 'syncPull', 'SYNC_PULL_MS']) {
    if (!appJsSrc.includes(needle)) throw new Error(`app.js 에 ${needle} 동기화 배선 없음`);
  }
  /* 12자 랜덤 코드 (om-xxxx-xxxx-xxxx) */
  if (!/om-\$\{s\.slice\(0, 4\)\}/.test(appJsSrc)) throw new Error('동기화 코드 형식(om-xxxx-xxxx-xxxx)이 아님');
  /* 5분마다 새 버전 확인 */
  if (!/UPDATE_MS = 5 \* 60 \* 1000/.test(appJsSrc) || !appJsSrc.includes('checkAppUpdate')) throw new Error('5분 주기 새 버전 확인 없음');
  /* 웹은 노션을 Edge Function 릴레이로 부른다 */
  if (!appJsSrc.includes('/functions/v1/ondomate-notion-proxy')) throw new Error('노션 CORS 릴레이 함수 주소가 없음');
  for (const needle of ['loadSync', 'saveSync']) {
    if (!preloadSrc.includes(needle)) throw new Error(`preload.js 에 ${needle} 브리지 없음`);
  }
  if (!mainSrc.includes("'sync:load'") || !mainSrc.includes('sync-config.json')) throw new Error('main.js 에 동기화 코드 파일 저장 없음');

  /* 시크릿 하드코딩 금지 — 노션 통합 시크릿이 코드·설정에 들어가면 안 된다 */
  const allAppSrc = ['app/app.js', 'app/index.html', 'app/styles.css', 'app/sw.js', 'electron/main.js', 'electron/preload.js', 'electron/notion.js']
    .map((rel) => fs.readFileSync(path.join(root, rel), 'utf8')).join('\n');
  if (/ntn_[A-Za-z0-9]{10,}/.test(allAppSrc) || /secret_[A-Za-z0-9]{20,}/.test(allAppSrc)) {
    throw new Error('노션 통합 시크릿이 코드에 하드코딩되어 있음');
  }

  const fnPath = path.join(root, 'supabase/functions/ondomate-notion-proxy/index.ts');
  if (!fs.existsSync(fnPath)) throw new Error('노션 릴레이 Edge Function 소스가 없음');
  const fn = fs.readFileSync(fnPath, 'utf8');
  for (const needle of ["action === 'test'", "action === 'append'", 'api.notion.com', 'Access-Control-Allow-Origin']) {
    if (!fn.includes(needle)) throw new Error(`Edge Function 에 ${needle} 없음`);
  }
  const sqlPath = path.join(root, 'supabase/ondomate_sync.sql');
  if (!fs.existsSync(sqlPath)) throw new Error('동기화 SQL 이 없음');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  for (const needle of ['ondomate_sync', 'ondomate_pull', 'ondomate_push', 'security definer', 'enable row level security']) {
    if (!sql.includes(needle)) throw new Error(`ondomate_sync.sql 에 ${needle} 없음`);
  }
  console.log('[OK] v1.1.0 — PWA(manifest·sw·아이콘·폰 전체화면·강제다크 방지) · 기기 간 동기화 · 노션 릴레이');
}
