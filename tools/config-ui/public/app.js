const TOKEN_KEY = "raybin-config-token";

function readToken() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const fromHash = hash.get("token");
  if (fromHash) {
    sessionStorage.setItem(TOKEN_KEY, fromHash);
    window.history.replaceState(null, "", window.location.pathname);
    return fromHash;
  }
  return sessionStorage.getItem(TOKEN_KEY) || "";
}

const token = readToken();
let state = null;
let dirty = false;

function toast(message, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.className = `toast${isError ? " error" : ""}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add("hidden"), 3500);
}

async function api(path, options = {}) {
  const headers = { Authorization: `Bearer ${token}`, ...(options.headers || {}) };
  if (options.body) headers["Content-Type"] = "application/json";
  const response = await fetch(path, { ...options, headers });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function getPath(obj, dotPath) {
  return dotPath.split(".").reduce((acc, part) => (acc && typeof acc === "object" ? acc[part] : undefined), obj);
}

function setPath(obj, dotPath, value) {
  const parts = dotPath.split(".");
  let cursor = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!cursor[parts[i]] || typeof cursor[parts[i]] !== "object") cursor[parts[i]] = {};
    cursor = cursor[parts[i]];
  }
  cursor[parts.at(-1)] = value;
}

function markDirty(next = true) {
  dirty = next;
  document.getElementById("save-all").disabled = !dirty;
  if (state) document.getElementById("raw-json").textContent = JSON.stringify(state.config, null, 2);
}

function renderFiles() {
  const ul = document.getElementById("files-status");
  const rows = [
    ["config.json", state.files.configExists],
    ["atlas-url", state.files.atlasUrlExists],
    ["scanner-presets.json", state.files.presetsExists],
    ["apps-icons.map.json", state.files.iconsMapExists],
    ["secrets.env", state.files.secretsExists],
  ];
  ul.innerHTML = "";
  for (const [name, exists] of rows) {
    const li = document.createElement("li");
    li.className = "status-item";
    const label = document.createElement("code");
    label.textContent = name;
    const badge = document.createElement("span");
    badge.className = `badge ${exists ? "ok" : "warn"}`;
    badge.textContent = exists ? "Present" : "Missing";
    li.append(label, badge);
    ul.appendChild(li);
  }
}

function renderFormFields() {
  for (const el of document.querySelectorAll("[data-path]")) {
    const value = getPath(state.config, el.dataset.path);
    if (el.type === "checkbox") el.checked = Boolean(value);
    else el.value = value ?? "";
  }
  document.getElementById("atlas-url-file").value = state.atlasUrl || "";
  document.getElementById("app-search-dirs").value = (state.config.dotfiles?.appSearchDirs || []).join("\n");
  document.getElementById("music-sources").value = (state.config.music?.sources || []).join(", ");
  document.getElementById("raw-json").textContent = JSON.stringify(state.config, null, 2);
}

function renderIconsMap() {
  const container = document.getElementById("icons-map-rows");
  container.innerHTML = "";
  const entries = state.iconsMap?.entries || [];
  for (let i = 0; i < entries.length; i += 1) {
    const row = document.createElement("div");
    row.className = "pair-row";
    const icon = document.createElement("input");
    icon.type = "text";
    icon.value = entries[i].icon;
    icon.placeholder = "example.icns";
    icon.addEventListener("input", () => { entries[i].icon = icon.value; });
    const app = document.createElement("input");
    app.type = "text";
    app.value = entries[i].app;
    app.placeholder = "Example.app";
    app.addEventListener("input", () => { entries[i].app = app.value; });
    const remove = document.createElement("button");
    remove.className = "btn danger";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      entries.splice(i, 1);
      renderIconsMap();
    });
    row.append(icon, app, remove);
    container.appendChild(row);
  }
}

function renderPresets() {
  const container = document.getElementById("preset-rows");
  container.innerHTML = "";
  const presets = state.scannerPresets?.presets || {};
  for (const [name, paths] of Object.entries(presets)) {
    const row = document.createElement("div");
    row.className = "preset-row";
    const keyInput = document.createElement("input");
    keyInput.type = "text";
    keyInput.value = name;
    keyInput.addEventListener("change", () => {
      const next = keyInput.value.trim();
      if (!next || next === name) return;
      presets[next] = presets[name];
      delete presets[name];
      renderPresets();
    });
    const pathsInput = document.createElement("textarea");
    pathsInput.rows = 2;
    pathsInput.value = paths.join("\n");
    pathsInput.addEventListener("input", () => {
      presets[keyInput.value.trim() || name] = pathsInput.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    });
    const remove = document.createElement("button");
    remove.className = "btn danger";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      delete presets[name];
      renderPresets();
    });
    row.append(keyInput, pathsInput, remove);
    container.appendChild(row);
  }
  document.getElementById("exclude-globs").value = (state.scannerPresets?.excludeGlobs || []).join("\n");
}

function renderSecrets() {
  const list = document.getElementById("secrets-list");
  list.innerHTML = "";
  for (const entry of state.secrets?.entries || []) {
    const row = document.createElement("div");
    row.className = "secret-row";
    const key = document.createElement("code");
    key.textContent = entry.key;
    const actions = document.createElement("div");
    actions.className = "secret-actions";
    const badge = document.createElement("span");
    badge.className = `badge ${entry.configured ? (entry.isOpRef ? "ok" : "warn") : "err"}`;
    badge.textContent = entry.configured ? (entry.isOpRef ? "op:// ref" : "Set (plaintext)") : "Unset";
    actions.appendChild(badge);
    if (entry.configured) {
      const remove = document.createElement("button");
      remove.className = "btn danger";
      remove.textContent = "Remove";
      remove.addEventListener("click", async () => {
        try {
          const data = await api("/api/secrets", {
            method: "POST",
            body: JSON.stringify({ key: entry.key, remove: true }),
          });
          state.secrets = data.secrets;
          renderSecrets();
          toast(`Removed ${entry.key}.`);
        } catch (err) {
          toast(err.message, true);
        }
      });
      actions.appendChild(remove);
    }
    row.append(key, actions);
    list.appendChild(row);
  }
}

function renderAll() {
  document.getElementById("config-dir-label").textContent = state.configDir;
  renderFiles();
  renderFormFields();
  renderIconsMap();
  renderPresets();
  renderSecrets();
}

function bindEvents() {
  for (const button of document.querySelectorAll(".nav-item")) {
    button.addEventListener("click", () => {
      document.querySelectorAll(".nav-item").forEach((el) => el.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((el) => el.classList.remove("active"));
      button.classList.add("active");
      document.getElementById(`tab-${button.dataset.tab}`).classList.add("active");
    });
  }

  for (const el of document.querySelectorAll("[data-path]")) {
    el.addEventListener("input", () => {
      const value =
        el.type === "checkbox"
          ? el.checked
          : el.type === "number"
            ? Number(el.value)
            : el.value;
      setPath(state.config, el.dataset.path, value);
      markDirty(true);
    });
  }

  document.getElementById("app-search-dirs").addEventListener("input", (event) => {
    setPath(
      state.config,
      "dotfiles.appSearchDirs",
      event.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
    );
    markDirty(true);
  });

  document.getElementById("music-sources").addEventListener("input", (event) => {
    setPath(
      state.config,
      "music.sources",
      event.target.value.split(",").map((s) => s.trim()).filter(Boolean),
    );
    markDirty(true);
  });

  document.getElementById("save-all").addEventListener("click", async () => {
    try {
      const data = await api("/api/config", {
        method: "POST",
        body: JSON.stringify({ config: state.config }),
      });
      state = data.state;
      renderAll();
      markDirty(false);
      toast("Saved config.json.");
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.getElementById("init-files").addEventListener("click", async () => {
    try {
      const data = await api("/api/init", { method: "POST", body: JSON.stringify({}) });
      state = data.state;
      renderAll();
      toast(data.created.length ? `Created: ${data.created.join(", ")}` : "All starter files already exist.");
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.getElementById("save-atlas-url").addEventListener("click", async () => {
    try {
      const url = document.getElementById("atlas-url-file").value;
      const data = await api("/api/atlas-url", { method: "POST", body: JSON.stringify({ url }) });
      state = data.state;
      renderFiles();
      toast("Saved atlas-url.");
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.getElementById("add-icon-row").addEventListener("click", () => {
    state.iconsMap.entries.push({ icon: "", app: "" });
    renderIconsMap();
  });

  document.getElementById("save-icons-map").addEventListener("click", async () => {
    try {
      const data = await api("/api/icons-map", {
        method: "POST",
        body: JSON.stringify({ iconsMap: state.iconsMap }),
      });
      state = data.state;
      renderIconsMap();
      renderFiles();
      toast("Saved apps-icons.map.json.");
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.getElementById("add-preset-row").addEventListener("click", () => {
    const key = `preset-${Object.keys(state.scannerPresets.presets).length + 1}`;
    state.scannerPresets.presets[key] = ["~/path"];
    renderPresets();
  });

  document.getElementById("save-presets").addEventListener("click", async () => {
    try {
      state.scannerPresets.excludeGlobs = document
        .getElementById("exclude-globs")
        .value.split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const data = await api("/api/scanner-presets", {
        method: "POST",
        body: JSON.stringify({ scannerPresets: state.scannerPresets }),
      });
      state = data.state;
      renderPresets();
      renderFiles();
      toast("Saved scanner-presets.json.");
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.getElementById("save-secret").addEventListener("click", async () => {
    const keyInput = document.getElementById("secret-key");
    const valueInput = document.getElementById("secret-value");
    try {
      const data = await api("/api/secrets", {
        method: "POST",
        body: JSON.stringify({ key: keyInput.value, value: valueInput.value }),
      });
      state.secrets = data.secrets;
      keyInput.value = "";
      valueInput.value = "";
      renderSecrets();
      toast("Saved secret to secrets.env (chmod 600).");
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.getElementById("run-checks").addEventListener("click", async () => {
    const out = document.getElementById("doctor-results");
    out.textContent = "Running checks…";
    try {
      const data = await api("/api/check", { method: "POST", body: JSON.stringify({}) });
      out.innerHTML = "";
      const cfgRow = document.createElement("div");
      cfgRow.className = "check-row";
      cfgRow.innerHTML = `<strong>config.json</strong> <span class="badge ${data.checks.config.ok ? "ok" : "err"}">${data.checks.config.ok ? "OK" : "FAIL"}</span>`;
      if (!data.checks.config.ok) {
        const pre = document.createElement("pre");
        pre.textContent = data.checks.config.errors.join("\n");
        cfgRow.appendChild(pre);
      }
      out.appendChild(cfgRow);

      for (const item of data.checks.scripts) {
        const row = document.createElement("div");
        row.className = "check-row";
        const name = document.createElement("strong");
        name.textContent = `${item.name} `;
        const badge = document.createElement("span");
        badge.className = `badge ${item.ok ? "ok" : "err"}`;
        badge.textContent = item.ok ? "OK" : "FAIL";
        row.append(name, badge);
        if (!item.ok && item.output) {
          const pre = document.createElement("pre");
          pre.textContent = item.output;
          row.appendChild(pre);
        }
        out.appendChild(row);
      }
    } catch (err) {
      out.textContent = err.message;
    }
  });
}

async function init() {
  bindEvents();
  try {
    state = await api("/api/state");
    renderAll();
  } catch (err) {
    toast(err.message, true);
  }
}

init();
