# GitHub Smart Links for Thunderbird

Paste a GitHub link while writing an email and Thunderbird offers to turn it into a readable link,
like Google Docs smart chips:

```
https://github.com/example-org/widgets/pull/482   →   example-org/widgets#482: Fix login redirect loop
                                                      (linked to the pull request)
```

Works with github.com, GitHub Enterprise Cloud with data residency (`*.ghe.com`) and GitHub
Enterprise Server, on Thunderbird 128+ for Windows, macOS and Linux.

## Features

- **Readable titles for pasted links.** Issues, pull requests, discussions, commits, releases and
  repositories become `owner/repo#123: Title` style links.
- **Convert existing links** in your own text with one click, skipping quoted mail and hidden content.
- **Works with GitHub Enterprise**, both Cloud with data residency and self-hosted Server.
- **Multiple tokens per site**, so links across several organisations resolve.
- **Customisable link text** per link type.
- **No server and no telemetry.** Lookups go straight from Thunderbird to GitHub's API.

## Usage

- **Paste a link.** A chip appears under it showing the title.
  - Press <kbd>Tab</kbd> or click **Convert** to replace the URL.
  - Press <kbd>Esc</kbd> or keep typing to leave it as is.
  - Press <kbd>Ctrl</kbd>+<kbd>Z</kbd> to undo a conversion.
- **Convert links already in your message.** Use this for links typed earlier or where you dismissed
  the chip: click **Smart links** in the compose toolbar.
  - It converts bare URLs and links whose text is the URL itself. Links with custom text are left alone.
  - Quoted replies, forwarded messages and hidden content are skipped (see [Security](#privacy--security)).
    This matters with GitHub notification emails, which are full of links.
  - It handles up to 20 links per click and asks first when there are more than 3.

The inserted link is text only, with no icon or emoji.

**Plain-text messages are ignored.** Plain text can't contain hyperlinks, so the add-on does
nothing in plain-text compose windows.

## Supported links

| Type | URL form | Default link text |
|---|---|---|
| Issue | `/owner/repo/issues/123` | `owner/repo#123: Title` |
| Pull request | `/owner/repo/pull/123`, plus `/files`, `/commits`, `/checks` | `owner/repo#123: Title` |
| Discussion | `/owner/repo/discussions/123` | `owner/repo#123: Title` |
| Commit | `/owner/repo/commit/<sha>`, `/owner/repo/pull/123/commits/<sha>` | `owner/repo@abc1234: First line of message` |
| Release | `/owner/repo/releases/tag/<tag>` | `owner/repo v1.2.3: Release name` |
| Repository | `/owner/repo` | `owner/repo` |

Each type can be switched off, and its link text changed, in settings.

**Not supported yet:** files, gists, projects, milestones and Actions runs.

## Installation

1. Download the latest `tb-github-smart-links-<version>.xpi` from the
   [Releases page](https://github.com/daylamtayari/tb-github-smart-links/releases/latest).
2. In Thunderbird open ☰ ▸ **Add-ons and Themes**.
3. Click the gear icon ▸ **Install Add-on From File…** and pick the downloaded `.xpi`.
4. The settings page opens. Follow [Setup](#setup) below.

The `.xpi` is not signed by Mozilla. If Thunderbird refuses to install it, check
`xpinstall.signatures.required` in Settings ▸ General ▸ **Config Editor…**.

To update, install the newer `.xpi` the same way. Your settings and tokens are kept.

## Setup

The settings page opens after installation. You can also reach it from
**Tools → Add-ons and Themes → GitHub Smart Links → Options**.

1. **Create a personal access token.** On GitHub, go to **Settings → Developer settings →
   Personal access tokens → Fine-grained tokens**:
   - Set an expiry date.
   - Choose the owner (yourself or an organisation) and the repositories.
   - Give **read-only** access to: Metadata, Issues, Pull requests, Contents (for commits and
     releases) and Discussions.

   Classic tokens also work, but private repositories need the `repo` scope, which grants full
   read/write access. That's far more than this add-on needs.
2. **Add it to the github.com site** in settings and click **Test tokens**. It should say
   "Connected as …".
3. **Several owners?** A fine-grained token covers one owner. Add a token for each organisation
   and put the organisation name in its **Owners** field.
   - A labelled token is tried first for that owner and never used for other owners.
   - Tokens without a label are tried for every repository on the site.
4. **Enterprise:** click **+ Enterprise Cloud site** and enter your host (e.g. `example.ghe.com`),
   or **+ Enterprise Server site** and enter its address (e.g. `https://github.example.com`).
   Then add tokens created on that instance.
5. **SAML SSO organisations:** authorise the token for the organisation on GitHub
   (**Configure SSO** next to the token). Until then, the chip tells you SSO authorisation is
   needed.
6. Click **Save** and approve Thunderbird's prompt to access those sites' APIs.

Other settings:

| Setting | Options |
|---|---|
| Behaviour | Offer with a chip (default), convert automatically, or off |
| Link types and text | Turn each type on or off and edit its template. Placeholders: `{repo}`, `{number}`, `{title}`, `{state}` (open, closed, merged, draft, …), `{shortSha}`, `{sha}`, `{tag}`, `{type}` |
| Public repos | Per site, off by default. When on, public repositories are looked up without a token if your tokens can't see them. Discussions always need a token. |

**Known limitation:** links to renamed or transferred repositories show "renamed or moved" instead
of converting. GitHub answers them with a redirect, and the add-on never follows redirects while
carrying your token.

## Privacy & security

**Data disclosure**

This add-on has no server, and the developer receives no data. To work, it sends the following
over HTTPS, and only to the API of the GitHub site that matches the link: `api.github.com`,
`api.<name>.ghe.com`, or your Enterprise Server's `/api/v3` and `/api/graphql`.

| Data | Why |
|---|---|
| Your personal access token(s) | To authenticate the lookup |
| The owner, repository and number, commit SHA or release tag from each link you convert | To look up its title |
| `GET /user` with each token, only when you click **Test tokens** | To show which account a token belongs to |

If you turn on public lookups for a site, a lookup can also be sent without a token. GitHub then
sees your IP address but no credentials.

Links are found by reading the message you're writing locally, in Thunderbird. Nothing else from
your messages, contacts or accounts is read or sent, and there is no telemetry. Because credentials
leave the add-on, the manifest declares the `authenticationInfo` data category. Thunderbird
versions with the built-in data-consent prompt show it when you install.

**Credentials**
- Tokens are stored unencrypted in the add-on's local storage in your Thunderbird profile, like
  other add-on settings. Use fine-grained, read-only tokens with an expiry date.
- A token is only sent to the API of the site it belongs to, only over HTTPS, and never to the
  pasted URL. Owner-labelled tokens are only used for their owners.
- Sites are listed explicitly: no wildcards, and `http://` addresses are rejected. The add-on
  starts with no site access and asks permission for each site's API.
- Requests omit cookies and never follow redirects.
- The compose window never sees your tokens. Only the add-on's background script talks to GitHub.

**What gets looked up**
- Only a URL you paste, or your own links when you click **Smart links**.
- The toolbar button skips:
  - quoted replies, the "On … wrote:" line and inline-forwarded messages
  - hidden content: `display:none`, `visibility:hidden`, transparent, clipped, zero-size or tiny text

  So a received email with hidden links can't make the add-on look up private titles and quote
  them back in your reply.
- Limitation: text coloured to match its background, e.g. white on white, isn't detected. Because
  quoted mail is skipped, such text can only come from something you wrote or pasted yourself.

**What gets inserted**
- Titles are inserted as text, never as HTML.
- The link written into your email is the cleaned-up URL that was checked, not the raw pasted text.
- URLs that different parsers might read differently, e.g. containing `\`, `@`, encoded hosts or
  explicit ports, are ignored.

## Development

See [DEV.md](DEV.md) for running from source, tests, linting, building and project layout.

## License

Released into the public domain under [The Unlicense](LICENSE).

## AI Disclosure

This project was designed and tested by humans but all code was generated by Claude Fable 5.1 and Opus 5.5.
