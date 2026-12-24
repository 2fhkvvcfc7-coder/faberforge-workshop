import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import playwright from "/agent/repos/valor-and-vagabonds-app/node_modules/playwright/index.js";
const { chromium } = playwright;
import assert from "node:assert/strict";

const root = new URL("..", import.meta.url).pathname;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".md": "text/markdown" };

const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  try {
    const body = await readFile(join(root, path));
    response.writeHead(200, { "content-type": types[extname(path)] || "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end("missing");
  }
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({ executablePath: process.env.VV_CHROMIUM });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
const page = await context.newPage();
const results = [];

function record(name, passed, detail) {
  results.push({ name, passed, detail });
  if (!passed) throw new Error(name + ": " + detail);
}

async function moduleFrame() {
  const frame = page.frame({ url: "about:srcdoc" }) || page.frames().find((item) => item !== page.mainFrame() && item.url() === "about:srcdoc");
  const frames = page.frames().filter((item) => item !== page.mainFrame());
  return frames[1] || frames[0];
}

try {
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#module-frame");
  await page.waitForTimeout(500);
  const module = await moduleFrame();
  await module.waitForSelector("[data-card]", { timeout: 10000 });
  record("workshop opens on a mobile viewport", await page.locator("#preview").isVisible(), "preview missing");

  await module.locator('[data-card="0"]').click();
  await page.getByText("Selected Ash").waitFor();
  const width = page.locator('[data-parameter="cardWidth"]');
  await width.fill("100");
  await page.waitForTimeout(100);
  const cardWidth = await module.locator('[data-card="0"]').evaluate((node) => node.style.width);
  record("card selection and parameters update the preview", cardWidth === "100px", cardWidth);

  const environmentBefore = await page.evaluate(() => JSON.stringify(window.FaberForge.state.environments[0].package));
  await page.locator('[data-parameter="cardSpacing"]').fill("60");
  const environmentAfter = await page.evaluate(() => JSON.stringify(window.FaberForge.state.environments[0].package));
  record("environment stays unchanged during experimentation", environmentBefore === environmentAfter, "environment package changed");

  await page.getByRole("button", { name: "Vault" }).click();
  await page.locator("#revision-name").fill("Wide fan");
  await page.getByRole("button", { name: "Save revision" }).click();
  await page.getByRole("button", { name: "Workshop" }).click();
  await page.locator('[data-parameter="cardWidth"]').fill("120");
  await page.getByRole("button", { name: "Vault" }).click();
  await page.getByRole("button", { name: "Restore Wide fan" }).click();
  await page.getByRole("button", { name: "Workshop" }).click();
  const restoredWidth = await page.locator('[data-parameter="cardWidth"]').inputValue();
  record("saved revision restores parameter values", restoredWidth === "100", restoredWidth);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Vault" }).click();
  await page.getByRole("button", { name: "Restore Wide fan" }).waitFor();
  record("reload preserves saved work", true, "revision present after reload");

  await page.getByRole("button", { name: "Workshop" }).click();
  await page.locator("#module-import").setInputFiles(join(root, "examples/combat-fan-update.module.json"));
  await page.locator('[data-parameter="showNames"]').waitFor();
  const keptWidth = await page.locator('[data-parameter="cardWidth"]').inputValue();
  const environmentAfterImport = await page.evaluate(() => JSON.stringify(window.FaberForge.state.environments[0].package));
  record("module update keeps compatible settings", keptWidth === "100", keptWidth);
  record("module update does not modify the environment", environmentAfterImport === environmentBefore, "environment changed");
  record("new parameter appears from the updated manifest", await page.locator('[data-parameter="showNames"]').count() === 1, "showNames missing");

  const dropdownModule = {
    format: "faberforge-module",
    version: 1,
    id: "dropdown-probe",
    name: "Dropdown probe",
    parameters: [{ id: "stance", label: "Stance", type: "select", default: "guard", options: [{ value: "guard", label: "Guard" }, { value: "ready", label: "Ready" }] }],
    assets: {},
    source: "mount = function (root, ctx) { root.textContent = ctx.params.stance; ctx.onParams(function () { root.textContent = ctx.params.stance; }); };",
  };
  const dropdownPath = join(root, "tests", "dropdown.module.json");
  await (await import("node:fs/promises")).writeFile(dropdownPath, JSON.stringify(dropdownModule));
  await page.locator("#module-import").setInputFiles(dropdownPath);
  await page.locator('[data-parameter="stance"]').waitFor();
  await page.locator('[data-parameter="stance"]').selectOption("ready");
  record("dropdown controls are generated from the manifest", await page.locator('[data-parameter="stance"]').inputValue() === "ready", "dropdown missing");
  await page.locator("#module-select").selectOption("combat-fan");

  await page.getByRole("button", { name: "Vault" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup" }).click();
  const download = await downloadPromise;
  const backupPath = join(root, "tests", "backup.json");
  await download.saveAs(backupPath);
  await page.evaluate(async () => {
    indexedDB.deleteDatabase("faberforge-workshop");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Vault" }).click();
  await page.locator("#import-backup").setInputFiles(backupPath);
  await page.getByText("Backup restored.").waitFor();
  await page.getByRole("button", { name: "Restore Wide fan" }).waitFor();
  record("exported backup imports and restores", true, "revision restored from backup");

  const probe = {
    format: "faberforge-module",
    version: 1,
    id: "probe",
    name: "Sandbox probe",
    parameters: [],
    assets: {},
    source: `mount = function (root, ctx) {
      var report = { parent: false, storage: false, network: false };
      try { report.parent = Boolean(parent.document && parent.document.body); } catch (error) { report.parent = false; }
      try { localStorage.setItem("probe", "1"); report.storage = true; } catch (error) { report.storage = false; }
      fetch("https://example.com").then(function () { report.network = true; }).catch(function () { report.network = false; });
    };`,
  };
  const probePath = join(root, "tests", "probe.module.json");
  await (await import("node:fs/promises")).writeFile(probePath, JSON.stringify(probe));
  await page.getByRole("button", { name: "Workshop" }).click();
  const envBeforeProbe = await page.evaluate(() => JSON.stringify(window.FaberForge.state.environments));
  await page.locator("#module-import").setInputFiles(probePath);
  await page.waitForTimeout(800);
  const probeFrame = page.frames().filter((item) => item !== page.mainFrame())[1];
  const isolation = await probeFrame.evaluate(async () => {
    let parentAccess = false;
    let storageAccess = false;
    try { parentAccess = Boolean(parent.document.body); } catch { parentAccess = false; }
    try { storageAccess = Boolean(window.localStorage); localStorage.getItem("probe"); } catch { storageAccess = false; }
    let networkAccess = false;
    try {
      await fetch("https://example.com");
      networkAccess = true;
    } catch {
      networkAccess = false;
    }
    let indexedAccess = false;
    try {
      indexedAccess = Boolean(window.indexedDB);
      window.indexedDB.open("faberforge-workshop");
    } catch {
      indexedAccess = false;
    }
    return { parentAccess, storageAccess, networkAccess, indexedAccess };
  });
  const envAfterProbe = await page.evaluate(() => JSON.stringify(window.FaberForge.state.environments));
  record("experimental code cannot access host storage, parent document, or the network", isolation.parentAccess === false && isolation.storageAccess === false && isolation.networkAccess === false && isolation.indexedAccess === false, JSON.stringify(isolation));
  record("experimental code cannot modify the protected environment", envBeforeProbe === envAfterProbe, "environment changed");

  const environmentFrame = page.frames().find((item) => item !== page.mainFrame() && item !== page.frames().filter((frame) => frame !== page.mainFrame())[1]) || page.frames().filter((item) => item !== page.mainFrame())[0];
  await environmentFrame.locator("textarea").fill("Hold the mill.");
  await environmentFrame.getByRole("button", { name: "Post" }).click();
  await environmentFrame.getByText("Hold the mill.").waitFor();
  record("environment receives taps while a module is shown", true, "composer post reached the environment");

  const fontBytes = await readFile("/usr/local/rustup/toolchains/1.83.0-x86_64-unknown-linux-gnu/share/doc/rust/html/book/2018-edition/fonts/open-sans-v17-all-charsets-regular.woff2");
  const application = {
    format: "faberforge-environment",
    version: 2,
    runtime: "application",
    id: "font-probe",
    name: "Font probe",
    document: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@font-face{font-family:Probe;src:url(data:font/woff2;base64,${fontBytes.toString("base64")})} body{font-family:Probe,sans-serif}</style></head><body><p id="sample">Embedded font</p><button id="publish" type="button">Publish</button><script>
      document.getElementById("publish").onclick = function () {
        window.FaberForgeEnvironment.publish({ composer: { expanded: false }, perspective: "player" });
      };
      fetch("https://example.com").catch(function () {});
    <\/script></body></html>`,
  };
  const applicationPath = join(root, "tests", "application.environment.json");
  await (await import("node:fs/promises")).writeFile(applicationPath, JSON.stringify(application));
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Library" }).click();
  await page.locator("#environment-import").setInputFiles(applicationPath);
  await page.waitForTimeout(500);
  const appFrame = page.frames().filter((item) => item !== page.mainFrame())[0];
  const fontLoaded = await appFrame.evaluate(async () => {
    await document.fonts.load("16px Probe");
    return document.fonts.check("16px Probe");
  });
  record("application environment can use an embedded font", fontLoaded, "embedded font blocked");
  let networkBlocked = false;
  try {
    await appFrame.evaluate(async () => { await fetch("https://example.com"); });
  } catch {
    networkBlocked = true;
  }
  record("application environment cannot use the network", networkBlocked, "network request succeeded");

  await page.getByRole("button", { name: "Workshop" }).click();
  await page.locator("#module-select").selectOption("combat-fan");
  await page.waitForTimeout(400);
  const geometryModule = {
    format: "faberforge-module",
    version: 1,
    id: "geometry-probe",
    name: "Geometry probe",
    parameters: [],
    assets: {},
    source: `mount = function (root, ctx) {
      var button = document.createElement("button");
      button.type = "button";
      button.dataset.faberforgeHit = "true";
      button.textContent = "Geometry";
      button.style.cssText = "position:absolute;left:12px;top:12px;width:120px;height:44px";
      root.appendChild(button);
      ctx.onEnvironment(function (environment) {
        button.textContent = environment && environment.perspective ? environment.perspective : "none";
        ctx.emit("select", { name: button.textContent });
      });
    };`,
  };
  const geometryPath = join(root, "tests", "geometry.module.json");
  await (await import("node:fs/promises")).writeFile(geometryPath, JSON.stringify(geometryModule));
  await page.locator("#module-import").setInputFiles(geometryPath);
  await page.waitForTimeout(300);
  const geometryFrame = page.frames().filter((item) => item !== page.mainFrame())[1];
  await appFrame.getByRole("button", { name: "Publish" }).click();
  await page.getByText("Selected player").waitFor();
  record("module receives published environment state", await geometryFrame.locator("button").textContent() === "player", "environment state missing");

  await page.getByRole("button", { name: "Full screen preview" }).click();
  const fullscreenHeight = await page.locator("#preview").evaluate((node) => node.getBoundingClientRect().height);
  record("full screen preview uses the mobile viewport", fullscreenHeight >= 800, String(fullscreenHeight));
  await page.locator("#exit-fullscreen").click();

  const spec = await readFile(join(root, "docs/MODULE_FORMAT.md"), "utf8");
  record("module format is documented", spec.includes("faberforge-module") && spec.includes("Targeted update") && spec.includes("Application environment, version 2") && spec.includes("FaberForgeEnvironment.publish"), "spec incomplete");
} catch (error) {
  results.push({ name: "acceptance run", passed: false, detail: error.message });
  console.error(error);
  process.exitCode = 1;
} finally {
  console.log(JSON.stringify(results, null, 2));
  await browser.close();
  server.close();
}
