# Swiss QR-bill API

A small, free, open-source API that turns invoice data (JSON) into the Swiss QR-bill payment part (SVG). Runs on Cloudflare Workers.

```bash
curl -X POST https://api.swissqr.dev/v1/qrbill \
  -H "Content-Type: application/json" -o qr-bill.svg \
  -d '{"currency":"CHF","amount":450,"creditor":{"account":"CH93 0076 2011 6238 5295 7","name":"Muster AG","address":"Musterstrasse","buildingNumber":"7","zip":"3011","city":"Bern","country":"CH"},"message":"Invoice 2026-042"}'
```

Website: **https://swissqr.dev**. API, field reference and "try it" form: **https://api.swissqr.dev**.

## Endpoints

| Route | Returns |
|---|---|
| `POST /v1/qrbill` | `image/svg+xml`, the 210 × 105 mm payment part |
| `POST /v1/validate` | `{ valid, accountType, referenceType }` |
| `GET /` | Docs + try-it page |
| `POST /mcp` | Remote MCP server (Streamable HTTP, stateless) with the tools `create_qr_bill` and `validate_qr_bill` |

## MCP

Add `https://api.swissqr.dev/mcp` as a remote MCP server / custom connector in Claude, ChatGPT, Cursor or any MCP client. No sign-in. The tools use the same validation, limits and privacy rules as the REST API.

## Security design

- **Stateless:** no database, no storage, no secrets. Cloudflare observability (request logs) is disabled in `wrangler.jsonc`, and the code never logs request data.
- **Strict input:** every field is rebuilt from an allowlist (unknown keys, including `__proto__`, are rejected), type-checked, length-limited and restricted to the official QR-bill character set (no control characters, emoji, RTL overrides or look-alike scripts).
- **Safe SVG:** user text is XML-escaped (tested with `<script>`/`<foreignObject>` payloads). SVG responses carry `Content-Security-Policy: default-src 'none'; …; sandbox`, so even a directly opened SVG can't run or load anything.
- **Limits:** 16 KB body limit, JSON content type required, 60 requests/minute per IP (Workers rate limiting binding).
- **No leaks:** errors return clear validation messages, never stack traces or internals. `Cache-Control: no-store` on all API responses.
- **Docs page:** strict CSP (no inline scripts/styles, `frame-ancestors 'none'`); the preview shows the SVG as an `<img>` (scripts never run in images) and error text is set via `textContent`.
- **Domain:** `.dev` is HSTS-preloaded (browsers only ever use HTTPS), DNSSEC is on, TLS 1.2+ only. The domain sends no email, and null MX, SPF `-all`, DMARC `p=reject` and an empty DKIM record tell receivers to reject anything that claims to come from it.
- **Small dependency surface:** `hono`, `swissqrbill`, and for `/mcp` the official MCP SDK with `zod`.

Note: `wrangler.jsonc` aliases `svg-engine` to its pure-JS build. Without it, Wrangler bundles the browser build, which needs a DOM and fails on Workers.

## Develop

```bash
npm install
npm test           # 41 tests incl. injection, limits, rate limiting, MCP
npm run typecheck
npm run dev        # http://localhost:8787
```

## Deploy

```bash
npx wrangler login
npm run deploy
```

The Worker is served only on its custom domain (`routes` in `wrangler.jsonc`); the workers.dev address is disabled.
