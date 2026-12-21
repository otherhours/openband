# Running Openband RSS (Two Zero-Host-Exposure Options)

Both setups run the exact same Dispatch Folio UI (`dist/`) and SSRF-hardened feed engine (`src/feeds/*` + `src/worker/index.ts`), with zero database and zero auth code to maintain.

---

## Option 1: Hardened Local Podman Container (Mac only, zero cloud)

Keeps macOS completely free of Node/npm/`workerd`. Runtime image contains **only** static `dist/` + a single bundled `server.mjs` (zero `node_modules/`), runs as non-root `node`, read-only rootfs, all Linux capabilities dropped, zero host mounts, bound strictly to loopback `127.0.0.1:8788`.

```sh
cd /Users/hgo/repos/openband/rss-core
./run-container.sh
# Open http://127.0.0.1:8788
```

Manage it:
```sh
podman logs -f openband-rss-app   # watch logs
podman rm -f openband-rss-app     # stop & remove
```

Notes:
- Fetches come from your residential IP (often avoids datacenter bot checks like Akamai/CBC).
- Includes a real `node:dns/promises` `dnsGuard` + bounded 64-entry in-memory cache (`304 HIT` on repeat refreshes).
- Your subscriptions, read state, and saves live strictly in your browser's `IndexedDB` (export OPML anytime via **Sources → Export OPML**).

---

## Option 2: Cloudflare Worker + Cloudflare Access (Mac + iPhone, zero Mac runtime)

Nothing runs on your Mac at all—you open an HTTPS URL in any browser, and Cloudflare blocks every unauthenticated request **at the edge** before your Worker ever executes (zero public `/api/*` surface for bots or AI scanners).

### 1. Deploy from inside `podman-sandbox` (keeps Mac clean)
```sh
podman-sandbox up openband-deploy
podman-sandbox sync openband-deploy /Users/hgo/repos/openband
podman-sandbox exec openband-deploy -- "cd /work/rss-core && npm install --no-audit --no-fund && npm run typecheck && npm test && npm run build && npx wrangler deploy"
```
*(Authenticate Wrangler once inside the container or pass a scoped `CLOUDFLARE_API_TOKEN` for that deploy only, then destroy the sandbox with `podman-sandbox down openband-deploy`.)*

### 2. Attach a Custom Domain
In Cloudflare Dashboard → **Workers & Pages** → `openband-rss-core` → **Settings → Domains & Routes → Add Custom Domain** (e.g., `rss.yourdomain.com`).
- Using a custom domain (instead of bare `*.workers.dev`) ensures Cloudflare's edge `caches.default` coalesces repeated refreshes cleanly.

### 3. Put Cloudflare Access in front of everything (free up to 50 users)
In Cloudflare Dashboard → **Zero Trust → Access → Applications → Add an application → Self-hosted**:
1. **Domain:** `rss.yourdomain.com` (covers both `/` and `/api/*` automatically).
2. **Policy:** *Allow* → Emails → your own email address (One-Time PIN or passkey/Apple/Google SSO).
3. Save. Zero code changes, zero database, zero public proxy exposure.

*Optional:* Stay on the **Workers Free** plan (hard 100k req/day cap, $0 possible bill). If you ever upgrade to Workers Paid ($5/mo), set a hard $5 monthly Spend Limit in Cloudflare Billing.
