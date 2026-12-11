import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "lianhua-shot-ui-"));
const output = process.env.SHOT_WORKSHOP_UI_OUTPUT ?? path.join(import.meta.dirname, "..", "output", "playwright", "shot-workshop");
await fs.mkdir(output, { recursive: true });
const server = await createServer({
  cacheDir, logLevel: "error",
  server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
});
let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({
    headless: true,
    ...(process.env.SHOT_WORKSHOP_BROWSER_PATH && { executablePath: process.env.SHOT_WORKSHOP_BROWSER_PATH }),
  });
  const standalone = await browser.newPage({ viewport: { width: 1536, height: 980 } });
  await standalone.goto(origin, { waitUntil: "domcontentloaded", timeout: 95_000 });
  await standalone.getByRole("button", { name: "镜头工坊", exact: true }).click();
  await standalone.getByText("请在莲华桌面版中导入和编辑本地视频。").waitFor();
  assert.equal(await standalone.getByRole("button", { name: "导入原片", exact: true }).count(), 0);
  await standalone.close();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route(url => url.protocol === "http:" || url.protocol === "https:", async route => {
    if (new URL(route.request().url()).origin === origin) await route.continue();
    else await route.abort("blockedbyclient");
  });
  if (process.env.SHOT_WORKSHOP_UI_MEDIA) {
    await page.route("**/shot-workshop-ui-source.mp4", route => route.fulfill({
      path: process.env.SHOT_WORKSHOP_UI_MEDIA,
      contentType: "video/mp4",
    }));
  }
  await page.addInitScript(({ media, origin }) => {
    const shots = Array.from({ length: 1000 }, (_, index) => ({
      id: `shot-${index + 1}`, index: index + 1, startUs: index * 2_000_000, endUs: (index + 1) * 2_000_000, origin: "detected",
    }));
    const fixture = window.__shotWorkshopQa = {
      revision: 1, selection: [], shots, orderMode: "source",
      requests: 0, activeThumbnails: 0, thumbnailPeak: 0, exports: [], version: 1,
      settings: { detector: "adaptive", threshold: 3, minContent: 15, minShotUs: 500_000, downscale: "auto" },
      detectionRevision: "ui-test-only",
      source: { id: "qa-source", fingerprint: "unchanged", name: "镜头库验证 · 1000 条合成记录.mp4", width: 960, height: 540,
        frameRate: "25/1", durationUs: shots.at(-1).endUs, audioStreams: [],
        previewUrl: media ? `${origin}/shot-workshop-ui-source.mp4` : "" },
    };
    const tracks = new Set();
    const snapshot = () => structuredClone(fixture);
    const publish = projectId => {
      for (const listener of tracks) listener({ projectId, state: snapshot() });
    };
    const swatches = ["#9a567b", "#4f547b", "#749b84", "#a67854", "#735a89", "#587788"];
    window.lianhuaDesktop = {
      shotWorkshop: {
        load: async () => snapshot(),
        subscribe: callback => { tracks.add(callback); return () => tracks.delete(callback); },
        update: async (projectId, revision, edit) => {
          if (revision !== fixture.revision) throw new Error("REVISION_CONFLICT");
          Object.assign(fixture, edit, { revision: revision + 1 });
          publish(projectId);
          return snapshot();
        },
        thumbnail: async (projectId, revision, id) => {
          fixture.requests += 1;
          fixture.activeThumbnails += 1;
          fixture.thumbnailPeak = Math.max(fixture.thumbnailPeak, fixture.activeThumbnails);
          await new Promise(resolve => setTimeout(resolve, 12));
          fixture.activeThumbnails -= 1;
          const index = Number(id.split("-")[1]) || 0;
          const canvas = document.createElement("canvas");
          canvas.width = 240;
          canvas.height = 144;
          const context = canvas.getContext("2d");
          const gradient = context.createLinearGradient(0, 0, 240, 144);
          gradient.addColorStop(0, swatches[index % swatches.length]);
          gradient.addColorStop(1, swatches[(index + 2) % swatches.length]);
          context.fillStyle = gradient;
          context.fillRect(0, 0, 240, 144);
          context.fillStyle = "#ffffff22";
          context.fillRect((index * 13) % 120, 58 + index % 26, 155, 62);
          return canvas.toDataURL("image/jpeg");
        },
      },
    };
  }, { media: Boolean(process.env.SHOT_WORKSHOP_UI_MEDIA), origin });
  await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 95_000 });
  await page.getByRole("button", { name: "镜头工坊", exact: true }).click();
  const workshop = page.getByRole("region", { name: "镜头工坊", exact: true });
  await workshop.getByText("1000 个镜头").waitFor();
  const initialCardCount = await page.locator(".sw-shot").count();
  assert.ok(initialCardCount > 0 && initialCardCount < 50, `mounted ${initialCardCount} cards`);
  assert.equal(await workshop.locator("video").count(), 1);
  if (process.env.SHOT_WORKSHOP_UI_MEDIA) {
    await page.waitForFunction(() => document.querySelector(".sw-screen video")?.readyState >= 1);
    await workshop.getByRole("button", { name: "预览镜头 #001", exact: true }).dblclick();
    await page.waitForFunction(() => !document.querySelector(".sw-screen video").paused);
    await workshop.getByRole("checkbox", { name: "选择镜头 #001", exact: true }).check();
    await page.waitForFunction(() => !document.querySelector(".sw-screen video").paused);
    await workshop.getByRole("button", { name: "暂停预览" }).click();
  } else {
    await workshop.getByRole("checkbox", { name: "选择镜头 #001", exact: true }).check();
  }
  await workshop.getByRole("checkbox", { name: "选择镜头 #003", exact: true }).click({ modifiers: ["Shift"] });
  await page.waitForFunction(() => window.__shotWorkshopQa.selection.length === 3);
  await workshop.getByLabel("导出顺序").selectOption("custom");
  await workshop.getByRole("button", { name: "上移镜头 #003", exact: true }).click();
  await page.waitForFunction(() => window.__shotWorkshopQa.selection[1].shotId === "shot-3");
  await workshop.getByRole("button", { name: "撤销", exact: true }).click();
  await page.waitForFunction(() => window.__shotWorkshopQa.selection[1].shotId === "shot-2");
  await workshop.getByRole("button", { name: "重做", exact: true }).click();
  await page.waitForFunction(() => window.__shotWorkshopQa.selection[1].shotId === "shot-3");
  await workshop.getByRole("button", { name: "预览镜头 #001", exact: true }).click();
  await workshop.getByText("选片入点").waitFor();
  await workshop.getByLabel("选片入点").fill("0.100000");
  await workshop.getByLabel("选片出点").fill("1.800000");
  await workshop.getByRole("button", { name: "应用入出点", exact: true }).click();
  await page.waitForFunction(() => window.__shotWorkshopQa.selection[0].inUs === 100_000);
  await page.waitForFunction(() => document.querySelectorAll(".sw-cover img").length >= 5, undefined, { timeout: 4_000 }).catch(async error => {
    const diagnostic = await page.evaluate(() => ({
      cards: document.querySelectorAll(".sw-shot").length,
      failures: document.querySelectorAll(".sw-cover-retry").length,
      requests: window.__shotWorkshopQa.requests,
      active: window.__shotWorkshopQa.activeThumbnails,
      ready: [...document.querySelectorAll(".sw-cover img")].map(img => [img.complete, img.naturalWidth]),
    }));
    throw new Error(`封面 UI 验证失败 ${JSON.stringify(diagnostic)} ${errors.join("; ")}`, { cause: error });
  });
  await page.screenshot({ path: path.join(output, "镜头库桌面布局.png"), fullPage: true });

  const scroller = page.locator(".sw-library-scroll");
  await scroller.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await workshop.getByRole("button", { name: "预览镜头 #1000", exact: true }).waitFor();
  const endCardCount = await page.locator(".sw-shot").count();
  assert.ok(endCardCount < 50);
  await workshop.getByLabel("搜索镜头编号").fill("1000");
  await workshop.getByText("1 / 1000 个镜头").waitFor();
  await workshop.getByRole("button", { name: "全选结果", exact: true }).click();
  await page.waitForFunction(() => window.__shotWorkshopQa.selection.some(item => item.shotId === "shot-1000"));
  await workshop.getByLabel("搜索镜头编号").fill("");

  await page.setViewportSize({ width: 850, height: 900 });
  await workshop.getByRole("navigation", { name: "镜头工坊视图", exact: true }).waitFor();
  const tabs = workshop.getByRole("navigation", { name: "镜头工坊视图", exact: true });
  await tabs.getByRole("button", { name: "镜头库", exact: true }).click();
  assert.equal(await workshop.getByRole("region", { name: "视频预览", exact: true }).isVisible(), false);
  await page.screenshot({ path: path.join(output, "镜头库窄窗口.png"), fullPage: true });
  await tabs.getByRole("button", { name: /^选片序列/ }).click();
  await workshop.getByRole("button", { name: "预览成片", exact: true }).waitFor();
  await page.screenshot({ path: path.join(output, "选片序列窄窗口.png"), fullPage: true });
  assert.equal(await workshop.locator("video").count(), 1);
  const thumbnails = await page.evaluate(() => ({
    requests: window.__shotWorkshopQa.requests, peak: window.__shotWorkshopQa.thumbnailPeak,
  }));
  assert.ok(thumbnails.requests < 120, `requested ${thumbnails.requests} thumbnails`);
  assert.ok(thumbnails.peak <= 2, `peak concurrency ${thumbnails.peak}`);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ initialCardCount, endCardCount, thumbnailRequests: thumbnails.requests, thumbnailPeak: thumbnails.peak, output }, null, 2));
} finally {
  await browser?.close();
  await server.close();
  await fs.rm(cacheDir, { recursive: true, force: true });
}
