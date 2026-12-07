// 온도 메이트 OndoMate v1.1.0 — 노션 CORS 릴레이 (Supabase Edge Function)
//
// 브라우저(PWA·폰·패드)는 api.notion.com 을 직접 부를 수 없다(CORS 헤더 없음).
// 이 함수는 클라이언트가 보낸 통합 시크릿(token)과 페이지 ID 를 그대로 들고
// api.notion.com 에 대신 요청하고 결과만 돌려준다.
//
//  · 토큰은 어디에도 저장하지 않는다(요청 처리 중 메모리에만 잠깐 머문다).
//  · 노션 블록 형식은 PC 앱(electron/notion.js)의 '🌡️ 나의 온도 기록장' 서식과 같다.
//  · action 은 test / append 두 가지뿐이고, 그 밖의 경로로는 노션을 부르지 않는다.
//
// 배포: Supabase 대시보드 → Edge Functions → ondomate-notion-proxy (verify JWT 끔)

const NOTION_VERSION = '2022-06-28';
const DEFAULT_PAGE_ID = '42eda987-170a-81a4-bfc0-e462ac7d5510';
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const MAX_BODY = 20000;

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400'
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function cleanNotionId(raw: unknown): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  const fromUrl = value.match(/([0-9a-fA-F]{32})(?:[?#/]|$)/);
  if (fromUrl) return hyphenate(fromUrl[1]);
  const hex = value.replace(/[^a-fA-F0-9]/g, '');
  if (hex.length === 32) return hyphenate(hex);
  return '';
}

function hyphenate(hex: string) {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/* 노션 rich_text 한 칸은 2000자까지 — 길면 나눠 담는다 */
function richText(text: unknown) {
  const source = String(text == null ? '' : text);
  const LIMIT = 1900;
  if (!source) return [{ type: 'text', text: { content: '' } }];
  const out: any[] = [];
  for (let i = 0; i < source.length; i += LIMIT) {
    out.push({ type: 'text', text: { content: source.slice(i, i + LIMIT) } });
  }
  return out;
}

function weekdayLabel(dateStr: string) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return WEEKDAYS[d.getDay()] || '';
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function firstLine(text: unknown, max = 140) {
  const line = String(text || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

/* PC 앱(electron/notion.js buildEntryBlocks)과 똑같은 기록 서식 */
function buildEntryBlocks(entry: any) {
  const date = String((entry && entry.date) || '').trim() || todayStr();
  const day = weekdayLabel(date);
  const temp = Math.min(10, Math.max(1, Number(entry && entry.temp) || 5));
  const emotion = String((entry && entry.emotion) || '').trim().slice(0, 200);
  const memo = String((entry && entry.memo) || '').trim().slice(0, 4000);
  const title = String((entry && entry.title) || '').trim().slice(0, 200);
  const routines = Array.isArray(entry && entry.routines)
    ? entry.routines.map((r: unknown) => String(r).trim()).filter(Boolean).slice(0, 20)
    : [];

  const datePart = `📅 ${date}${day ? ` (${day})` : ''}`;
  const heading = title
    ? `${datePart} : ${title}`
    : `${datePart} · ${emotion || '마음 온도'} (${temp}/10)`;

  const quoteLine = firstLine(memo)
    || `오늘 마음 온도는 ${temp}/10. 작은 온도도 적어 두면 나중에 나를 이해하는 지도가 돼요.`;

  return [
    { object: 'block', type: 'divider', divider: {} },
    { object: 'block', type: 'heading_3', heading_3: { rich_text: richText(heading) } },
    { object: 'block', type: 'quote', quote: { rich_text: richText(`오늘의 한 줄: "${quoteLine}"`) } },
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
}

async function notionRequest(method: string, apiPath: string, token: string, body?: unknown) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(`https://api.notion.com${apiPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': NOTION_VERSION,
        'Content-Type': 'application/json'
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal
    });
    const text = await res.text();
    let parsed: any = {};
    try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = {}; }
    if (res.ok) return { ok: true, status: res.status, data: parsed };
    return { ok: false, status: res.status, error: parsed.message || `HTTP ${res.status}`, code: parsed.code };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 0, error: message || '네트워크 연결 오류' };
  } finally {
    clearTimeout(timer);
  }
}

function pageTitle(page: any) {
  const props = (page && page.properties) || {};
  for (const key of Object.keys(props)) {
    const prop = props[key];
    if (prop && prop.type === 'title' && Array.isArray(prop.title)) {
      return prop.title.map((t: any) => t.plain_text || '').join('') || '';
    }
  }
  if (page && Array.isArray(page.title)) {
    return page.title.map((t: any) => t.plain_text || '').join('') || '';
  }
  return '';
}

function friendlyError(res: any, pageId: string) {
  if (!res) return '노션 연결에 실패했어요.';
  if (res.status === 404) {
    return `페이지를 찾을 수 없어요. 노션에서 그 페이지 우측 상단 ··· → 연결 → 온도 메이트 를 추가해 주세요. (${pageId})`;
  }
  if (res.status === 401) return '노션 토큰이 올바르지 않아요. 설정에서 시크릿을 다시 확인해 주세요.';
  if (res.status === 400) return `페이지 ID를 확인해 주세요. 일반 페이지 URL을 그대로 붙여넣어도 돼요. (${res.error || ''})`;
  if (res.status === 403) return '이 페이지에 대한 권한이 없어요. 노션에서 통합을 페이지에 연결했는지 확인해 주세요.';
  if (res.status === 429) return '노션 요청이 잠깐 몰렸어요. 조금 뒤에 다시 시도해 주세요.';
  return res.error || '노션 저장에 실패했어요.';
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'POST 로 불러 주세요.' }, 405);

  const raw = await req.text();
  if (raw.length > MAX_BODY) return json({ ok: false, error: '보낸 내용이 너무 커요.' }, 413);

  let payload: any;
  try { payload = JSON.parse(raw || '{}'); } catch { return json({ ok: false, error: 'JSON 형식이 올바르지 않아요.' }, 400); }

  const action = String(payload.action || '').trim();
  const token = String(payload.token || '').trim();
  const pageId = cleanNotionId(payload.pageId) || DEFAULT_PAGE_ID;

  if (!/^(ntn_|secret_)/.test(token) || token.length > 200) {
    return json({ ok: false, error: '노션 통합 시크릿(ntn_… 또는 secret_…)을 넣어 주세요.' }, 400);
  }

  if (action === 'test') {
    const res = await notionRequest('GET', `/v1/pages/${pageId}`, token);
    if (!res.ok) return json({ ok: false, error: friendlyError(res, pageId), status: res.status }, 200);
    const data: any = res.data || {};
    if (data.archived) return json({ ok: false, error: '이 페이지는 휴지통에 있어요. 다른 페이지를 골라 주세요.' }, 200);
    return json({ ok: true, title: pageTitle(data) || '노션 페이지', pageId, url: data.url || '' }, 200);
  }

  if (action === 'append') {
    const children = buildEntryBlocks(payload.entry || {});
    const res = await notionRequest('PATCH', `/v1/blocks/${pageId}/children`, token, { children });
    if (!res.ok) return json({ ok: false, error: friendlyError(res, pageId), status: res.status }, 200);
    const ids = (((res.data && res.data.results) || []) as any[]).map((b) => b.id);
    return json({ ok: true, pageId, blockIds: ids, count: ids.length }, 200);
  }

  return json({ ok: false, error: '알 수 없는 요청이에요 (action: test | append).' }, 400);
});
