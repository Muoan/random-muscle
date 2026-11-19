#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
导出抖音浏览器会话密钥（websign_env.json）—— python + playwright 版

插件默认用 tools/dump_env.cjs（puppeteer，云崽自带）自动导出，
只有 puppeteer 不可用时才会退回这个脚本。

用法：
    pip install playwright && playwright install chromium
    python3 tools/dump_env.py --cookie-file config/cookie.txt --out lib/reverse/websign_env.json
"""
import asyncio, json, sys, os, argparse
from playwright.async_api import async_playwright

DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
TARGET_URL = 'https://www.douyin.com/user/self?from_tab_name=main&showSubTab=favorite_folder&showTab=favorite_collection'
CHROME_CANDIDATES = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/mys-chromium/chrome',
]


def parse_args():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cookie', default='', help='cookie 文件路径，或直接给 cookie 字符串')
    ap.add_argument('--cookie-file', default='', help='cookie 文件路径')
    ap.add_argument('--out', default=None, help='输出 websign_env.json')
    ap.add_argument('--bin', default='', help='chromium 可执行文件')
    ap.add_argument('--timeout', type=int, default=60000)
    return ap.parse_args()


def find_chrome(explicit):
    for item in [explicit] + CHROME_CANDIDATES:
        if item and os.path.exists(item):
            return item
    return ''


def read_cookie(args):
    text = args.cookie or ''
    path = args.cookie_file or (text if text and '=' not in text else '')
    if path:
        if not os.path.exists(path):
            raise SystemExit('cookie 文件不存在: ' + path)
        with open(path, encoding='utf-8') as f:
            text = f.read()
    text = '; '.join(part.strip() for part in text.replace('\r', '\n').replace('\n', ';').split(';') if part.strip())
    if not text:
        raise SystemExit('cookie 为空')
    return text


def parse_cookies(txt):
    out = []
    for pair in txt.split(';'):
        pair = pair.strip()
        if not pair or '=' not in pair:
            continue
        k, v = pair.split('=', 1)
        out.append({'name': k.strip(), 'value': v.strip(), 'domain': '.douyin.com', 'path': '/'})
    return out


async def main():
    args = parse_args()
    out = args.out or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib', 'reverse', 'websign_env.json')
    txt = read_cookie(args)
    bin_path = find_chrome(args.bin)

    launch_kwargs = {
        'headless': True,
        'args': ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled', '--window-size=1920,1080'],
    }
    if bin_path:
        launch_kwargs['executable_path'] = bin_path

    async with async_playwright() as p:
        browser = await p.chromium.launch(**launch_kwargs)
        ctx = await browser.new_context(user_agent=DEFAULT_UA, viewport={'width': 1920, 'height': 1080}, locale='zh-CN')
        await ctx.add_cookies(parse_cookies(txt))
        page = await ctx.new_page()
        try:
            await page.goto(TARGET_URL, wait_until='domcontentloaded', timeout=args.timeout)
        except Exception as e:
            print('[dump_env] 打开页面超时，继续尝试:', e, file=sys.stderr)

        for _ in range(20):
            await page.wait_for_timeout(1500)
            state = await page.evaluate("""() => {
                let uid = ''
                try { uid = String((window.SSR_RENDER_DATA?.app?.odin?.user_id) || '') } catch (e) {}
                return { sdk: !!window.securitySDK || !!localStorage.getItem('web_runtime_security_uid'), uid }
            }""")
            if state.get('sdk') and state.get('uid'):
                break

        info = await page.evaluate("""() => {
            const out = {localStorage: {}, cookie: document.cookie, href: location.href, ua: navigator.userAgent};
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                out.localStorage[k] = localStorage.getItem(k);
            }
            try { out.ssr_user_id = String(window.SSR_RENDER_DATA?.app?.odin?.user_id || ''); } catch (e) { out.ssr_user_id = ''; }
            out.has_securitySDK = !!window.securitySDK;
            out.has_use = typeof window.use === 'function';
            return out;
        }""")
        print('[dump_env] has_securitySDK:', info.get('has_securitySDK'), 'has_use:', info.get('has_use'), 'uid:', info.get('ssr_user_id'), file=sys.stderr)
        os.makedirs(os.path.dirname(out) or '.', exist_ok=True)
        with open(out, 'w', encoding='utf-8') as f:
            json.dump(info, f, ensure_ascii=False, indent=1)
        print('[dump_env] saved:', out, file=sys.stderr)
        await browser.close()
        if not info.get('has_use') or not info.get('ssr_user_id'):
            print('[dump_env] 导出的环境不可用：Cookie 可能未登录/已失效', file=sys.stderr)
            sys.exit(2)


if __name__ == '__main__':
    asyncio.run(main())
