# Contributing to Album Play

Thanks for helping! Album Play is a small TypeScript app: a React client, one
Vercel serverless function, and shared provider-detection code.

## Run it locally

Requires Node.js 22.5+.

```sh
npm install
npm run dev        # builds the client, serves site + API on http://127.0.0.1:41783
npm run typecheck  # TypeScript check
npm test           # provider / share-link detection tests
npm run build      # production client build into public/
```

No environment variables or API keys are needed.

## Ground rules

- **Public links only.** Album Play must never sign in anywhere, bypass
  paywalls/DRM/access controls, or fetch private/local addresses. New
  providers map a public ID to the provider's official player or manifest —
  never embed an arbitrary page or iframe.
- **Privacy stays.** Recent fetches live in the visitor's browser
  (localStorage) only. Don't add server-side history, analytics, or tracking.
- **Honest UI.** If a link can't be fetched, show a short plain error and
  Open original — never a fake download button.
- Keep the clean glass look and minimal copy.

## Pull requests

1. Fork, branch from `main`, make one focused change.
2. Run `npm run typecheck`, `npm test`, and `npm run build`.
3. Describe what changed and how you tested it (a public test link helps).
