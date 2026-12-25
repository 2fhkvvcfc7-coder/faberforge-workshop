const DB_NAME = "faberforge-workshop";
const STORE = "library";
const PARAM_TYPES = new Set(["slider", "toggle", "number", "color", "select"]);

const state = {
  environments: [],
  modules: [],
  activeEnvironmentId: "",
  activeModuleId: "",
  revisions: [],
  environmentState: null,
};

const els = {
  environmentSelect: document.querySelector("#environment-select"),
  moduleSelect: document.querySelector("#module-select"),
  preview: document.querySelector("#preview"),
  environmentFrame: document.querySelector("#environment-frame"),
  moduleFrame: document.querySelector("#module-frame"),
  hitLayer: document.querySelector("#module-hit-layer"),
  controls: document.querySelector("#controls"),
  workshopStatus: document.querySelector("#workshop-status"),
  vaultStatus: document.querySelector("#vault-status"),
  environmentList: document.querySelector("#environment-list"),
  moduleList: document.querySelector("#module-list"),
  revisionList: document.querySelector("#revision-list"),
};

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readLibrary() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get("state");
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function writeLibrary() {
  const db = await openDb();
  const snapshot = structuredClone(state);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(snapshot, "state");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function status(target, message) {
  target.textContent = message;
}

function activeEnvironment() {
  return state.environments.find((item) => item.id === state.activeEnvironmentId);
}

function activeModule() {
  return state.modules.find((item) => item.id === state.activeModuleId);
}

function defaultsFor(parameters) {
  return Object.fromEntries(parameters.map((parameter) => [parameter.id, parameter.default]));
}

function mergeParams(parameters, previous, previousParameters) {
  const next = defaultsFor(parameters);
  const previousTypes = new Map((previousParameters || []).map((item) => [item.id, item.type]));
  for (const parameter of parameters) {
    if (
      previous &&
      Object.prototype.hasOwnProperty.call(previous, parameter.id) &&
      previousTypes.get(parameter.id) === parameter.type
    ) {
      next[parameter.id] = previous[parameter.id];
    }
  }
  return next;
}

function validateParameters(parameters) {
  if (!Array.isArray(parameters)) throw new Error("Module parameters must be a list.");
  const ids = new Set();
  for (const parameter of parameters) {
    if (!parameter || typeof parameter.id !== "string" || !parameter.id) throw new Error("Each parameter needs an id.");
    if (ids.has(parameter.id)) throw new Error("Parameter ids must be unique.");
    ids.add(parameter.id);
    if (!PARAM_TYPES.has(parameter.type)) throw new Error("Unsupported parameter type: " + parameter.type);
    if (parameter.default === undefined) throw new Error("Parameter " + parameter.id + " needs a default.");
    if (parameter.type === "select" && !Array.isArray(parameter.options)) throw new Error("Select parameters need options.");
  }
}

const FRAME_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; media-src 'none'; worker-src 'none'";

function validateEnvironment(pkg) {
  if (!pkg || pkg.format !== "faberforge-environment") throw new Error("Not a FaberForge environment package.");
  if (!pkg.id || !pkg.name) throw new Error("Environment package is incomplete.");
  if (pkg.version === 1) {
    if (typeof pkg.source !== "string" || !pkg.source.includes("mount")) throw new Error("Environment package is incomplete.");
    return pkg;
  }
  if (pkg.version === 2 && pkg.runtime === "application") {
    if (typeof pkg.document !== "string" || !pkg.document.includes("<")) throw new Error("Application environment document is incomplete.");
    return pkg;
  }
  throw new Error("Unsupported environment package version.");
}

function validateModule(pkg) {
  if (!pkg || pkg.format !== "faberforge-module" || pkg.version !== 1) throw new Error("Not a FaberForge module package.");
  if (!pkg.id || !pkg.name || typeof pkg.source !== "string" || !pkg.source.includes("mount")) throw new Error("Module package is incomplete.");
  validateParameters(pkg.parameters || []);
  if (pkg.assets && typeof pkg.assets !== "object") throw new Error("Module assets must be an object.");
  return pkg;
}

function escapeScript(source) {
  return source.replace(/<\/script/gi, "<\\/script");
}

function frameDocument(source, params, assets) {
  const payload = JSON.stringify({ params, assets }).replace(/</g, "\\u003c");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><style>html,body,#root{margin:0;height:100%;background:transparent !important;}</style></head><body><div id="root"></div><script>
    const boot = ${payload};
    const listeners = [];
    const environmentListeners = [];
    const ctx = {
      params: boot.params,
      assets: boot.assets || {},
      environment: null,
      viewport: null,
      onParams(callback) { listeners.push(callback); },
      onEnvironment(callback) { environmentListeners.push(callback); if (ctx.environment) callback(ctx.environment); },
      emit(type, payload) { parent.postMessage({ channel: "faberforge", type, payload }, "*"); }
    };
    function clipPolygon(points, box) {
      const edges = [
        { inside: (p) => p.x >= box.left, intersect: (a, b) => ({ x: box.left, y: a.y + (b.y - a.y) * (box.left - a.x) / ((b.x - a.x) || 1) }) },
        { inside: (p) => p.x <= box.right, intersect: (a, b) => ({ x: box.right, y: a.y + (b.y - a.y) * (box.right - a.x) / ((b.x - a.x) || 1) }) },
        { inside: (p) => p.y >= box.top, intersect: (a, b) => ({ x: a.x + (b.x - a.x) * (box.top - a.y) / ((b.y - a.y) || 1), y: box.top }) },
        { inside: (p) => p.y <= box.bottom, intersect: (a, b) => ({ x: a.x + (b.x - a.x) * (box.bottom - a.y) / ((b.y - a.y) || 1), y: box.bottom }) }
      ];
      let output = points;
      edges.forEach((edge) => {
        const input = output;
        output = [];
        if (!input.length) return;
        let previous = input[input.length - 1];
        input.forEach((current) => {
          const currentInside = edge.inside(current);
          const previousInside = edge.inside(previous);
          if (currentInside) {
            if (!previousInside) output.push(edge.intersect(previous, current));
            output.push(current);
          } else if (previousInside) output.push(edge.intersect(previous, current));
          previous = current;
        });
      });
      return output;
    }
    function elementQuad(node) {
      const width = node.offsetWidth;
      const height = node.offsetHeight;
      const style = getComputedStyle(node);
      let corners = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
      if (style.transform && style.transform !== "none" && typeof DOMMatrix === "function") {
        const matrix = new DOMMatrix(style.transform);
        const origin = style.transformOrigin.split(" ");
        const ox = parseFloat(origin[0]) || 0;
        const oy = parseFloat(origin[1]) || 0;
        corners = corners.map((point) => {
          const local = new DOMPoint(point.x - ox, point.y - oy).matrixTransform(matrix);
          return { x: local.x + ox, y: local.y + oy };
        });
      }
      const minX = Math.min.apply(null, corners.map((point) => point.x));
      const minY = Math.min.apply(null, corners.map((point) => point.y));
      const rect = node.getBoundingClientRect();
      return corners.map((point) => ({ x: point.x - minX + rect.left, y: point.y - minY + rect.top }));
    }
    function visiblePolygon(node) {
      let points = elementQuad(node);
      let parent = node.parentElement;
      while (parent) {
        const style = getComputedStyle(parent);
        const overflow = style.overflow + " " + style.overflowX + " " + style.overflowY;
        if (/(hidden|clip|scroll|auto)/.test(overflow)) {
          const box = parent.getBoundingClientRect();
          points = clipPolygon(points, box);
        }
        parent = parent.parentElement;
      }
      return clipPolygon(points, { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });
    }
    function reportHits() {
      const regions = [];
      document.querySelectorAll("button, a, input, select, textarea, [role='button'], [data-faberforge-hit]").forEach((node) => {
        const style = getComputedStyle(node);
        if (style.pointerEvents === "none" || style.visibility === "hidden" || style.display === "none") return;
        const points = visiblePolygon(node);
        if (points.length >= 3) regions.push({ points: points });
      });
      parent.postMessage({ channel: "faberforge", type: "hit-regions", payload: { regions } }, "*");
    }
    window.addEventListener("message", (event) => {
      const data = event.data;
      if (event.source !== parent || !data || data.channel !== "faberforge") return;
      if (data.type === "params") {
        ctx.params = data.params;
        listeners.forEach((callback) => callback(ctx.params));
        requestAnimationFrame(reportHits);
      }
      if (data.type === "environment") {
        ctx.environment = data.payload;
        environmentListeners.forEach((callback) => callback(ctx.environment));
      }
      if (data.type === "viewport") ctx.viewport = data.payload;
      if (data.type === "pointer" && data.payload) {
        const target = document.elementFromPoint(data.payload.x, data.payload.y);
        if (!target) return;
        if (typeof target.focus === "function") target.focus();
        target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: data.payload.x, clientY: data.payload.y, view: window }));
      }
    });
    new MutationObserver(() => requestAnimationFrame(reportHits)).observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    window.addEventListener("resize", reportHits);
    try {
      ${escapeScript(source)}
      mount(document.getElementById("root"), ctx);
      reportHits();
      parent.postMessage({ channel: "faberforge", type: "ready" }, "*");
    } catch (error) {
      parent.postMessage({ channel: "faberforge", type: "error", payload: String(error && error.message || error) }, "*");
    }
  <\/script></body></html>`;
}

function mountFrame(frame, source, params, assets) {
  frame.srcdoc = frameDocument(source, params, assets || {});
}

function memoryStorageScript() {
  return `<script>
    (function () {
      function memoryStorage() {
        var data = {};
        return {
          getItem: function (key) { return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null; },
          setItem: function (key, value) { data[key] = String(value); },
          removeItem: function (key) { delete data[key]; },
          clear: function () { data = {}; },
          key: function (index) { return Object.keys(data)[index] || null; },
          get length() { return Object.keys(data).length; }
        };
      }
      try { window.localStorage.getItem("__faberforge__"); }
      catch (error) {
        Object.defineProperty(window, "localStorage", { value: memoryStorage() });
        Object.defineProperty(window, "sessionStorage", { value: memoryStorage() });
      }
      window.FaberForgeEnvironment = {
        publish: function (state) {
          parent.postMessage({ channel: "faberforge", type: "environment-state", payload: state || {} }, "*");
        }
      };
      window.addEventListener("message", function (event) {
        var data = event.data;
        if (event.source !== parent || !data || data.channel !== "faberforge") return;
        if (data.type === "viewport" && data.payload && data.payload.safeArea) {
          var root = document.documentElement;
          root.style.setProperty("--faberforge-safe-top", data.payload.safeArea.top + "px");
          root.style.setProperty("--faberforge-safe-right", data.payload.safeArea.right + "px");
          root.style.setProperty("--faberforge-safe-bottom", data.payload.safeArea.bottom + "px");
          root.style.setProperty("--faberforge-safe-left", data.payload.safeArea.left + "px");
        }
      });
    })();
  <\/script>`;
}

function applicationDocument(html) {
  const injection = `<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">` + memoryStorageScript();
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (match) => match + injection);
  return "<!DOCTYPE html><html><head>" + injection + "</head><body>" + html + "</body></html>";
}

function mountEnvironment(pkg) {
  if (pkg.version === 2) {
    els.environmentFrame.srcdoc = applicationDocument(pkg.document);
    return;
  }
  mountFrame(els.environmentFrame, pkg.source, {}, {});
}

function renderEnvironment() {
  const environment = activeEnvironment();
  if (!environment) return;
  mountEnvironment(environment.package);
}

function forwardModuleClick(event) {
  const rect = els.moduleFrame.getBoundingClientRect();
  els.moduleFrame.contentWindow.postMessage({
    channel: "faberforge",
    type: "pointer",
    payload: { type: "click", x: event.clientX - rect.left, y: event.clientY - rect.top },
  }, "*");
}

function applyHitRegions(regions) {
  els.hitLayer.replaceChildren();
  (regions || []).forEach((region) => {
    const points = region.points || [];
    if (points.length < 3) return;
    const hit = document.createElement("div");
    hit.className = "module-hit";
    hit.style.clipPath = "polygon(" + points.map((point) => point.x + "px " + point.y + "px").join(", ") + ")";
    hit.addEventListener("click", forwardModuleClick);
    els.hitLayer.appendChild(hit);
  });
}

function safeArea() {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const area = {
    top: parseFloat(style.paddingTop) || 0,
    right: parseFloat(style.paddingRight) || 0,
    bottom: parseFloat(style.paddingBottom) || 0,
    left: parseFloat(style.paddingLeft) || 0,
  };
  probe.remove();
  return area;
}

function viewportPayload() {
  const rect = els.preview.getBoundingClientRect();
  const visual = window.visualViewport;
  return {
    width: rect.width,
    height: rect.height,
    safeArea: safeArea(),
    visualViewport: visual ? { width: visual.width, height: visual.height, offsetTop: visual.offsetTop, offsetLeft: visual.offsetLeft } : null,
    fullscreen: document.body.classList.contains("preview-fullscreen"),
  };
}

function publishViewport() {
  const payload = viewportPayload();
  const message = { channel: "faberforge", type: "viewport", payload };
  if (els.environmentFrame.contentWindow) els.environmentFrame.contentWindow.postMessage(message, "*");
  if (els.moduleFrame.contentWindow) els.moduleFrame.contentWindow.postMessage(message, "*");
}

function syncFullscreenViewport() {
  if (!document.body.classList.contains("preview-fullscreen")) {
    els.preview.style.top = "";
    els.preview.style.height = "";
    publishViewport();
    return;
  }
  const visual = window.visualViewport;
  if (visual) {
    els.preview.style.top = visual.offsetTop + "px";
    els.preview.style.height = visual.height + "px";
  }
  publishViewport();
}

function renderModule() {
  const module = activeModule();
  els.controls.replaceChildren();
  if (!module) {
    els.moduleFrame.removeAttribute("srcdoc");
    els.hitLayer.replaceChildren();
    return;
  }
  els.hitLayer.replaceChildren();
  mountFrame(els.moduleFrame, module.current.source, module.params, module.current.assets || {});
  for (const parameter of module.current.parameters) {
    const wrap = document.createElement("label");
    wrap.className = "control";
    const title = document.createElement("span");
    title.textContent = parameter.label || parameter.id;
    wrap.appendChild(title);
    let input;
    if (parameter.type === "toggle") {
      input = document.createElement("input");
      input.type = "checkbox";
      input.checked = Boolean(module.params[parameter.id]);
    } else if (parameter.type === "select") {
      input = document.createElement("select");
      for (const option of parameter.options) {
        const item = document.createElement("option");
        item.value = option.value;
        item.textContent = option.label;
        input.appendChild(item);
      }
      input.value = module.params[parameter.id];
    } else {
      input = document.createElement("input");
      input.type = parameter.type === "slider" ? "range" : parameter.type === "color" ? "color" : "number";
      if (parameter.min !== undefined) input.min = parameter.min;
      if (parameter.max !== undefined) input.max = parameter.max;
      if (parameter.step !== undefined) input.step = parameter.step;
      input.value = module.params[parameter.id];
    }
    input.dataset.parameter = parameter.id;
    const output = document.createElement("output");
    output.textContent = String(module.params[parameter.id]) + (parameter.unit ? " " + parameter.unit : "");
    const publish = async () => {
      const value = parameter.type === "toggle" ? input.checked : parameter.type === "number" || parameter.type === "slider" ? Number(input.value) : input.value;
      module.params[parameter.id] = value;
      output.textContent = String(value) + (parameter.unit ? " " + parameter.unit : "");
      els.moduleFrame.contentWindow.postMessage({ channel: "faberforge", type: "params", params: module.params }, "*");
      await writeLibrary();
    };
    input.addEventListener("input", publish);
    input.addEventListener("change", publish);
    wrap.appendChild(input);
    if (parameter.type !== "toggle" && parameter.type !== "color" && parameter.type !== "select") wrap.appendChild(output);
    els.controls.appendChild(wrap);
  }
}

function fillSelect(select, items, activeId) {
  select.replaceChildren();
  for (const item of items) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.name;
    select.appendChild(option);
  }
  select.value = activeId;
}

function renderLists() {
  fillSelect(els.environmentSelect, state.environments, state.activeEnvironmentId);
  fillSelect(els.moduleSelect, state.modules, state.activeModuleId);
  els.environmentList.replaceChildren();
  for (const environment of state.environments) {
    const item = document.createElement("li");
    item.textContent = environment.name + " · protected";
    els.environmentList.appendChild(item);
  }
  els.moduleList.replaceChildren();
  for (const module of state.modules) {
    const item = document.createElement("li");
    item.textContent = module.name + (module.previous ? " · previous version retained" : "");
    els.moduleList.appendChild(item);
  }
  els.revisionList.replaceChildren();
  for (const revision of state.revisions) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Restore " + revision.name;
    button.addEventListener("click", () => restoreRevision(revision.id));
    item.appendChild(button);
    els.revisionList.appendChild(item);
  }
}

function renderWorkshop() {
  renderLists();
  renderEnvironment();
  renderModule();
}

async function loadJson(file) {
  return JSON.parse(await file.text());
}

async function importModulePackage(pkg) {
  validateModule(pkg);
  const existing = state.modules.find((item) => item.id === pkg.id);
  if (existing) {
    const previousParameters = existing.current.parameters;
    existing.previous = existing.current;
    existing.previousParams = existing.params;
    existing.current = pkg;
    existing.name = pkg.name;
    existing.params = mergeParams(pkg.parameters, existing.params, previousParameters);
  } else {
    state.modules.push({ id: pkg.id, name: pkg.name, current: pkg, previous: null, params: defaultsFor(pkg.parameters) });
  }
  state.activeModuleId = pkg.id;
  await writeLibrary();
  renderWorkshop();
}

async function replaceEnvironment(pkg) {
  validateEnvironment(pkg);
  const existing = state.environments.find((item) => item.id === pkg.id);
  if (existing) existing.package = pkg, existing.name = pkg.name;
  else state.environments.push({ id: pkg.id, name: pkg.name, package: pkg });
  state.activeEnvironmentId = pkg.id;
  await writeLibrary();
  renderWorkshop();
}

async function restoreRevision(id) {
  const revision = state.revisions.find((item) => item.id === id);
  if (!revision) return;
  state.activeEnvironmentId = revision.environmentId;
  state.activeModuleId = revision.moduleId;
  const module = activeModule();
  if (module && revision.modulePackage) {
    module.previous = module.current;
    module.current = revision.modulePackage;
    module.params = structuredClone(revision.params);
  }
  await writeLibrary();
  renderWorkshop();
  status(els.vaultStatus, "Restored " + revision.name);
}

async function seedIfEmpty() {
  if (state.environments.length) return;
  const environment = validateEnvironment(await fetch("./examples/message-board.environment.json").then((response) => response.json()));
  const module = validateModule(await fetch("./examples/combat-fan.module.json").then((response) => response.json()));
  state.environments = [{ id: environment.id, name: environment.name, package: environment }];
  state.modules = [{ id: module.id, name: module.name, current: module, previous: null, params: defaultsFor(module.parameters) }];
  state.activeEnvironmentId = environment.id;
  state.activeModuleId = module.id;
  await writeLibrary();
}

function download(name, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function bind() {
  document.querySelectorAll("[data-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll("[data-tab]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
      document.querySelectorAll(".panel").forEach((panel) => { panel.hidden = panel.id !== button.dataset.tab; });
    });
  });
  els.environmentSelect.addEventListener("change", async () => {
    state.activeEnvironmentId = els.environmentSelect.value;
    await writeLibrary();
    renderWorkshop();
  });
  els.moduleSelect.addEventListener("change", async () => {
    state.activeModuleId = els.moduleSelect.value;
    await writeLibrary();
    renderWorkshop();
  });
  document.querySelector("#module-import").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      const before = JSON.stringify(activeEnvironment().package);
      await importModulePackage(await loadJson(file));
      if (JSON.stringify(activeEnvironment().package) !== before) throw new Error("Environment changed during module import.");
      status(els.workshopStatus, "Module imported. Compatible settings were kept.");
    } catch (error) {
      status(els.workshopStatus, error.message);
    }
  });
  document.querySelector("#rollback-module").addEventListener("click", async () => {
    const module = activeModule();
    if (!module || !module.previous) {
      status(els.workshopStatus, "No previous module version is stored.");
      return;
    }
    const current = module.current;
    const currentParams = module.params;
    module.current = module.previous;
    module.params = module.previousParams || defaultsFor(module.current.parameters);
    module.previous = current;
    module.previousParams = currentParams;
    await writeLibrary();
    renderWorkshop();
    status(els.workshopStatus, "Rolled back to the previous module version.");
  });
  document.querySelector("#environment-import").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      const pkg = validateEnvironment(await loadJson(file));
      const confirmed = window.confirm("Replace the protected environment " + pkg.name + "? This does not import a module.");
      if (!confirmed) return;
      await replaceEnvironment(pkg);
      status(els.workshopStatus, "Environment replaced by explicit owner action.");
    } catch (error) {
      status(els.workshopStatus, error.message);
    }
  });
  document.querySelector("#save-revision").addEventListener("click", async () => {
    const name = document.querySelector("#revision-name").value.trim() || "Untitled revision";
    const module = activeModule();
    state.revisions.unshift({
      id: crypto.randomUUID(),
      name,
      createdAt: new Date().toISOString(),
      environmentId: state.activeEnvironmentId,
      moduleId: state.activeModuleId,
      modulePackage: module ? structuredClone(module.current) : null,
      params: module ? structuredClone(module.params) : {},
    });
    await writeLibrary();
    renderLists();
    status(els.vaultStatus, "Saved " + name);
  });
  document.querySelector("#export-backup").addEventListener("click", () => {
    download("faberforge-backup.json", { format: "faberforge-backup", version: 1, exportedAt: new Date().toISOString(), library: state });
  });
  document.querySelector("#import-backup").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      const backup = await loadJson(file);
      if (!backup || backup.format !== "faberforge-backup" || backup.version !== 1 || !backup.library) throw new Error("Not a FaberForge backup.");
      for (const environment of backup.library.environments || []) validateEnvironment(environment.package);
      for (const module of backup.library.modules || []) validateModule(module.current);
      Object.assign(state, backup.library);
      await writeLibrary();
      renderWorkshop();
      status(els.vaultStatus, "Backup restored.");
    } catch (error) {
      status(els.vaultStatus, error.message);
    }
  });
  document.querySelector("#fullscreen-preview").addEventListener("click", () => {
    document.body.classList.add("preview-fullscreen");
    document.querySelector("#exit-fullscreen").hidden = false;
    syncFullscreenViewport();
  });
  document.querySelector("#exit-fullscreen").addEventListener("click", () => {
    document.body.classList.remove("preview-fullscreen");
    document.querySelector("#exit-fullscreen").hidden = true;
    syncFullscreenViewport();
  });
  window.addEventListener("resize", syncFullscreenViewport);
  window.visualViewport?.addEventListener("resize", syncFullscreenViewport);
  window.visualViewport?.addEventListener("scroll", syncFullscreenViewport);
  document.querySelector("#export-module").addEventListener("click", () => {
    const module = activeModule();
    if (!module) return;
    download(module.id + ".module-export.json", {
      format: "faberforge-module-export",
      version: 1,
      module: module.current,
      configuration: module.params,
    });
  });
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.channel !== "faberforge") return;
    if (event.source !== els.moduleFrame.contentWindow && event.source !== els.environmentFrame.contentWindow) return;
    if (data.type === "error") status(els.workshopStatus, data.payload);
    if (data.type === "select") status(els.workshopStatus, "Selected " + data.payload.name);
    if (data.type === "hit-regions" && event.source === els.moduleFrame.contentWindow) applyHitRegions(data.payload && data.payload.regions);
    if (data.type === "environment-state" && event.source === els.environmentFrame.contentWindow) {
      state.environmentState = data.payload || {};
      if (els.moduleFrame.contentWindow) {
        els.moduleFrame.contentWindow.postMessage({ channel: "faberforge", type: "environment", payload: state.environmentState }, "*");
      }
    }
    if (data.type === "ready") publishViewport();
  });
}

async function start() {
  bind();
  const saved = await readLibrary();
  if (saved) Object.assign(state, saved);
  await seedIfEmpty();
  renderWorkshop();
}

start().catch((error) => status(els.workshopStatus, error.message));
window.FaberForge = { state, writeLibrary };
