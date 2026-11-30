/* Settings defaults and storage helpers. Classic script; exposes globalThis.GHSLSettings. */
(function (root) {
  "use strict";

  const DEFAULT_TYPES = {
    issue: { enabled: true, format: "{repo}#{number}: {title}" },
    pull: { enabled: true, format: "{repo}#{number}: {title}" },
    discussion: { enabled: true, format: "{repo}#{number}: {title}" },
    commit: { enabled: true, format: "{repo}@{shortSha}: {title}" },
    release: { enabled: true, format: "{repo} {tag}: {title}" },
    repo: { enabled: true, format: "{repo}" },
  };

  const DEFAULTS = {
    mode: "ask", // "ask" (inline chip) | "auto" | "off"
    types: DEFAULT_TYPES,
    sites: [
      {
        id: "github-com",
        type: "github", // "github" | "ghe" (host) | "server" (baseUrl)
        enabled: true,
        anonymous: false, // look up public repos without a token
        tokens: [], // [{ token, owners: "org-a, org-b" }]; empty owners = any owner
      },
    ],
  };

  function clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  function withDefaults(stored) {
    const s = Object.assign(clone(DEFAULTS), stored || {});
    const types = {};
    for (const [name, def] of Object.entries(DEFAULT_TYPES)) {
      types[name] = Object.assign({}, def, (stored && stored.types && stored.types[name]) || {});
    }
    s.types = types;
    if (!Array.isArray(s.sites)) s.sites = clone(DEFAULTS.sites);
    s.sites = s.sites.map((site) => Object.assign({ enabled: true, anonymous: false, tokens: [] }, site));
    return s;
  }

  async function load() {
    const { settings } = await browser.storage.local.get("settings");
    return withDefaults(settings);
  }

  async function save(settings) {
    await browser.storage.local.set({ settings: withDefaults(settings) });
  }

  /** { issue: true, pull: false, ... } — what the compose script needs to recognise links. */
  function enabledTypes(settings) {
    const out = {};
    for (const [name, t] of Object.entries(settings.types)) out[name] = t.enabled !== false;
    return out;
  }

  function newId() {
    return "site-" + Math.random().toString(36).slice(2, 10);
  }

  const api = { DEFAULTS, DEFAULT_TYPES, withDefaults, load, save, enabledTypes, newId };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.GHSLSettings = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
