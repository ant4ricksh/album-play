# Security Policy

## Reporting a vulnerability

Please report security issues privately via GitHub's
[private vulnerability reporting](https://github.com/ant4ricksh/album-play/security/advisories/new)
instead of opening a public issue. You'll get a response as soon as possible.

## Scope notes

- Album Play fetches **public** links that visitors paste. It blocks
  private/local addresses at every redirect hop and never executes remote
  scripts, signs in, or bypasses access controls.
- Embedded players are built only from an allowlist of known providers and
  public IDs (`server/src/providers.ts`) — arbitrary pages/iframes are never
  embedded.
- There are no accounts, no API keys, and no server-side history: Recent
  fetches live only in each visitor's browser (localStorage).
- Don't paste private tokens or confidential links into the site; anyone with
  a public link can fetch it, and the server will too.
