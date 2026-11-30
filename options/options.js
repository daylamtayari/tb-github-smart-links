/* global GHSLUrls, GHSLSettings, GHSLGitHub */
"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const sitesEl = $("#sites");
const statusEl = $("#status");

const TYPE_LABELS = {
  issue: "Issues",
  pull: "Pull requests",
  discussion: "Discussions",
  commit: "Commits",
  release: "Releases",
  repo: "Repositories",
};

function setStatus(el, text, cls = "") {
  el.textContent = text;
  el.className = cls;
}

// ---------------------------------------------------------------------------
// Link types
// ---------------------------------------------------------------------------

function renderTypes(types) {
  const body = $("#types");
  body.replaceChildren();
  for (const name of GHSLUrls.TYPES) {
    const tr = document.createElement("tr");
    tr.dataset.type = name;
    const enabled = document.createElement("input");
    enabled.type = "checkbox";
    enabled.className = "enabled";
    enabled.checked = types[name].enabled !== false;
    const format = document.createElement("input");
    format.type = "text";
    format.className = "format";
    format.spellcheck = false;
    format.value = types[name].format;
    const cells = [enabled, document.createTextNode(TYPE_LABELS[name]), format].map((child) => {
      const td = document.createElement("td");
      td.appendChild(child);
      return td;
    });
    tr.append(...cells);
    body.appendChild(tr);
  }
}

function readTypes() {
  const types = {};
  for (const tr of $("#types").querySelectorAll("tr")) {
    const name = tr.dataset.type;
    types[name] = {
      enabled: $(".enabled", tr).checked,
      format: $(".format", tr).value.trim() || GHSLSettings.DEFAULT_TYPES[name].format,
    };
  }
  return types;
}

// ---------------------------------------------------------------------------
// Sites and tokens
// ---------------------------------------------------------------------------

function addTokenRow(card, token = {}) {
  const row = $("#tokenTemplate").content.firstElementChild.cloneNode(true);
  $(".token", row).value = token.token || "";
  $(".owners", row).value = token.owners || "";
  $(".reveal", row).addEventListener("click", (e) => {
    const input = $(".token", row);
    input.type = input.type === "password" ? "text" : "password";
    e.target.textContent = input.type === "password" ? "Show" : "Hide";
  });
  $(".removeToken", row).addEventListener("click", () => row.remove());
  $(".tokens", card).appendChild(row);
  return row;
}

function updateCardMode(card) {
  const type = $(".type", card).value;
  for (const t of ["github", "ghe", "server"]) card.classList.toggle(t, t === type);
}

function addSiteCard(site) {
  const card = $("#siteTemplate").content.firstElementChild.cloneNode(true);
  card.dataset.id = site.id || GHSLSettings.newId();
  $(".type", card).value = site.type || "github";
  $(".enabled", card).checked = site.enabled !== false;
  $(".anonymous", card).checked = !!site.anonymous;
  $(".host", card).value = site.host || "";
  $(".baseUrl", card).value = site.baseUrl || "";
  for (const t of site.tokens || []) addTokenRow(card, t);

  $(".type", card).addEventListener("change", () => updateCardMode(card));
  $(".remove", card).addEventListener("click", () => card.remove());
  $(".addToken", card).addEventListener("click", () => $(".token", addTokenRow(card)).focus());
  $(".test", card).addEventListener("click", () => testCard(card));

  updateCardMode(card);
  sitesEl.appendChild(card);
  return card;
}

function readCard(card) {
  const type = $(".type", card).value;
  const site = {
    id: card.dataset.id,
    type,
    enabled: $(".enabled", card).checked,
    anonymous: $(".anonymous", card).checked,
    tokens: [...card.querySelectorAll(".token-item")]
      .map((row) => ({ token: $(".token", row).value.trim(), owners: $(".owners", row).value.trim() }))
      .filter((t) => t.token),
  };
  if (type === "ghe") {
    const raw = $(".host", card).value.trim();
    site.host = GHSLUrls.normalizeGheHost(raw) || raw;
  } else if (type === "server") {
    const raw = $(".baseUrl", card).value.trim();
    site.baseUrl = GHSLUrls.normalizeServerUrl(raw) || raw;
  }
  return site;
}

function validate(site) {
  if (site.type === "ghe") {
    if (/^http:/i.test(site.host || "")) return "Only HTTPS is supported";
    if ((site.host || "").includes("*")) return "Wildcards aren't allowed; enter your host, e.g. example.ghe.com";
    if (!GHSLUrls.normalizeGheHost(site.host)) return "Enter your Enterprise Cloud host, e.g. example.ghe.com";
  } else if (site.type === "server") {
    if (/^http:/i.test(site.baseUrl || "")) {
      return "Plain http:// is not supported: your token would be sent unencrypted. Use https://";
    }
    if (!GHSLUrls.normalizeServerUrl(site.baseUrl)) return "Enter the server's address without a path, e.g. https://github.example.com";
  }
  for (const t of site.tokens) {
    if (/\s/.test(t.token)) return "Tokens can't contain spaces";
  }
  return null;
}

function readForm() {
  return {
    mode: (document.querySelector('input[name="mode"]:checked') || {}).value || "ask",
    types: readTypes(),
    sites: [...sitesEl.querySelectorAll(".site")].map(readCard),
  };
}

function validateForm(settings) {
  const seen = new Set();
  for (const [i, site] of settings.sites.entries()) {
    const problem = validate(site);
    if (problem) return `Site ${i + 1}: ${problem}`;
    const origin = GHSLUrls.siteOrigin(Object.assign({}, site, { enabled: true }));
    if (seen.has(origin)) return `Site ${i + 1}: ${origin} is listed twice`;
    seen.add(origin);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Permissions — must be requested synchronously inside the click handler.
// ---------------------------------------------------------------------------

function requestOrigins(origins) {
  if (origins.length === 0) return Promise.resolve(true);
  return browser.permissions.request({ origins });
}

function testCard(card) {
  const site = Object.assign(readCard(card), { enabled: true });
  const rows = [...card.querySelectorAll(".token-item")];
  const problem = validate(site);
  if (problem || rows.length === 0) {
    const msg = problem || "Add a token first";
    if (rows[0]) setStatus($(".result", rows[0]), msg, "result err");
    else setStatus(statusEl, msg, "err");
    return;
  }
  requestOrigins(GHSLUrls.originsForSites([site])).then((granted) => {
    for (const row of rows) {
      const out = $(".result", row);
      if (!granted) {
        setStatus(out, "✗ Permission to access the site was declined", "result err");
        continue;
      }
      setStatus(out, "Testing…", "result");
      GHSLGitHub.testToken(site, $(".token", row).value.trim()).then(
        (login) => setStatus(out, `✓ Connected as ${login}`, "result ok"),
        (e) => setStatus(out, `✗ ${e.message}`, "result err")
      );
    }
  });
}

function save() {
  const settings = readForm();
  const problem = validateForm(settings);
  if (problem) {
    setStatus(statusEl, problem, "err");
    return;
  }
  requestOrigins(GHSLUrls.originsForSites(settings.sites))
    .then(async (granted) => {
      await GHSLSettings.save(settings);
      if (granted) setStatus(statusEl, "Saved", "ok");
      else setStatus(statusEl, "Saved, but Thunderbird was not granted access to some sites — links there won't be converted", "err");
    })
    .catch((e) => setStatus(statusEl, `Could not save: ${e.message}`, "err"));
}

// ---------------------------------------------------------------------------

async function init() {
  const current = await GHSLSettings.load();
  const mode = document.querySelector(`input[name="mode"][value="${current.mode}"]`);
  if (mode) mode.checked = true;
  renderTypes(current.types);
  for (const site of current.sites) addSiteCard(site);

  $("#addGhe").addEventListener("click", () => $(".host", addSiteCard({ type: "ghe", enabled: true })).focus());
  $("#addServer").addEventListener("click", () => $(".baseUrl", addSiteCard({ type: "server", enabled: true })).focus());
  $("#save").addEventListener("click", save);
  document.querySelector(".sample").addEventListener("click", (e) => e.preventDefault());
}

init();
