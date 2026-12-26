import asyncio, time
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-video-capture=/home/claude/scan3d/out/fake.y4m'])
        ctx = await b.new_context(viewport={'width':412,'height':860}, permissions=['camera'])
        pg = await ctx.new_page(); logs=[]
        pg.on('console', lambda m: logs.append(m.type+': '+m.text[:200])); pg.on('pageerror', lambda e: logs.append('PAGEERR: '+str(e)[:300]))
        await pg.goto('http://localhost:8765/index.html')
        await pg.wait_for_selector('#engine.ok', timeout=120000)
        await pg.click('#btnCam')
        for i in range(12):
            await pg.wait_for_timeout(2500)
            print(i, await pg.inner_text('#count'), '|', await pg.inner_text('#hint'))
            if i==4: await pg.screenshot(path='/home/claude/scan3d/out/ui_cap.png')
        n = await pg.inner_text('#count'); print('final', n)
        await pg.click('#capDone')
        t=time.time()
        try:
            await pg.wait_for_selector('#res:not(.hidden)', timeout=400000)
            print('RESULT', round(time.time()-t),'s'); print(await pg.inner_text('#resInfo')); print(await pg.inner_text('#resWarn'))
        except Exception as e:
            print('FAIL', e); print(await pg.inner_text('#proc'))
        print('\n'.join(l for l in logs if 'GPU stall' not in l)[-1500:])
        await b.close()
asyncio.run(main())
