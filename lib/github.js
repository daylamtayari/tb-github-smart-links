/*
 * GitHub REST/GraphQL client: resolves a parsed reference (see urls.js) to a title.
 * Classic script; exposes globalThis.GHSLGitHub. Requires GHSLUrls.
 *
 * Tokens are only ever sent to the API endpoints of the site that matches the link
 * (api.github.com, api.<sub>.ghe.com, or <server>/api/v3 and /api/graphql).
 */
(function (root) {
  "use strict";

  const Urls = root.GHSLUrls || (typeof require === "function" ? require("./urls.js") : null);

  const CACHE_TTL_MS = 10 * 60 * 1000;
  const TIMEOUT_MS = 15000;
  const cache = new Map(); // url -> { expires, promise }

  class GitHubError extends Error {
    constructor(code, message, extra) {
      super(message);
      // config | permission | auth | sso | moved | ratelimit | forbidden | notfound | network | http
      this.code = code;
      Object.assign(this, extra || {});
    }
  }

  // Which error to report when every token failed, most actionable first.
  const ERROR_PRIORITY = ["sso", "auth", "moved", "forbidden", "notfound"];

  function ext() {
    return root.browser || root.messenger;
  }

  async function ensurePermission(url) {
    const e = ext();
    if (e && e.permissions) {
      const origin = new URL(url).origin;
      const ok = await e.permissions.contains({ origins: [origin + "/*"] });
      if (!ok) throw new GitHubError("permission", `Thunderbird has not been granted access to ${new URL(url).host}`);
    }
  }

  /**
   * One API request. token may be null (anonymous lookup of public data).
   * Redirects are never followed: "manual" yields an opaque response we report as "moved"
   * (renamed or transferred repository) without sending the token anywhere else.
   */
  async function request(url, token, { method = "GET", body } = {}) {
    if (new URL(url).protocol !== "https:") throw new GitHubError("config", "Refusing to use a non-HTTPS API address");
    await ensurePermission(url);
    const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
    if (token) headers.Authorization = "Bearer " + token;
    if (body) headers["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        credentials: "omit",
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new GitHubError("network", `Could not reach ${new URL(url).host}: ${e.message}`);
    }
    if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
      throw new GitHubError("moved", "This repository was renamed or moved; open the link to see its new address");
    }
    if (res.ok) return res.json();
    const header = (name) => (res.headers && res.headers.get ? res.headers.get(name) : null);
    if (res.status === 401) throw new GitHubError("auth", "GitHub rejected the token (401) — it may have expired");
    if (res.status === 403 || res.status === 429) {
      if (header("x-github-sso")) {
        throw new GitHubError("sso", "This token must be authorised for the organisation's SSO — see Settings");
      }
      if (header("x-ratelimit-remaining") === "0" || res.status === 429) {
        throw new GitHubError("ratelimit", "GitHub rate limit reached; try again later");
      }
      throw new GitHubError("forbidden", "The token doesn't have access to this (403)");
    }
    if (res.status === 404) throw new GitHubError("notfound", "Not found, or the token doesn't have access");
    throw new GitHubError("http", `GitHub returned HTTP ${res.status}`);
  }

  const enc = encodeURIComponent;

  /** Fetch the item for one ref with one token (or anonymously). Returns template values. */
  async function fetchItem(ref, endpoints, token) {
    const repoPath = `${endpoints.rest}/repos/${enc(ref.owner)}/${enc(ref.repo)}`;
    const base = { repo: `${ref.owner}/${ref.repo}`, type: ref.type };
    switch (ref.type) {
      case "issue": {
        const d = await request(`${repoPath}/issues/${ref.number}`, token);
        return Object.assign(base, { number: ref.number, title: d.title || "", state: d.state || "" });
      }
      case "pull": {
        const d = await request(`${repoPath}/pulls/${ref.number}`, token);
        const state = d.merged_at ? "merged" : d.draft && d.state === "open" ? "draft" : d.state || "";
        return Object.assign(base, { number: ref.number, title: d.title || "", state });
      }
      case "commit": {
        const d = await request(`${repoPath}/commits/${enc(ref.sha)}`, token);
        const message = (d.commit && d.commit.message) || "";
        const sha = d.sha || ref.sha;
        return Object.assign(base, { sha, shortSha: sha.slice(0, 7), title: message.split("\n")[0], state: "" });
      }
      case "release": {
        const d = await request(`${repoPath}/releases/tags/${enc(ref.tag)}`, token);
        const state = d.draft ? "draft" : d.prerelease ? "pre-release" : "";
        return Object.assign(base, { tag: d.tag_name || ref.tag, title: d.name || d.tag_name || ref.tag, state });
      }
      case "repo": {
        const d = await request(repoPath, token);
        return Object.assign(base, { title: d.description || "", state: d.archived ? "archived" : "" });
      }
      case "discussion": {
        if (!token) throw new GitHubError("notfound", "Discussions can only be looked up with a token");
        const query =
          "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){discussion(number:$number){title closed}}}";
        const d = await request(endpoints.graphql, token, {
          method: "POST",
          body: { query, variables: { owner: ref.owner, name: ref.repo, number: ref.number } },
        });
        const disc = d && d.data && d.data.repository && d.data.repository.discussion;
        if (!disc) throw new GitHubError("notfound", "Discussion not found, or the token doesn't have access");
        return Object.assign(base, { number: ref.number, title: disc.title || "", state: disc.closed ? "closed" : "open" });
      }
      default:
        throw new GitHubError("notfound", "Unsupported link");
    }
  }

  /** Tokens to try for a ref: labelled for this owner first, then unlabelled. */
  function tokensFor(site, owner) {
    const labelled = [];
    const general = [];
    for (const t of site.tokens || []) {
      if (!t || !t.token) continue;
      const owners = String(t.owners || "")
        .split(/[\s,]+/)
        .map((o) => o.trim().toLowerCase())
        .filter(Boolean);
      if (owners.length === 0) general.push(t.token);
      else if (owners.includes(owner.toLowerCase())) labelled.push(t.token);
    }
    return labelled.concat(general);
  }

  async function resolveUncached(ref) {
    const site = ref.site;
    const endpoints = Urls.apiEndpoints(site);
    if (!endpoints) throw new GitHubError("config", "This GitHub site isn't configured correctly");
    const tokens = tokensFor(site, ref.owner);
    const attempts = tokens.slice();
    if (site.anonymous) attempts.push(null);
    if (attempts.length === 0) {
      throw new GitHubError("config", `No GitHub token is set up for ${ref.owner} on this site`);
    }
    const errors = [];
    for (const token of attempts) {
      try {
        return await fetchItem(ref, endpoints, token);
      } catch (e) {
        if (!ERROR_PRIORITY.includes(e.code)) throw e; // network, rate limit, permission: stop
        errors.push(e);
      }
    }
    errors.sort((a, b) => ERROR_PRIORITY.indexOf(a.code) - ERROR_PRIORITY.indexOf(b.code));
    throw errors[0];
  }

  /** Resolve a parsed reference. Results (and in-flight requests) are cached per URL. */
  function resolve(ref) {
    const now = Date.now();
    const hit = cache.get(ref.url);
    if (hit && hit.expires > now) return hit.promise;
    const promise = resolveUncached(ref).catch((e) => {
      cache.delete(ref.url); // don't cache failures
      throw e;
    });
    cache.set(ref.url, { expires: now + CACHE_TTL_MS, promise });
    return promise;
  }

  function clearCache() {
    cache.clear();
  }

  /** Build the link text for a resolved item using the user's template for its type. */
  function linkText(info, settings) {
    const t = settings.types && settings.types[info.type];
    const text = Urls.formatTemplate((t && t.format) || "{repo}: {title}", info);
    return text || info.repo;
  }

  /** Check one token against a site: returns the login it belongs to. */
  async function testToken(site, token) {
    const endpoints = Urls.apiEndpoints(site);
    if (!endpoints) throw new GitHubError("config", "Enter a valid site first");
    if (!token) throw new GitHubError("config", "Enter a token");
    const me = await request(`${endpoints.rest}/user`, token);
    return me.login || "OK";
  }

  const api = { resolve, linkText, testToken, clearCache, tokensFor, GitHubError };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.GHSLGitHub = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
