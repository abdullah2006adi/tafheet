#!/usr/bin/env python3
"""يُشغَّل في خوادم GitHub بعد كل تغيير في مجلد maps: يعمل ملف أماكن الأسئلة لخريطة الأونلاين إن لم يكن مطابقاً لها.
(اللعبة نفسها المنشورة هي التي تحسب الأماكن، فالملف يطابق ما تحسبه أجهزة الطلاب.)"""
import asyncio, functools, http.server, json, pathlib, sys, threading
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
ONLINE = ['mmxtkpf1mvzb5']          # خرائط الأونلاين: «خريطة1»
PORT = 8799
ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--no-sandbox']

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

async def main():
    idx = {m['id']: m for m in json.loads((ROOT / 'maps/index.json').read_text(encoding='utf-8'))}
    todo = []
    for mid in ONLINE:
        if mid not in idx: continue
        try: u = json.loads((ROOT / f'maps/zones3-{mid}.json').read_text(encoding='utf-8'))['u']
        except Exception: u = None
        if u != idx[mid]['updated']: todo.append(mid)
    if not todo: print('zones are up to date'); return
    s = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    async with async_playwright() as pw:
        try: b = await pw.chromium.launch(channel='chrome', args=ARGS)
        except Exception: b = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=ARGS)
        p = await b.new_page(viewport={'width': 640, 'height': 360}); p.set_default_timeout(600000); errs = []
        p.on('pageerror', lambda e: errs.append(str(e)[:300]))
        await p.goto(f'http://127.0.0.1:{PORT}/index.html')
        for _ in range(600):
            if await p.evaluate("(()=>{const e=document.getElementById('startBtns');return !!e&&getComputedStyle(e).display==='flex'})()"): break
            await p.wait_for_timeout(500)
        else: sys.exit('the game did not start: ' + '; '.join(errs[:3]))
        for mid in todo:
            u = await p.evaluate("(async id=>{const m=await (await fetch('maps/'+id+'.json')).json();await __t.kmGo(__t.KMap.fromSite(m));__t.pauseGame();return m.updated})", mid)
            L = await p.evaluate("()=>__t.zonesMake()")
            if u != idx[mid]['updated'] or len(L) < 10: sys.exit(f'bad zones for {mid}: {len(L)} zones')
            (ROOT / f'maps/zones3-{mid}.json').write_text(json.dumps({'u': u, 'f': 3, 'L': L}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            print('zones written for', mid, len(L))
        await b.close()
asyncio.run(main())
