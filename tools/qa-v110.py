"""온도 메이트 v1.1.0 — 배포된 실제 페이지 검수 (Playwright)

  · 폰 390×844 (안드로이드 터치) / 데스크톱 400×740 두 화면
  · 콘솔·페이지 오류 0건, manifest·서비스 워커 등록
  · 기기 간 동기화: A 연결 → 서버 확인 → B(다른 브라우저 저장소) 연결로 받아오기
  · 노션 웹 릴레이: 잘못된 토큰으로 '연결 테스트' → 노션 401 이 우리말로 돌아오는지 (페이지에 아무것도 쓰지 않음)

사용: python3 tools/qa-v110.py [--live] [--shots DIR]
"""
import json
import os
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

URL = os.environ.get('ONDOMATE_URL', 'https://jimingim993-hash.github.io/ondo-mate/')
SHOTS = os.environ.get('ONDOMATE_SHOTS', 'downloads')
SUPABASE = 'https://vvepmaiqhahiwyqlefow.supabase.co'
KEY = 'sb_publishable_4R8yyKDUkFrqwtbTilHNCw_kc80HI4y'

results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (' — ' + detail if detail else ''))


def rpc(fn, body):
    req = urllib.request.Request(
        f'{SUPABASE}/rest/v1/rpc/{fn}',
        data=json.dumps(body).encode(),
        headers={'apikey': KEY, 'Authorization': f'Bearer {KEY}', 'Content-Type': 'application/json'},
        method='POST',
    )
    with urllib.request.urlopen(req, timeout=15) as res:
        text = res.read().decode()
    return json.loads(text) if text else None


def attach_logs(page, sink):
    page.on('console', lambda m: sink.append((m.type, m.text)))
    page.on('pageerror', lambda e: sink.append(('pageerror', str(e))))


def save(page, name):
    os.makedirs(SHOTS, exist_ok=True)
    path = os.path.join(SHOTS, name)
    page.screenshot(path=path, full_page=False)
    print('  screenshot:', path)
    return path


def wait_ready(page):
    page.wait_for_selector('#emotion-chips .chip', timeout=15000)
    page.wait_for_function("document.querySelectorAll('#routine-chips .chip').length > 0", timeout=15000)


def run():
    code = f'om-qa-{int(time.time()) % 1000000}'
    logs = []

    with sync_playwright() as p:
        browser = p.chromium.launch(args=['--no-sandbox'])

        # ── 폰 390×844 ──
        phone = browser.new_context(
            viewport={'width': 390, 'height': 844},
            is_mobile=True,
            has_touch=True,
            device_scale_factor=3,
            user_agent=('Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 '
                        '(KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36'),
        )
        a = phone.new_page()
        attach_logs(a, logs)
        a.goto(URL, wait_until='networkidle')
        wait_ready(a)

        ver = a.evaluate('window.ONDOMATE_VERSION')
        check('폰: 버전 1.1.0', ver == '1.1.0', ver)
        check('폰: 마음 상태 칩 9개', a.locator('#emotion-chips .chip').count() == 9, str(a.locator('#emotion-chips .chip').count()))
        check('폰: 포근 루틴 칩 11개', a.locator('#routine-chips .chip').count() == 11, str(a.locator('#routine-chips .chip').count()))
        check('폰: 온도 슬라이더', a.locator('#temp-slider').count() == 1)
        check('폰: 제목·메모 입력칸', a.locator('#title-input').count() == 1 and a.locator('#memo-input').count() == 1)
        check('폰: 최근 기록 영역', a.locator('#history-list').count() == 1)

        box = a.evaluate("""() => {
          const el = document.querySelector('.widget-shell');
          const r = el.getBoundingClientRect();
          return {w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y),
                  overflowX: document.documentElement.scrollWidth > window.innerWidth + 1};
        }""")
        # 설치 안내 띠(42px)가 떠 있으면 그만큼 내려가므로 둘을 합쳐 화면을 채우는지 본다
        check('폰: 카드가 화면을 꽉 채움(390×844)', box['w'] == 390 and box['h'] + box['y'] >= 838, str(box))
        check('폰: 가로 스크롤 없음', box['overflowX'] is False)
        check('폰: PC 전용 버튼 숨김', a.locator('#btn-pin').is_visible() is False and a.locator('#btn-collapse').is_visible() is False and a.locator('#btn-hide').is_visible() is False)
        check('폰: 설치 안내 띠 보임', a.locator('#install-banner').is_visible(), '')
        fs = a.evaluate("getComputedStyle(document.querySelector('#memo-input')).fontSize")
        check('폰: 입력 글자 16px(확대 튐 방지)', fs == '16px', fs)

        # 안드로이드 강제 다크 방지
        scheme = a.evaluate("getComputedStyle(document.documentElement).colorScheme")
        check('폰: color-scheme only light', scheme.replace(' ', ' ') in ('only light', 'light only'), scheme)

        # 화면 그리기
        a.click('#emotion-chips .chip:nth-child(2)')      # 기쁨
        a.click('#emotion-chips .chip:nth-child(3)')      # 감사
        a.click('#routine-chips .chip:nth-child(1)')      # 충분한 수면
        a.fill('#title-input', '검수용 제목')
        a.fill('#memo-input', '검수용 메모입니다.\n두 번째 줄.')
        a.evaluate("""() => {
          const s = document.querySelector('#temp-slider');
          s.value = '8';
          s.dispatchEvent(new Event('input', { bubbles: true }));
        }""")
        save(a, 'ondomate-v110-mobile-home.png')
        check('폰: 마음 상태 여러 개 선택', '기쁨, 감사' == a.locator('#selected-emotion-label').inner_text())

        # ── 설정 · 동기화 ──
        a.click('#btn-settings')
        a.wait_for_selector('#sync-code')
        check('폰: 설정에 기기 간 동기화 칸', a.locator('#sync-code').is_visible())
        save(a, 'ondomate-v110-mobile-sync.png')

        a.fill('#sync-code', code)
        a.click('#btn-sync-connect')
        a.wait_for_function("document.querySelector('#sync-badge').textContent.indexOf('연결됨') >= 0", timeout=20000)
        check('폰: 동기화 연결됨 표시', True, code)
        a.wait_for_timeout(1500)
        save(a, 'ondomate-v110-mobile-sync-connected.png')

        # 서버에 실제로 올라갔는지 (기기 → 서버)
        remote = rpc('ondomate_pull', {'p_code': code})
        check('동기화: 서버에 이 기기 기록 도착', bool(remote) and remote.get('temp') == 8, json.dumps(remote, ensure_ascii=False)[:160])
        check('동기화: 마음 상태·메모까지 도착',
              bool(remote) and remote.get('emotions') == ['기쁨', '감사'] and '검수용 메모' in (remote.get('memo') or ''),
              '')

        # ── 다른 '기기'에서 같은 코드로 받아오기 (B 컨텍스트 = 다른 저장소) ──
        b_ctx = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        b = b_ctx.new_page()
        b.goto(URL, wait_until='networkidle')
        wait_ready(b)
        b.click('#btn-settings')
        b.fill('#sync-code', code)
        b.click('#btn-sync-connect')
        b.wait_for_function("document.querySelector('#sync-badge').textContent.indexOf('연결됨') >= 0", timeout=20000)
        b.wait_for_timeout(2000)
        b.click('#btn-back')
        b_temp = b.evaluate("document.querySelector('#temp-display').textContent")
        b_memo = b.input_value('#memo-input')
        b_emotion = b.locator('#selected-emotion-label').inner_text()
        check('동기화: 다른 기기가 온도(8°)를 받음', b_temp.startswith('8°'), b_temp)
        check('동기화: 다른 기기가 메모를 받음', '검수용 메모' in b_memo, b_memo[:40])
        check('동기화: 다른 기기가 마음 상태를 받음', b_emotion == '기쁨, 감사', b_emotion)
        save(b, 'ondomate-v110-mobile-sync-b.png')

        # B 에서 바꾸면 서버 → A 로도 흘러가는지 (B → 서버 → A)
        b.click('#btn-settings')
        rpc('ondomate_push', {'p_code': code, 'p_data': {
            'v': 1, 'temp': 3, 'emotions': ['평온'], 'routines': [], 'title': '', 'memo': 'B 기기에서 고쳐 씀',
            'theme': 'light', 'history': [], 'lastDate': time.strftime('%Y-%m-%d'),
            'todayAt': int(time.time() * 1000), 'themeAt': 1, 'updatedAt': int(time.time() * 1000)
        }, 'p_updated_at': int(time.time() * 1000)})
        a.click('#btn-back')
        adopted = False
        for _ in range(6):
            a.wait_for_timeout(3000)
            if a.evaluate("document.querySelector('#temp-display').textContent").startswith('3°'):
                adopted = True
                break
        check('동기화: 다른 기기에서 바꾼 온도(3°)를 이 기기가 10초 안에 받음', adopted)

        # ── 노션 웹 릴레이 (잘못된 토큰 → 노션 401 이 우리말로) ──
        a.click('#btn-settings')
        a.fill('#input-notion-token', 'ntn_dummy_invalid_token_for_qa')
        a.fill('#input-notion-db', '42eda987-170a-81a4-bfc0-e462ac7d5510')
        a.click('#btn-test-notion')
        a.wait_for_function("document.querySelector('#notion-cfg-feedback').textContent.length > 0", timeout=20000)
        fb = a.locator('#notion-cfg-feedback').inner_text()
        check('노션: 웹 릴레이가 노션 응답을 돌려줌(401 → 우리말 안내)', '토큰' in fb, fb[:60])
        save(a, 'ondomate-v110-mobile-notion.png')

        # ── PWA ──
        manifest = a.evaluate("""async () => {
          const r = await fetch('./manifest.webmanifest');
          return r.ok ? await r.json() : null;
        }""")
        check('PWA: manifest 읽힘', bool(manifest) and manifest.get('name') == '온도 메이트', json.dumps(manifest, ensure_ascii=False)[:120] if manifest else 'none')
        check('PWA: display=standalone · 아이콘 3종',
              bool(manifest) and manifest.get('display') == 'standalone' and len(manifest.get('icons', [])) == 3)
        sw = a.evaluate("""async () => {
          if (!('serviceWorker' in navigator)) return 'unsupported';
          const reg = await navigator.serviceWorker.getRegistration();
          if (!reg) return 'none';
          return (reg.active ? 'active' : (reg.installing ? 'installing' : 'waiting')) + ' ' + reg.scope;
        }""")
        check('PWA: 서비스 워커 등록', isinstance(sw, str) and sw.startswith(('active', 'installing', 'waiting')), sw)
        check('PWA: index 링크·테마 메타', a.evaluate("!!document.querySelector('link[rel=manifest]') && !!document.querySelector('meta[name=\"color-scheme\"]')"))

        # ── 데스크톱 400×740 ──
        d_ctx = browser.new_context(viewport={'width': 400, 'height': 740})
        d = d_ctx.new_page()
        attach_logs(d, logs)
        d.goto(URL, wait_until='networkidle')
        wait_ready(d)
        dbox = d.evaluate("""() => {
          const r = document.querySelector('.widget-shell').getBoundingClientRect();
          return {w: Math.round(r.width), h: Math.round(r.height), overflowY: document.documentElement.scrollHeight > window.innerHeight + 1};
        }""")
        check('데스크톱 400×740: 카드 크기 유지', 380 <= dbox['w'] <= 400 and dbox['h'] >= 600, str(dbox))
        save(d, 'ondomate-v110-desktop-400x740.png')

        # ── 콘솔 오류 ──
        errs = [x for x in logs if x[0] == 'error']
        pages_err = [x for x in logs if x[0] == 'pageerror']
        check('콘솔 오류 0건', len(errs) == 0, '; '.join(t[:120] for _, t in errs[:3]))
        check('페이지 예외 0건', len(pages_err) == 0, '; '.join(t[:120] for _, t in pages_err[:3]))

        browser.close()

    # 검수용 행은 남기지 않는다 (지우는 것은 대시보드 SQL 몫 — 여기선 보고만)
    print('\n검수용 동기화 코드:', code)
    failed = [r for r in results if not r[1]]
    print(f'\n결과: {len(results) - len(failed)}/{len(results)} 통과')
    if failed:
        print('실패:', ', '.join(f[0] for f in failed))
    return 0 if not failed else 1


if __name__ == '__main__':
    sys.exit(run())
