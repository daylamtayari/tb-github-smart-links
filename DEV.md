# Development

GitHub Smart Links is a Thunderbird MailExtension (manifest v3). The code is
plain JavaScript with no bundler. npm is only used for the pinned `web-ext`
(lint and packaging) and for running the unit tests.

## Running from source

1. Thunderbird ▸ Tools ▸ Developer Tools ▸ **Debug Add-ons**.
2. **Load Temporary Add-on…** and select `manifest.json`.
3. Click **Reload** on the same page after code changes. A temporary add-on is
   removed when Thunderbird restarts.

## Commands

```sh
npm ci          # install the pinned web-ext (needed for lint/build only)
npm test        # unit tests (Node 20+)
npm run lint    # web-ext lint
npm run build   # package dist/tb-github-smart-links-<version>.xpi
```

- **Lint warnings:** expect 3, all from Firefox-only checks: Firefox doesn't
  know Thunderbird's `compose` permission, and two warnings that
  `data_collection_permissions` is newer than `strict_min_version` in Firefox
  terms. Lint only fails on errors.
- **Pinned build tool:** `web-ext` is pinned to an exact version in
  `package-lock.json`, so a build never fetches a newer release. Dependabot
  proposes updates.
- **`npm audit`:** it flags `node-forge`, which web-ext only uses for driving
  Android devices. Lint and build never run that code.
- **Packaged files:** `web-ext build` includes everything except dotfiles and
  the `--ignore-files` list in `package.json` (tests, npm files, `DEV.md`,
  `dist/`, `node_modules/`). Add new dev-only files there.
- **Version:** `version` lives in `manifest.json` (what Thunderbird uses) and
  in `package.json` / `package-lock.json`. Keep them in sync.

## Layout

```
manifest.json         MV3 manifest
background.js         compose-script registration, messaging, toolbar button
lib/urls.js           GitHub URL recognition, site matching, API endpoints, templates
lib/github.js         REST/GraphQL client, token selection, cache
lib/settings.js       settings defaults and storage
compose/compose.js    paste handling, inline chip, toolbar conversion (runs in the compose editor)
options/              settings page
icons/icon.svg        original artwork (no GitHub logos; those are trademarks)
tests/                unit tests (node:test)
```

The `lib/` files are classic scripts with a `module.exports` guard, so the
background page can load them directly and `node:test` can `require` them.

## How it works

### Sites and API endpoints

| Site type | User enters | Link host | API base (where the token goes) |
|---|---|---|---|
| github.com | Token(s) only | `github.com` | `https://api.github.com` |
| Enterprise Cloud (data residency) | Subdomain host, e.g. `example.ghe.com` | `example.ghe.com` | `https://api.example.ghe.com` |
| Enterprise Server | Base URL, e.g. `https://github.example.com` | `github.example.com` | `https://github.example.com/api/v3` (GraphQL: `/api/graphql`) |

github.com is present by default with no token; Enterprise sites are added
explicitly. There are no wildcards and only HTTPS is accepted. The manifest
declares `https://*/*` as an *optional* host permission, and the specific API
origin of each site is requested when you click **Save** or **Test tokens**.
Permission requests happen synchronously inside the click handlers, as
Thunderbird requires.

### Link recognition (`lib/urls.js`)

Only anchored path patterns on exact configured hosts are recognised.

| Type | Path | API |
|---|---|---|
| Issue | `/{owner}/{repo}/issues/{n}` | `GET /repos/{o}/{r}/issues/{n}` |
| Pull request | `/{owner}/{repo}/pull/{n}[/files\|/commits\|/checks]` | `GET /repos/{o}/{r}/pulls/{n}` |
| Discussion | `/{owner}/{repo}/discussions/{n}` | GraphQL `repository.discussion(number)` |
| Commit | `/{owner}/{repo}/commit/{sha}` (7–40 hex), `/pull/{n}/commits/{sha}` | `GET /repos/{o}/{r}/commits/{sha}` |
| Release | `/{owner}/{repo}/releases/tag/{tag}` | `GET /repos/{o}/{r}/releases/tags/{tag}` |
| Repository | `/{owner}/{repo}` | `GET /repos/{o}/{r}` |

- Owner: `[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})`. Repo: `[A-Za-z0-9._-]{1,100}`.
- Fragments such as `#issuecomment-…` are kept in the inserted URL.
- Reserved top-level paths (`orgs`, `settings`, `notifications`, `marketplace`,
  `search`, `pulls`, `issues`, …) are never treated as owners, which matters
  for bare repository links.
- URLs that different parsers could read differently are rejected: backslashes,
  whitespace or control characters, userinfo, a written authority that differs
  from the parsed host, explicit ports, and non-HTTPS.

### API client and tokens (`lib/github.js`)

- Requests send `Authorization: Bearer <token>`,
  `Accept: application/vnd.github+json` and
  `X-GitHub-Api-Version: 2022-11-28`, with `credentials: "omit"` and a timeout.
- **Token selection:** tokens whose owner label matches the link's owner are
  tried first, then unlabelled tokens. A 404 moves on to the next token.
  Labelled tokens are never used for other owners.
- **Public lookups:** if the per-site option is on and every token fails, the
  request is retried without a token. Never for discussions (GraphQL requires
  auth).
- **SAML SSO:** a 403 with an `X-GitHub-SSO` header is reported as "authorise
  this token for SSO".
- **Redirects:** `redirect: "manual"`, so the token is never re-sent to a
  redirect target. This yields an opaque-redirect response that is reported as
  "renamed or moved". A possible improvement is following the redirect once
  *without* the token to learn the new path, then retrying with the token if
  it's on the same API host.
- **Cache:** successful lookups are cached for 10 minutes; failures are not
  cached.

### Compose script (`compose/compose.js`)

- **Paste:** only a single pasted URL with a collapsed selection outside an
  existing link is intercepted, and the parsed, normalised URL is what gets
  inserted, not the raw pasted text. Only the verified URL returned by the
  background script is written into the message.
- **Chip:** drawn inside a closed shadow root attached to an empty
  `<ghsl-chip>` element outside `<body>`, so its contents are never saved with
  the message. The empty element is removed before sending and whenever a saved
  draft is reopened. <kbd>Tab</kbd> converts, <kbd>Esc</kbd> dismisses.
- **Toolbar button (convert all):** only the user's own visible text. Quoted
  replies, the "On … wrote:" line, inline forwards and hidden content are
  skipped. At most 20 links per click, 4 lookups at a time, with a confirmation
  above 3.
- **Isolation:** the compose script never receives tokens or site
  configuration beyond the hosts and base URLs it needs to recognise links.
- **Format check:** `getComposeDetails` is read once per tab and only
  `isPlainText` is kept; if it can't be determined the add-on stays off.
- **Insertion:** titles are inserted as text; the icon SVG is parsed with
  `DOMParser` from a static string.

### Data disclosure

Because credentials leave the add-on, the manifest declares
`data_collection_permissions: { required: ["authenticationInfo"] }`. The README's
Privacy & security section opens with the matching data-disclosure table; keep
the two in sync when anything new is sent.

## CI and releases

- `.github/workflows/build.yml` runs on every push to `main` and every pull
  request: `npm ci`, a check that `manifest.json` and `package.json` versions
  match, `npm test`, `npm run lint`, `npm run build`, and uploads the `.xpi` as
  a workflow artifact.
- `.github/workflows/autorelease.yml` runs when a `vX.Y` or `vX.Y.Z` tag is
  pushed. It checks that the tag matches the `manifest.json` version, runs the
  tests, builds the `.xpi`, and publishes a GitHub release with the `.xpi` plus
  `SHA256SUMS` and `MD5SUMS`.
- Dependabot keeps the GitHub Actions and npm (`web-ext`) versions up to date.

To cut a release:

```sh
# bump "version" in manifest.json, then sync package.json and the lockfile:
npm version --no-git-tag-version 1.0.1
git commit -am "Release 1.0.1"
git tag v1.0.1
git push origin main v1.0.1
```
