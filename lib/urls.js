/*
 * GitHub URL recognition and site matching. Classic script (no ES modules) so it can be loaded by
 * the background page, the compose script, the options page and Node tests.
 */
(function (root) {
  "use strict";

  const TYPES = ["issue", "pull", "discussion", "commit", "release", "repo"];

  const OWNER = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})";
  const REPO = "[A-Za-z0-9._-]{1,100}";
  const SHA = "[0-9a-fA-F]{7,40}";
  const BASE = `^/(${OWNER})/(${REPO})`;

  const PATTERNS = [
    { type: "issue", re: new RegExp(`${BASE}/issues/(\\d{1,9})$`) },
    { type: "commit", re: new RegExp(`${BASE}/pull/\\d{1,9}/commits/(${SHA})$`) },
    { type: "pull", re: new RegExp(`${BASE}/pull/(\\d{1,9})(?:/(?:files|commits|checks|changes))?$`) },
    { type: "discussion", re: new RegExp(`${BASE}/discussions/(\\d{1,9})$`) },
    { type: "commit", re: new RegExp(`${BASE}/commit/(${SHA})$`) },
    { type: "release", re: new RegExp(`${BASE}/releases/tag/([^?#]+)$`) },
    { type: "repo", re: new RegExp(`${BASE}$`) },
  ];

  // Top-level GitHub routes that are never user or organisation names.
  const RESERVED_OWNERS = new Set(
    [
      "about", "account", "apps", "blog", "codespaces", "collections", "contact", "customer-stories",
      "dashboard", "enterprise", "enterprises", "events", "explore", "features", "github-copilot",
      "issues", "join", "login", "logout", "marketplace", "new", "notifications", "organizations",
      "orgs", "pricing", "pulls", "readme", "search", "security", "sessions", "settings", "site",
      "sitemap", "sponsors", "stars", "team", "teams", "topics", "trending", "users", "watching",
    ].map((s) => s.toLowerCase())
  );

  function stripTrailingSlash(s) {
    return s.replace(/\/+$/, "");
  }

  /** Validate and normalise a host name ("example.ghe.com"). Wildcards are not allowed. */
  function normalizeHost(host) {
    const h = String(host || "")
      .trim()
      .toLowerCase()
      .replace(/^https:\/\//, "")
      .replace(/\/.*$/, "");
    return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h) ? h : null;
  }

  /** Enterprise Cloud with data residency lives on <subdomain>.ghe.com. */
  function normalizeGheHost(host) {
    const h = normalizeHost(host);
    return h && /^[a-z0-9-]+\.ghe\.com$/.test(h) ? h : null;
  }

  /** Enterprise Server base URL: HTTPS origin only (GHES is always served from the root). */
  function normalizeServerUrl(baseUrl) {
    try {
      const u = new URL(String(baseUrl || "").trim());
      if (u.protocol !== "https:" || u.username || u.password) return null;
      if (stripTrailingSlash(u.pathname) !== "" || u.search || u.hash) return null;
      return u.origin;
    } catch (e) {
      return null;
    }
  }

  /** The web origin links are matched against, or null if the site is misconfigured. */
  function siteOrigin(site) {
    if (!site || site.enabled === false) return null;
    if (site.type === "github") return "https://github.com";
    if (site.type === "ghe") {
      const h = normalizeGheHost(site.host);
      return h ? `https://${h}` : null;
    }
    if (site.type === "server") return normalizeServerUrl(site.baseUrl);
    return null;
  }

  /** REST and GraphQL endpoints for a site. The token is only ever sent here. */
  function apiEndpoints(site) {
    if (site.type === "github") return { rest: "https://api.github.com", graphql: "https://api.github.com/graphql" };
    if (site.type === "ghe") {
      const h = normalizeGheHost(site.host);
      return h ? { rest: `https://api.${h}`, graphql: `https://api.${h}/graphql` } : null;
    }
    if (site.type === "server") {
      const o = normalizeServerUrl(site.baseUrl);
      return o ? { rest: `${o}/api/v3`, graphql: `${o}/api/graphql` } : null;
    }
    return null;
  }

  function safeDecode(s) {
    try {
      return decodeURIComponent(s);
    } catch (e) {
      return null;
    }
  }

  /**
   * Parse a URL into a GitHub reference, or null if it isn't one we can resolve.
   * enabledTypes: optional { issue: true, ... }; types set to false are ignored.
   * Result: { url, site, type, owner, repo, number?, sha?, tag? }
   *   url – the normalised href; this is what gets looked up and inserted into the message
   */
  function parseGitHubUrl(urlString, sites, enabledTypes) {
    const raw = String(urlString).trim();
    // Reject characters that different URL parsers treat differently (backslashes, whitespace,
    // control characters). Userinfo ("user@host") is rejected after parsing.
    if (/[\\\s\u0000-\u001f\u007f]/.test(raw)) return null;
    let url;
    try {
      url = new URL(raw);
    } catch (e) {
      return null;
    }
    if (url.protocol !== "https:" || url.username || url.password || url.port !== "") return null;
    // The authority as literally written must be exactly the host we check (no percent-encoding,
    // IDN tricks or explicit ports), followed by the path/query/fragment or the end.
    const authority = raw.slice("https://".length).split(/[/?#]/, 1)[0];
    if (raw.slice(0, 8).toLowerCase() !== "https://" || authority.toLowerCase() !== url.host) return null;

    const site = (sites || []).find((s) => siteOrigin(s) === url.origin);
    if (!site) return null;

    const path = stripTrailingSlash(url.pathname);
    for (const { type, re } of PATTERNS) {
      const m = path.match(re);
      if (!m) continue;
      const [, owner, repo, value] = m;
      if (RESERVED_OWNERS.has(owner.toLowerCase()) || repo === "." || repo === "..") return null;
      if (enabledTypes && enabledTypes[type] === false) return null;
      const ref = { url: url.href, site, type, owner, repo };
      if (type === "commit") ref.sha = value.toLowerCase();
      else if (type === "release") {
        const tag = value.split("/").map(safeDecode);
        if (tag.includes(null)) return null;
        ref.tag = tag.join("/");
      } else if (type !== "repo") ref.number = Number(value);
      return ref;
    }
    return null;
  }

  /** Fill a "{repo}#{number}: {title}" style template. Unknown placeholders are left as-is. */
  function formatTemplate(template, values) {
    return String(template)
      .replace(/\{(\w+)\}/g, (whole, name) =>
        Object.prototype.hasOwnProperty.call(values, name) && values[name] != null ? String(values[name]) : whole
      )
      .trim();
  }

  /** Host permission patterns needed for a list of sites (API origins only). */
  function originsForSites(sites) {
    const origins = new Set();
    for (const site of sites || []) {
      if (site.enabled === false) continue;
      const api = apiEndpoints(site);
      if (api) origins.add(new URL(api.rest).origin + "/*");
    }
    return [...origins];
  }

  const api = {
    TYPES,
    parseGitHubUrl,
    siteOrigin,
    apiEndpoints,
    normalizeHost,
    normalizeGheHost,
    normalizeServerUrl,
    formatTemplate,
    originsForSites,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.GHSLUrls = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
