"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const U = require("../lib/urls.js");

const gh = { id: "g", type: "github", tokens: [] };
const ghe = { id: "c", type: "ghe", host: "example.ghe.com", tokens: [] };
const ghes = { id: "s", type: "server", baseUrl: "https://github.example.com", tokens: [] };
const sites = [gh, ghe, ghes];
const parse = (u, types) => U.parseGitHubUrl(u, sites, types);

test("issues, pull requests, discussions", () => {
  const i = parse("https://github.com/example-org/widgets/issues/77");
  assert.deepEqual([i.type, i.owner, i.repo, i.number, i.site], ["issue", "example-org", "widgets", 77, gh]);
  assert.equal(parse("https://github.com/example-org/widgets/pull/482").type, "pull");
  for (const sub of ["files", "commits", "checks", "changes"]) {
    assert.equal(parse(`https://github.com/example-org/widgets/pull/482/${sub}`).number, 482, sub);
  }
  assert.equal(parse("https://github.com/example-org/widgets/discussions/9").type, "discussion");
  assert.equal(parse("https://github.com/example-org/widgets/issues/77#issuecomment-1").url, "https://github.com/example-org/widgets/issues/77#issuecomment-1");
  assert.equal(parse("https://github.com/example-org/widgets/issues/77/").number, 77);
});

test("commits, releases, repositories", () => {
  const c = parse("https://github.com/example-org/widgets/commit/ABCDEF1234567");
  assert.deepEqual([c.type, c.sha], ["commit", "abcdef1234567"]);
  const pc = parse("https://github.com/example-org/widgets/pull/5/commits/abcdef1");
  assert.deepEqual([pc.type, pc.sha], ["commit", "abcdef1"]);
  assert.equal(parse("https://github.com/example-org/widgets/releases/tag/v1.2.3").tag, "v1.2.3");
  assert.equal(parse("https://github.com/example-org/widgets/releases/tag/release%2F2.0").tag, "release/2.0");
  assert.equal(parse("https://github.com/example-org/widgets").type, "repo");
  assert.equal(parse("https://github.com/example-org/widgets.js").repo, "widgets.js");
});

test("non-item pages and reserved routes are ignored", () => {
  for (const u of [
    "https://github.com/example-org",
    "https://github.com/example-org/widgets/issues",
    "https://github.com/example-org/widgets/pulls",
    "https://github.com/example-org/widgets/commit/xyz",
    "https://github.com/example-org/widgets/commit/abc12",
    "https://github.com/example-org/widgets/blob/main/README.md",
    "https://github.com/example-org/widgets/issues/77/extra",
    "https://github.com/example-org/widgets/pull/482/files/extra",
    "https://github.com/orgs/example-org",
    "https://github.com/settings/tokens",
    "https://github.com/marketplace/actions",
    "https://github.com/notifications/beta",
    "https://github.com/topics/thunderbird",
    "https://github.com/-bad/widgets",
    "https://github.com/example-org/..",
    "https://github.com/example-org/widgets/releases/tag/bad%E0%A4%A",
  ]) {
    assert.equal(parse(u), null, u);
  }
});

test("only listed sites over HTTPS; token-bearing hosts are exact", () => {
  assert.equal(parse("https://example.ghe.com/example-org/widgets/issues/1").site, ghe);
  assert.equal(parse("https://github.example.com/example-org/widgets/issues/1").site, ghes);
  for (const u of [
    "http://github.com/example-org/widgets/issues/1",
    "https://www.github.com/example-org/widgets/issues/1",
    "https://gist.github.com/example-org/abc",
    "https://other.ghe.com/example-org/widgets/issues/1",
    "https://github.com.evil.com/example-org/widgets/issues/1",
    "https://github.com:443/example-org/widgets/issues/1",
    "https://evil.com@github.com/example-org/widgets/issues/1",
    "https://github.com\\@evil.com/example-org/widgets/issues/1",
    "https://github.com%2F@evil.com/example-org/widgets/issues/1",
    "https://github.com/example-org/widgets/issues/1\tx",
    "javascript:alert(1)",
  ]) {
    assert.equal(parse(u), null, u);
  }
  assert.equal(U.parseGitHubUrl("https://github.com/a/b/issues/1", [{ ...gh, enabled: false }]), null);
  assert.equal(parse("HTTPS://GitHub.com/example-org/widgets/issues/1").url, "https://github.com/example-org/widgets/issues/1");
});

test("disabled link types are ignored", () => {
  assert.equal(parse("https://github.com/example-org/widgets", { repo: false }), null);
  assert.equal(parse("https://github.com/example-org/widgets/issues/1", { repo: false }).type, "issue");
});

test("site normalisation and API endpoints", () => {
  assert.equal(U.normalizeGheHost("https://Example.ghe.com/"), "example.ghe.com");
  assert.equal(U.normalizeGheHost("example.com"), null);
  assert.equal(U.normalizeGheHost("*.ghe.com"), null);
  assert.equal(U.normalizeServerUrl("https://github.example.com/"), "https://github.example.com");
  assert.equal(U.normalizeServerUrl("http://github.example.com"), null);
  assert.equal(U.normalizeServerUrl("https://example.com/github"), null);
  assert.deepEqual(U.apiEndpoints(gh), { rest: "https://api.github.com", graphql: "https://api.github.com/graphql" });
  assert.deepEqual(U.apiEndpoints(ghe), { rest: "https://api.example.ghe.com", graphql: "https://api.example.ghe.com/graphql" });
  assert.deepEqual(U.apiEndpoints(ghes), { rest: "https://github.example.com/api/v3", graphql: "https://github.example.com/api/graphql" });
  assert.deepEqual(U.originsForSites(sites).sort(), [
    "https://api.example.ghe.com/*",
    "https://api.github.com/*",
    "https://github.example.com/*",
  ]);
});

test("formatTemplate", () => {
  assert.equal(U.formatTemplate("{repo}#{number}: {title}", { repo: "a/b", number: 1, title: "T" }), "a/b#1: T");
  assert.equal(U.formatTemplate("{title} {nope}", { title: "T" }), "T {nope}");
});
