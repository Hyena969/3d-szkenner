import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = await b.new_page(viewport={'width':412,'height':860})
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_selector('#engine.ok', timeout=120000)
        await pg.set_input_files('#pick', [f'/tmp/nb{i}.jpg' for i in range(9)])
        await pg.wait_for_function("document.querySelector('#procTitle').textContent.startsWith('Nem')", timeout=60000)
        print(await pg.inner_text('#procTitle'), '|', await pg.inner_text('#procText'))
        await b.close()
asyncio.run(main())
