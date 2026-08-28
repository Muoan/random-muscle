#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
导出抖音浏览器会话密钥（websign_env.json），供 random-muscle 插件签名使用。

用法：
    pip install playwright && playwright install chromium
    python3 dump_env.py

参数：
    --cookie <文件>   抖音 Cookie 文件（默认 /www/wwwroot/抖音cookie.txt）
    --out <路径>      输出 websign_env.json（默认本插件 lib/reverse/websign_env.json）
    --bin <路径>      chromium 可执行文件（默认 /usr/bin/chromium）
"""
import asyncio, json, sys, os, argparse
from playwright.async_api import async_playwright

def parse_args():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cookie', default='/www/wwwroot/抖音cookie.txt')
    ap.add_argument('--out', default=None)
    ap.add_argument('--bin', default='/usr/bin/chromium')
    return ap.parse_args()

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
    if not os.path.exists(args.cookie):
        print('cookie 文件不存在:', args.cookie)
        sys.exit(1)
    txt = open(args.cookie, encoding='utf-8').read().strip()
    if not txt:
        print('cookie 文件为空')
        sys.exit(1)
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            executable_path=args.bin,
            headless=True,
            args=['--no-sandbox', '--disable-blink-features=AutomationControlled', '--window-size=1920,1080']
        )
        ctx = await browser.new_context(
            user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            viewport={'width': 1920, 'height': 1080},
            locale='zh-CN'
        )
        await ctx.add_cookies(parse_cookies(txt))
        page = await ctx.new_page()
        try:
            await page.goto('https://www.douyin.com/user/self?from_tab_name=main&showSubTab=favorite_folder&showTab=favorite_collection',
                            wait_until='domcontentloaded', timeout=60000)
        except Exception as e:
            print('goto err:', e)
        for _ in range(12):
            await page.wait_for_timeout(2500)
            has = await page.evaluate("() => !!window.securitySDK || !!localStorage.getItem('web_runtime_security_uid')")
            if has:
                break
        info = await page.evaluate("""() => {
            const out = {localStorage: {}, cookie: document.cookie, href: location.href, ua: navigator.userAgent};
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                out.localStorage[k] = localStorage.getItem(k);
            }
            try { const u = window.SSR_RENDER_DATA?.app?.odin?.user_id; out.ssr_user_id = u || ''; } catch(e) { out.ssr_user_id = ''; }
            out.has_securitySDK = !!window.securitySDK;
            out.has_use = typeof window.use === 'function';
            return out;
        }""")
        print('has_securitySDK:', info.get('has_securitySDK'), 'has_use:', info.get('has_use'))
        if not info.get('has_use'):
            print('警告: 未检测到 webSignUrl，密钥可能不完整')
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf-8') as f:
            json.dump(info, f, ensure_ascii=False, indent=1)
        print('saved:', out)
        await browser.close()

asyncio.run(main())
