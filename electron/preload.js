'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ondomate', {
  isDesktop: true,
  platform: process.platform,
  version: '1.1.0',

  /* 로컬 데이터 & 노션 설정 */
  load: () => ipcRenderer.invoke('data:load'),
  save: (json) => ipcRenderer.send('data:save', json),
  loadNotionConfig: () => ipcRenderer.invoke('notion:loadConfig'),
  saveNotionConfig: (cfg) => ipcRenderer.invoke('notion:saveConfig', cfg),

  /* 기기 간 동기화 코드 (v1.1.0) — 내장 화면과 웹 화면이 같은 코드를 쓴다 */
  loadSync: () => ipcRenderer.invoke('sync:load'),
  saveSync: (cfg) => ipcRenderer.send('sync:save', cfg),

  /* 노션 API */
  testNotion: (cfg) => ipcRenderer.invoke('notion:test', cfg),
  saveNotionEntry: (entry) => ipcRenderer.invoke('notion:saveEntry', entry),

  /* 창 제어 */
  setCollapsed: (v) => ipcRenderer.send('win:collapse', !!v),
  isCollapsed: () => ipcRenderer.invoke('win:isCollapsed'),
  onCollapsed: (cb) => ipcRenderer.on('collapsed', (_e, v) => cb(!!v)),
  dragStart: () => ipcRenderer.send('win:dragStart'),
  dragEnd: () => ipcRenderer.send('win:dragEnd'),

  togglePin: () => ipcRenderer.invoke('win:togglePin'),
  isPinned: () => ipcRenderer.invoke('win:isPinned'),
  onPinChanged: (cb) => ipcRenderer.on('pin-changed', (_e, v) => cb(!!v)),

  getAutoStart: () => ipcRenderer.invoke('app:getAutoStart'),
  setAutoStart: (v) => ipcRenderer.invoke('app:setAutoStart', !!v),
  onAutoStartChanged: (cb) => ipcRenderer.on('autostart-changed', (_e, v) => cb(!!v)),

  hideToTray: () => ipcRenderer.send('win:hide'),
  quit: () => ipcRenderer.send('app:quit')
});
