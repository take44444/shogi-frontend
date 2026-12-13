import { chromium } from 'playwright';
import fs from 'node:fs/promises';
const uiOnly = process.argv.includes('--ui-only');
const directory = '.audit/reference-polish';
if (uiOnly) {
  await fs.access(`${directory}/current-scene.json`);
  await fs.access(`${directory}/scene.png`).catch(() => { throw new Error('UI-only review needs a captured scene.png. Run node scripts/review-match.mjs first.'); });
}
const browser = await chromium.launch({headless:true, args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({viewport:{width:1600,height:900},reducedMotion:'reduce'});
  page.setDefaultTimeout(180000);
  if (uiOnly) await page.route('**/.audit/reference-polish/scene.png', route => route.fulfill({ path: `${directory}/scene.png`, contentType: 'image/png' }));
  if (uiOnly) await page.route('**/src/match.js*', async route => {
    const response = await route.fetch();
    const source = await response.text();
    const marker = source.indexOf('try {\n  game =');
    if (marker < 0) throw new Error('Cannot isolate HUD review. The match scene initialization marker is missing.');
    await route.fulfill({response,body: source.slice(0, marker) + `\ngame = { intro: { snapshot: () => ({status:'complete'}) }, snapshot: () => (${await fs.readFile(`${directory}/current-scene.json`, 'utf8')}) }; updateIntro({status:'complete'}); loading.hidden = true; document.querySelector('#viewport').style.background = 'url(/.audit/reference-polish/scene.png) center / 100% 100%'; document.querySelector('canvas').hidden = true;`});
  });
  await page.goto('http://127.0.0.1:5175/',{timeout:180000});
  await page.waitForFunction(() => document.querySelector('#loading').hidden);
  await page.evaluate(() => document.fonts.ready);
  const fontSession = await page.context().newCDPSession(page);
  await fontSession.send('DOM.enable'); await fontSession.send('CSS.enable');
  const { root } = await fontSession.send('DOM.getDocument');
  const { nodeId } = await fontSession.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-name]' });
  console.log(await fontSession.send('CSS.getPlatformFontsForNode', { nodeId }));
  await fontSession.detach();
  if (!uiOnly) {
    await page.waitForFunction(() => window.matchPreview?.intro.snapshot().status === 'complete');
    await page.evaluate(() => document.querySelector('.match-stage').hidden = true);
    await page.locator('#viewport').screenshot({path:`${directory}/scene.png`,timeout:180000});
    await page.evaluate(() => document.querySelector('.match-stage').hidden = false);
    await fs.writeFile(`${directory}/current-scene.json`,JSON.stringify(await page.evaluate(() => window.matchPreview.snapshot()),null,2));
  }
  await page.screenshot({path:`${directory}/${uiOnly ? 'hud-review' : 'match-webgl'}.png`,timeout:180000});
  console.log(`${directory}/${uiOnly ? 'hud-review' : 'match-webgl'}.png`);
} finally {await browser.close();}
