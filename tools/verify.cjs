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
  'btn-test-notion', 'btn-save-notion-cfg', 'toggle-theme', 'toggle-autostart'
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
