import asyncio, glob, sys, time
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width':412,'height':860})
        logs=[]
        pg.on('console', lambda m: logs.append(m.type+': '+m.text[:200]))
        pg.on('pageerror', lambda e: logs.append('PAGEERR: '+str(e)[:300]))
        await pg.goto('http://localhost:8765/index.html')
        await pg.wait_for_selector('#engine.ok', timeout=120000)
        print('engine ready')
        files = sorted(glob.glob('/home/claude/scan3d/out/synth/f*.jpg'))
        await pg.set_input_files('#pick', files)
        t=time.time()
        try:
            await pg.wait_for_selector('#res:not(.hidden)', timeout=420000)
            print('RESULT in', round(time.time()-t), 's')
            print(await pg.inner_text('#resInfo')); print(await pg.inner_text('#resWarn'))
            await pg.wait_for_timeout(1500)
            await pg.screenshot(path='/home/claude/scan3d/out/ui_result.png')
        except Exception as e:
            print('FAIL', e); print(await pg.inner_text('#proc')); await pg.screenshot(path='/home/claude/scan3d/out/ui_fail.png')
        print('\n'.join(logs[-15:]))
        await b.close()
asyncio.run(main())
