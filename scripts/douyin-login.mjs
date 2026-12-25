import { chromium } from "playwright-core";
import { mkdir, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
const [directory, executablePath, target] = process.argv.slice(2);
await mkdir(directory, { recursive: true, mode: 0o700 });
let context, timer, saving = false;
try {
  await writeFile(join(directory, "browser.pid"), String(process.pid), { mode: 0o600 });
  context = await chromium.launchPersistentContext(join(directory, "profile"), { executablePath, headless: false, viewport: null });
  await writeFile(join(directory, "browser-ready.json"), JSON.stringify({ ready: true }), { mode: 0o600 });
  async function save() {
    if (saving) return;
    saving = true;
    try {
      const state = await context.storageState();
      await writeFile(join(directory, "state.tmp"), JSON.stringify(state), { mode: 0o600 });
      await rename(join(directory, "state.tmp"), join(directory, "state.json"));
      await writeFile(join(directory, "status.json"), JSON.stringify({ savedAt: new Date().toISOString() }), { mode: 0o600 });
    } catch { /* Window may have been closed during a snapshot. */ }
    finally { saving = false; }
  }
  timer = setInterval(save, 3000);
  const page = context.pages()[0] || await context.newPage();
  await page.goto(target || "https://www.douyin.com/", { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
  await save();
  await new Promise(resolve => { const deadline = setTimeout(resolve, 15 * 60 * 1000); context.once("close", () => { clearTimeout(deadline); resolve(); }); });
  await save();
} catch {
  await writeFile(join(directory, "browser-ready.json"), JSON.stringify({ failed: true }), { mode: 0o600 });
  process.exitCode = 1;
} finally {
  clearInterval(timer);
  await context?.close().catch(() => {});
  await unlink(join(directory, "browser.pid")).catch(() => {});
}
