"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const U = require("../lib/urls.js");
const G = require("../lib/github.js");
const S = require("../lib/settings.js");

const settings = S.withDefaults({});
const site = (extra) => Object.assign({ id: "g", type: "github", enabled: true, anonymous: false, tokens: [] }, extra);
const ref = (url, s) => U.parseGitHubUrl(url, [s]);

/** routes: { url: { status, body, headers } | (opts) => reply }. Records calls. */
function mockFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    let r = routes[url];
    if (typeof r === "function") r = r(opts);
    if (!r) r = { status: 404, body: {} };
    if (r.redirect) return { type: "opaqueredirect", status: 0, ok: false, headers: new Map(), json: async () => ({}) };
    const headers = new Map(Object.entries(r.headers || {}));
    return { type: "basic", ok: r.status === 200, status: r.status, headers, json: async () => r.body };
  };
  return calls;
}

test.beforeEach(() => G.clearCache());

test("issue lookup: bearer token to api.github.com, no redirects, no cookies", async () => {
  const s = site({ tokens: [{ token: "t1" }] });
  const calls = mockFetch({
    "https://api.github.com/repos/example-org/widgets/issues/77": { status: 200, body: { title: "Crash <when> saving & drafts", state: "open" } },
  });
  const info = await G.resolve(ref("https://github.com/example-org/widgets/issues/77", s));
  assert.equal(G.linkText(info, settings), "example-org/widgets#77: Crash <when> saving & drafts");
  assert.equal(calls[0].opts.headers.Authorization, "Bearer t1");
  assert.equal(calls[0].opts.headers["X-GitHub-Api-Version"], "2022-11-28");
  assert.equal(calls[0].opts.redirect, "manual");
  assert.equal(calls[0].opts.credentials, "omit");
});

test("pull request states", async () => {
  const s = site({ tokens: [{ token: "t" }] });
  const cases = [
    [{ state: "closed", merged_at: "2026-01-01" }, "merged"],
    [{ state: "open", draft: true }, "draft"],
    [{ state: "open" }, "open"],
  ];
  for (const [body, expected] of cases) {
    G.clearCache();
    mockFetch({ "https://api.github.com/repos/o/r/pulls/1": { status: 200, body: Object.assign({ title: "T" }, body) } });
    const info = await G.resolve(ref("https://github.com/o/r/pull/1", s));
    assert.equal(info.state, expected);
  }
});

test("commit, release, repo and discussion lookups", async () => {
  const s = site({ tokens: [{ token: "t" }] });
  const calls = mockFetch({
    "https://api.github.com/repos/o/r/commits/abcdef1": { status: 200, body: { sha: "abcdef1234567890", commit: { message: "Fix login\n\nDetails" } } },
    "https://api.github.com/repos/o/r/releases/tags/release%2F2.0": { status: 200, body: { tag_name: "release/2.0", name: "Spring release" } },
    "https://api.github.com/repos/o/r": { status: 200, body: { description: "Widgets library" } },
    "https://api.github.com/graphql": { status: 200, body: { data: { repository: { discussion: { title: "Roadmap", closed: false } } } } },
  });
  assert.equal(G.linkText(await G.resolve(ref("https://github.com/o/r/commit/abcdef1", s)), settings), "o/r@abcdef1: Fix login");
  assert.equal(G.linkText(await G.resolve(ref("https://github.com/o/r/releases/tag/release%2F2.0", s)), settings), "o/r release/2.0: Spring release");
  assert.equal(G.linkText(await G.resolve(ref("https://github.com/o/r", s)), settings), "o/r");
  assert.equal(G.linkText(await G.resolve(ref("https://github.com/o/r/discussions/3", s)), settings), "o/r#3: Roadmap");
  const gql = calls.find((c) => c.url.endsWith("/graphql"));
  assert.equal(gql.opts.method, "POST");
  assert.deepEqual(JSON.parse(gql.opts.body).variables, { owner: "o", name: "r", number: 3 });
});

test("Enterprise Server and ghe.com use their own API hosts", async () => {
  const server = { id: "s", type: "server", baseUrl: "https://github.example.com", tokens: [{ token: "pat" }] };
  const cloud = { id: "c", type: "ghe", host: "example.ghe.com", tokens: [{ token: "pat2" }] };
  const calls = mockFetch({
    "https://github.example.com/api/v3/repos/o/r/issues/1": { status: 200, body: { title: "A" } },
    "https://api.example.ghe.com/repos/o/r/issues/2": { status: 200, body: { title: "B" } },
  });
  assert.equal((await G.resolve(ref("https://github.example.com/o/r/issues/1", server))).title, "A");
  assert.equal((await G.resolve(ref("https://example.ghe.com/o/r/issues/2", cloud))).title, "B");
  assert.equal(calls.length, 2);
});

test("owner-labelled tokens first, other owners' tokens never used", async () => {
  const s = site({ tokens: [{ token: "general" }, { token: "other", owners: "someone-else" }, { token: "mine", owners: "Example-Org, x" }] });
  assert.deepEqual(G.tokensFor(s, "example-org"), ["mine", "general"]);
  const calls = mockFetch({
    "https://api.github.com/repos/example-org/w/issues/1": (opts) =>
      opts.headers.Authorization === "Bearer general" ? { status: 200, body: { title: "ok" } } : { status: 404, body: {} },
  });
  assert.equal((await G.resolve(ref("https://github.com/example-org/w/issues/1", s))).title, "ok");
  assert.deepEqual(calls.map((c) => c.opts.headers.Authorization), ["Bearer mine", "Bearer general"]);
});

test("anonymous lookup only when enabled, after tokens, without Authorization", async () => {
  const off = site({ tokens: [] });
  await assert.rejects(G.resolve(ref("https://github.com/o/r/issues/1", off)), { code: "config" });
  const on = site({ anonymous: true, tokens: [{ token: "t" }] });
  const calls = mockFetch({
    "https://api.github.com/repos/o/r/issues/1": (opts) =>
      opts.headers.Authorization ? { status: 404, body: {} } : { status: 200, body: { title: "public" } },
  });
  assert.equal((await G.resolve(ref("https://github.com/o/r/issues/1", on))).title, "public");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].opts.headers.Authorization, undefined);
});

test("error mapping: SSO, expired token, moved repo, rate limit", async () => {
  const s = site({ tokens: [{ token: "t" }] });
  mockFetch({ "https://api.github.com/repos/o/r/issues/1": { status: 403, headers: { "x-github-sso": "required; url=https://github.com/orgs/o/sso" } } });
  await assert.rejects(G.resolve(ref("https://github.com/o/r/issues/1", s)), { code: "sso" });
  mockFetch({ "https://api.github.com/repos/o/r/issues/2": { status: 401 } });
  await assert.rejects(G.resolve(ref("https://github.com/o/r/issues/2", s)), { code: "auth" });
  mockFetch({ "https://api.github.com/repos/o/r/issues/3": { redirect: true } });
  await assert.rejects(G.resolve(ref("https://github.com/o/r/issues/3", s)), { code: "moved" });
  mockFetch({ "https://api.github.com/repos/o/r/issues/4": { status: 403, headers: { "x-ratelimit-remaining": "0" } } });
  await assert.rejects(G.resolve(ref("https://github.com/o/r/issues/4", s)), { code: "ratelimit" });
});

test("most actionable error wins across tokens", async () => {
  const s = site({ tokens: [{ token: "a" }, { token: "b" }] });
  mockFetch({
    "https://api.github.com/repos/o/r/issues/1": (opts) =>
      opts.headers.Authorization === "Bearer a" ? { status: 404 } : { status: 401 },
  });
  await assert.rejects(G.resolve(ref("https://github.com/o/r/issues/1", s)), { code: "auth" });
});

test("discussions are never looked up anonymously", async () => {
  const calls = mockFetch({});
  const s = site({ anonymous: true });
  await assert.rejects(G.resolve(ref("https://github.com/o/r/discussions/1", s)), { code: "notfound" });
  assert.equal(calls.length, 0);
});

test("settings defaults and enabled types", () => {
  const d = S.withDefaults(undefined);
  assert.equal(d.sites[0].type, "github");
  assert.equal(d.sites[0].anonymous, false);
  assert.equal(d.types.issue.format, "{repo}#{number}: {title}");
  const custom = S.withDefaults({ types: { repo: { enabled: false } } });
  assert.equal(custom.types.repo.format, "{repo}");
  assert.deepEqual(S.enabledTypes(custom), { issue: true, pull: true, discussion: true, commit: true, release: true, repo: false });
});
