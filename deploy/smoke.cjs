const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({channel:'chrome', args:[
    '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'
  ]});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let posts = 0;
    page.on('request', r => { if (r.method() === 'POST') posts++; });
    await page.goto('http://127.0.0.1:17861/');
    for (const width of [320, 390, 820, 1280]) {
      await page.setViewportSize({width, height: 760});
      for (const action of ['#browse', '.thumbs button', '#remove']) {
        if (action !== '#browse') await page.locator(action).first().click();
        const fits = await page.evaluate(() => {
          const box = selector => document.querySelector(selector).getBoundingClientRect();
          return document.documentElement.scrollWidth <= innerWidth &&
            box('.photo').bottom <= box('.privacy').top &&
            box('.privacy').bottom <= box('.samples').top &&
            box('#browse').right <= box('#live').left &&
            box('#live').right <= box('.photo').right;
        });
        assert(fits, `Layout overflow at ${width}px after ${action}`);
      }
    }
    await page.click('#guideBtn');
    await page.fill('#search', 'Fly agaric');
    assert.equal(await page.locator('.profile').count(), 1);
    await page.click('#closeGuide');
    for (const button of await page.locator('.thumbs button').all()) {
      await button.click();
      await page.waitForSelector('.primary');
      assert(await page.locator('#preview').evaluate(i => i.naturalWidth > 0));
    }
    assert.equal(posts, 0);
    await page.setInputFiles('#file','web/example/0.jpg');
    await page.waitForSelector('.primary, #status.error', {timeout:180000});
    assert.equal(posts, 1);
    assert.equal(await page.locator('#status').textContent(), '');
    assert.equal(await page.locator('.primary .latin').textContent(),'Amanita muscaria');
    await page.selectOption('#model','all');
    await page.waitForSelector('.prediction:nth-child(7)', {timeout:180000});
    await page.selectOption('#model','siglip2');
    await page.waitForSelector('.primary');
    // Feed a gallery image through a real browser video track without hardware.
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        const stream = canvas.captureStream(10);
        const timer = setInterval(() => {
          if (!stream.active) return clearInterval(timer);
          canvas.getContext('2d').drawImage(document.querySelector('.thumbs img'),0,0,640,480);
        }, 100);
        return stream;
      };
    });
    await page.click('#live');
    for (let i=0; i<2; i++) {
      const response = await page.waitForResponse(r => new URL(r.url()).pathname === '/api/predict', {timeout:180000});
      assert.equal(response.status(), 200);
      assert.equal((await response.json()).predictions[0].species, 'Amanita muscaria');
    }
    await page.click('#live');
    assert(await page.locator('#camera').evaluate(v => v.hidden && !v.srcObject));
    const stopped = posts;
    await page.waitForTimeout(1200);
    assert.equal(posts, stopped);
    assert.deepEqual(errors, []);
    console.log('Gallery, upload, model changes, camera and stop passed.');
  } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode = 1;});
