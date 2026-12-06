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
checkSyntax('app/app.js');

const html = fs.readFileSync(path.join(root, 'app/index.html'), 'utf8');
const requiredIds = [
  'mini-view', 'main-view', 'btn-expand', 'btn-collapse',
  'btn-pin', 'btn-settings', 'btn-back', 'btn-hide',
  'temp-slider', 'temp-display', 'emotion-chips', 'routine-chips',
  'memo-input', 'btn-save-notion', 'input-notion-token', 'input-notion-db',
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
