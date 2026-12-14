import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

// Exercise the production chunk layout in two fresh profiles after npm run build.
const assets = await readdir(new URL('../dist/assets/', import.meta.url));
const cameraChunks = assets.filter(name => /^super-director-camera-.*\.js$/.test(name));
assert.equal(cameraChunks.length, 1, 'production build emits a separate camera registry chunk');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const base = 'http://127.0.0.1:' + server.httpServer.address().port;
  const browser = await chromium.launch();
  try {
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        viewport: { width: mobile ? 390 : 1440, height: 900 }, isMobile: mobile, hasTouch: mobile,
      });
      const errors = [];
      const cameraRequests = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.pathname.includes('/super-director-camera-')) cameraRequests.push(url.pathname);
        return url.origin === base ? route.continue() : route.abort();
      });
      await page.goto(base, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: mobile ? '去写提示词' : '提示词导演台', exact: true }).click();
      if (mobile) await page.getByRole('button', { name: '更多设置', exact: true }).click();
      const toggle = page.getByRole('checkbox', { name: /叠加 H3 超级导演/ });
      assert.equal(await toggle.isChecked(), false);
      const five = page.getByRole('checkbox', {name:'吃猪侠五项规划'});
      assert.equal(await five.count(),0);
      await toggle.check();
      assert.equal(await five.isChecked(),false);
      await five.check();
      assert.equal(await toggle.isChecked(), true);
      if (!mobile) {
        await page.getByRole('button', { name: 'Seedance', exact: true }).click();
        assert.equal(await toggle.isDisabled(), true);
        assert.equal(await five.count(),0);
        assert.equal(await toggle.isChecked(), false);
        await page.getByRole('button', { name: 'MiniMax H3', exact: true }).click();
        assert.equal(await toggle.isChecked(), true);
      }
      assert.equal(await five.isChecked(),true);
      await toggle.uncheck();
      assert.equal(await five.count(),0);
      assert.equal(await toggle.isChecked(), false);
      assert.deepEqual(errors, []);
      assert.deepEqual(cameraRequests, []);
      await page.close();
      console.log(mobile ? 'Phone director controls passed' : 'Desktop director controls passed');
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
