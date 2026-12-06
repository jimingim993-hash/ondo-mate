'use strict';

/* 온도 메이트 — 노션 연동 (v1.0.5)
   데이터베이스에 행을 만드는 대신, 일반 노션 페이지 한 곳 아래에
   날짜별 기록을 블록으로 차곡차곡 쌓는다. (PATCH /v1/blocks/{page_id}/children) */

const https = require('node:https');

/* 지민 님의 '🌡️ 나의 온도 기록장' — 설정을 비워 두어도 바로 동작하도록 기본값으로 둔다. */
const DEFAULT_PAGE_ID = '42eda987-170a-81a4-bfc0-e462ac7d5510';
const DEFAULT_PAGE_URL = 'https://app.notion.com/p/42eda987170a81a4bfc0e462ac7d5510';

/* v1.0.5 — 구버전이 저장해 둔 데이터베이스 ID. 지금은 일반 페이지에 쌓으므로
   설정 파일에 이 옛 ID 가 남아 있으면 새 페이지 ID 로 옮겨 준다. */
const LEGACY_PAGE_IDS = ['290da987-170a-804d-b2c0-ff47fe909418'];

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/* 노션 페이지 URL 을 그대로 붙여넣어도 32자리 ID 를 뽑아낸다.
   예) https://app.notion.com/p/42eda987170a81a4bfc0e462ac7d5510?pvs=4
       https://www.notion.so/제목-42eda987170a81a4bfc0e462ac7d5510
       42eda987-170a-81a4-bfc0-e462ac7d5510 */
function cleanNotionId(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  /* URL 이면 마지막 경로 조각에서 32자리 16진수를 찾는다 */
  const fromUrl = value.match(/([0-9a-fA-F]{32})(?:[?#/]|$)/);
  if (fromUrl) return hyphenate(fromUrl[1]);
  const hex = value.replace(/[^a-fA-F0-9]/g, '');
  if (hex.length === 32) return hyphenate(hex);
  return value;
}

function hyphenate(hex) {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/* 옛 데이터베이스 ID(하이픈 유무 모두)인지 */
function isLegacyPageId(raw) {
  const id = cleanNotionId(raw);
  return !!id && LEGACY_PAGE_IDS.includes(id);
}

/* 저장된 값이 비었거나 옛 ID 면 새 페이지 ID 로 바꾼다. 다른 값을 직접 넣은 경우엔 그대로 둔다. */
function resolvePageId(raw) {
  const id = cleanNotionId(raw);
  if (!id || isLegacyPageId(id)) return DEFAULT_PAGE_ID;
  return id;
}

function pageUrlFor(pageId) {
  return pageId === DEFAULT_PAGE_ID
    ? DEFAULT_PAGE_URL
    : `https://app.notion.com/p/${String(pageId).replace(/-/g, '')}`;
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

/* 노션 rich_text 한 칸은 2000자까지 — 길면 나눠 담는다 */
function richText(text) {
  const source = String(text == null ? '' : text);
  const chunks = [];
  const LIMIT = 1900;
  if (!source) return [{ type: 'text', text: { content: '' } }];
  for (let i = 0; i < source.length; i += LIMIT) {
    chunks.push({ type: 'text', text: { content: source.slice(i, i + LIMIT) } });
  }
  return chunks;
}

function weekdayLabel(dateStr) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return WEEKDAYS[d.getDay()] || '';
}

function firstLine(text, max = 140) {
  const line = String(text || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
  if (line.length <= max) return line;
  return `${line.slice(0, max - 1)}…`;
}

/* 지민 님이 정한 저널 형식 (v1.0.4)
   ─ 구분선
   ─ 📅 YYYY-MM-DD (요일) · 감정 (강도/10)   또는  : 제목
   ─ 오늘의 한 줄: "..."
   ─ • 핵심 감정 & 강도: 감정 / n점
   ─ • 생각의 흐름: 본문
   ─ • 자기 돌봄: 활동 목록 */
function buildEntryBlocks(entry) {
  const date = String((entry && entry.date) || '').trim() || todayStr();
  const day = weekdayLabel(date);
  const temp = Math.min(10, Math.max(1, Number((entry && entry.temp)) || 5));
  const emotion = String((entry && entry.emotion) || '').trim();
  const memo = String((entry && entry.memo) || '').trim();
  const title = String((entry && entry.title) || '').trim();
  const routines = Array.isArray(entry && entry.routines)
    ? entry.routines.map((r) => String(r).trim()).filter(Boolean)
    : [];

  const datePart = `📅 ${date}${day ? ` (${day})` : ''}`;
  const heading = title
    ? `${datePart} : ${title}`
    : `${datePart} · ${emotion || '마음 온도'} (${temp}/10)`;

  const quoteLine = firstLine(memo)
    || `오늘 마음 온도는 ${temp}/10. 작은 온도도 적어 두면 나중에 나를 이해하는 지도가 돼요.`;

  const blocks = [
    { object: 'block', type: 'divider', divider: {} },
    {
      object: 'block',
      type: 'heading_3',
      heading_3: { rich_text: richText(heading) }
    },
    {
      object: 'block',
      type: 'quote',
      quote: { rich_text: richText(`오늘의 한 줄: "${quoteLine}"`) }
    },
    {
      object: 'block',
      type: 'bulleted_list_item',
      bulleted_list_item: { rich_text: richText(`핵심 감정 & 강도: ${emotion || '미선택'} / ${temp}점`) }
    },
    {
      object: 'block',
      type: 'bulleted_list_item',
      bulleted_list_item: { rich_text: richText(`생각의 흐름: ${memo || '(아직 적지 않음)'}`) }
    },
    {
      object: 'block',
      type: 'bulleted_list_item',
      bulleted_list_item: {
        rich_text: richText(`자기 돌봄: ${routines.length ? routines.join(', ') : '오늘은 따로 체크한 돌봄 활동이 없어요.'}`)
      }
    }
  ];

  return blocks;
}

function todayStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function pageTitle(page) {
  const props = (page && page.properties) || {};
  for (const key of Object.keys(props)) {
    const prop = props[key];
    if (prop && prop.type === 'title' && Array.isArray(prop.title)) {
      return prop.title.map((t) => t.plain_text || '').join('') || '';
    }
  }
  if (page && Array.isArray(page.title)) {
    return page.title.map((t) => t.plain_text || '').join('') || '';
  }
  return '';
}

function friendlyError(res, pageId) {
  if (!res) return '노션 연결에 실패했어요.';
  if (res.status === 404) {
    return `페이지를 찾을 수 없어요. 노션에서 그 페이지 우측 상단 ··· → 연결 → 온도 메이트 를 추가해 주세요. (${pageId})`;
  }
  if (res.status === 401) return '노션 토큰이 올바르지 않아요. 설정에서 시크릿을 다시 확인해 주세요.';
  if (res.status === 400) return `페이지 ID를 확인해 주세요. 일반 페이지 URL을 그대로 붙여넣어도 돼요. (${res.error || ''})`;
  return res.error || '노션 저장에 실패했어요.';
}

async function testPage(token, rawPageId) {
  const pageId = cleanNotionId(rawPageId) || DEFAULT_PAGE_ID;
  if (!String(token || '').trim()) return { ok: false, error: '노션 통합 시크릿 토큰을 입력해 주세요.' };
  const res = await notionRequest('GET', `/v1/pages/${pageId}`, token);
  if (!res.ok) return { ok: false, error: friendlyError(res, pageId), status: res.status };
  const data = res.data || {};
  const archived = !!data.archived;
  if (archived) return { ok: false, error: '이 페이지는 휴지통에 있어요. 다른 페이지를 골라 주세요.' };
  return { ok: true, title: pageTitle(data) || '노션 페이지', pageId, url: data.url || '' };
}

async function appendEntry(token, rawPageId, entry) {
  const pageId = cleanNotionId(rawPageId) || DEFAULT_PAGE_ID;
  if (!String(token || '').trim()) return { ok: false, error: '설정(⚙️)에서 노션 토큰을 먼저 연결해 주세요.' };
  const children = buildEntryBlocks(entry);
  const res = await notionRequest('PATCH', `/v1/blocks/${pageId}/children`, token, { children });
  if (!res.ok) return { ok: false, error: friendlyError(res, pageId), status: res.status };
  const ids = ((res.data && res.data.results) || []).map((b) => b.id);
  return { ok: true, pageId, blockIds: ids, count: ids.length };
}

module.exports = {
  DEFAULT_PAGE_ID,
  DEFAULT_PAGE_URL,
  LEGACY_PAGE_IDS,
  isLegacyPageId,
  resolvePageId,
  pageUrlFor,
  cleanNotionId,
  notionRequest,
  buildEntryBlocks,
  testPage,
  appendEntry,
  pageTitle,
  todayStr,
  friendlyError
};
