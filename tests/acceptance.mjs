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
  const frames = page.frames().filter((item) => item !== page.mainFrame());
  return frames[0];
}

try {
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#preview-frame");
  await page.waitForTimeout(500);
  const module = await moduleFrame();
  await module.waitForSelector("[data-card]", { timeout: 10000 });
  record("workshop opens on a mobile viewport", await page.locator("#preview").isVisible(), "preview missing");

  const cardBox = await module.locator('[data-card="0"]').boundingBox();
  await page.mouse.click(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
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
  const probeFrame = page.frames().filter((item) => item !== page.mainFrame())[0];
  const isolation = await probeFrame.evaluate(async () => {
    let parentAccess = false;
    let storageAccess = false;
    try { parentAccess = Boolean(parent.document.body); } catch { parentAccess = false; }
    try {
      localStorage.setItem("probe", "1");
      storageAccess = localStorage.getItem("probe") === "1" && parent.localStorage.getItem("probe") === "1";
    } catch { storageAccess = false; }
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
  const storedPackage = await page.evaluate(() => JSON.stringify(window.FaberForge.state.environments[0].package));
  await page.frames().filter((item) => item !== page.mainFrame())[0].evaluate(() => { document.body.setAttribute("data-disrupted", "true"); });
  await page.getByRole("button", { name: "Reset preview" }).click();
  await page.waitForTimeout(500);
  const disrupted = await page.frames().filter((item) => item !== page.mainFrame())[0].evaluate(() => document.body.getAttribute("data-disrupted"));
  const storedAfterReset = await page.evaluate(() => JSON.stringify(window.FaberForge.state.environments[0].package));
  record("preview reset reconstructs the stored environment package", disrupted === null && storedAfterReset === storedPackage, JSON.stringify({ disrupted, unchanged: storedAfterReset === storedPackage }));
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
  const geometryFrame = page.frames().filter((item) => item !== page.mainFrame())[0];
  await appFrame.getByRole("button", { name: "Publish" }).click();
  await page.getByText("Selected player").waitFor();
  record("module receives published environment state", await geometryFrame.locator("[data-faberforge-hit]").textContent() === "player", "environment state missing");

  await page.getByRole("button", { name: "Full screen preview" }).click();
  const fullscreenHeight = await page.locator("#preview").evaluate((node) => node.getBoundingClientRect().height);
  record("full screen preview uses the mobile viewport", fullscreenHeight >= 800, String(fullscreenHeight));
  await page.locator("#exit-fullscreen").click();

  const overlayEnvironment = {
    format: "faberforge-environment",
    version: 1,
    id: "overlay-board",
    name: "Overlay board",
    source: `mount = function (root, ctx) {
      root.innerHTML = '<div id="scroll" style="height:100%;overflow:auto"><div style="height:1400px;padding:12px">Scrollable chronicle</div><button id="env-hit" type="button" style="position:absolute;left:20px;top:20px;width:120px;height:44px">Environment</button></div>';
      root.onclick = function () { ctx.emit("select", { name: "environment" }); };
    };`,
  };
  const overlayEnvPath = join(root, "tests", "overlay.environment.json");
  await (await import("node:fs/promises")).writeFile(overlayEnvPath, JSON.stringify(overlayEnvironment));
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Library" }).click();
  await page.locator("#environment-import").setInputFiles(overlayEnvPath);
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Workshop" }).click();

  const passiveModule = {
    format: "faberforge-module",
    version: 1,
    id: "passive-overlay",
    name: "Passive overlay",
    parameters: [],
    assets: {},
    source: `mount = function (root) {
      root.innerHTML = '<div id="badge" style="position:absolute;left:140px;top:180px;width:120px;height:80px;background:#51353E;color:white">Visible fan</div>';
    };`,
  };
  const passivePath = join(root, "tests", "passive.module.json");
  await (await import("node:fs/promises")).writeFile(passivePath, JSON.stringify(passiveModule));
  await page.locator("#module-import").setInputFiles(passivePath);
  await page.waitForTimeout(400);
  const passiveFrame = page.frames().filter((item) => item !== page.mainFrame())[0];
  const badgeVisible = await passiveFrame.locator("#badge").isVisible();
  const previewBox = await page.locator("#preview").boundingBox();
  await page.mouse.click(previewBox.x + 40, previewBox.y + 40);
  await page.getByText("Selected environment").waitFor();
  await page.mouse.move(previewBox.x + 180, previewBox.y + 220);
  await page.mouse.wheel(0, 240);
  await page.waitForTimeout(200);
  const passiveScroll = await page.frames().filter((item) => item !== page.mainFrame())[0].locator("#scroll").evaluate((node) => node.scrollTop);
  record("noninteractive overlay stays visible and passes environment input", badgeVisible && passiveScroll > 0, JSON.stringify({ badgeVisible, passiveScroll }));

  const interactiveModule = {
    format: "faberforge-module",
    version: 1,
    id: "interactive-overlay",
    name: "Interactive overlay",
    parameters: [],
    assets: {},
    source: `mount = function (root, ctx) {
      root.innerHTML = '<div style="position:absolute;left:70px;top:150px;width:80px;height:80px;overflow:hidden"><button id="clip" type="button" style="width:80px;height:140px">Clip</button></div><button id="spin" type="button" style="position:absolute;left:180px;top:250px;width:80px;height:80px;transform:rotate(45deg);transform-origin:50% 50%">Spin</button>';
      root.querySelector("#spin").onclick = function () { ctx.emit("select", { name: "spin" }); };
      root.querySelector("#clip").onclick = function () { ctx.emit("select", { name: "clip" }); };
    };`,
  };
  const interactivePath = join(root, "tests", "interactive.module.json");
  await (await import("node:fs/promises")).writeFile(interactivePath, JSON.stringify(interactiveModule));
  await page.locator("#module-import").setInputFiles(interactivePath);
  await page.waitForTimeout(400);
  const interactiveFrame = page.frames().filter((item) => item !== page.mainFrame())[0];
  const spinBox = await interactiveFrame.locator("#spin").boundingBox();
  await page.mouse.click(spinBox.x + spinBox.width / 2, spinBox.y + spinBox.height / 2);
  await page.getByText("Selected spin").waitFor();
  await page.mouse.click(spinBox.x + 4, spinBox.y + 4);
  await page.getByText("Selected environment").waitFor();
  const cornerStatus = await page.locator("#workshop-status").textContent();
  const clipBox = await interactiveFrame.locator("#clip").boundingBox();
  await page.mouse.click(clipBox.x + clipBox.width / 2, clipBox.y + clipBox.height - 8);
  await page.waitForTimeout(200);
  const clippedStatus = await page.locator("#workshop-status").textContent();
  await page.mouse.move(previewBox.x + 180, previewBox.y + 360);
  const scrollBefore = await page.frames().filter((item) => item !== page.mainFrame())[0].locator("#scroll").evaluate((node) => node.scrollTop);
  await page.mouse.wheel(0, 240);
  await page.waitForTimeout(200);
  const scrollAfter = await page.frames().filter((item) => item !== page.mainFrame())[0].locator("#scroll").evaluate((node) => node.scrollTop);
  record("interactive overlay keeps rotated and clipped hits from blocking the environment", cornerStatus === "Selected environment" && clippedStatus === "Selected environment" && scrollAfter > scrollBefore, JSON.stringify({ cornerStatus, clippedStatus, scrollBefore, scrollAfter }));

  const spec = await readFile(join(root, "docs/MODULE_FORMAT.md"), "utf8");
  record("module format is documented", spec.includes("faberforge-module") && spec.includes("Targeted update") && spec.includes("Application environment, version 2") && spec.includes("FaberForgeEnvironment.publish") && spec.includes("single sandboxed preview document"), "spec incomplete");
} catch (error) {
  results.push({ name: "acceptance run", passed: false, detail: error.message });
  console.error(error);
  process.exitCode = 1;
} finally {
  console.log(JSON.stringify(results, null, 2));
  await browser.close();
  server.close();
}
