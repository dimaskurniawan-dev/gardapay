# GardaPay v0.1.0

Independent payment gateway sandbox for Droply and future projects. No real money, payable QR code or external ShopeePay request is enabled. Adapted from the earlier Droply Pay starter, with GardaPay branding, an API docs page, database-wide dashboard totals and automated test workflow.

## Local Windows setup (CMD)

Node.js 22.13+ required; use latest supported patch. No npm dependencies.

```cmd
git clone https://github.com/dimaskurniawan-dev/gardapay.git
cd gardapay
copy .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Put the two different generated values in .env as GARDAPAY_API_KEY and GARDAPAY_ADMIN_KEY. Never share or commit them. Do not use old DROPLY_PAY keys in this project. Run:

```cmd
npm test
npm start
```

Open http://localhost:3001/admin and http://localhost:3001/docs. Admin key is entered locally and held only in page memory. The project is sandbox-only. Do not expose publicly yet.

## Test invoice from another terminal

```cmd
node --env-file=.env -e "fetch('http://localhost:3001/v1/invoices',{method:'POST',headers:{'Content-Type':'application/json','X-API-Key':process.env.GARDAPAY_API_KEY},body:JSON.stringify({reference:'droply-test-001',amount:20000})}).then(r=>r.json()).then(console.log)"
```

Open checkout_url. From admin dashboard simulate payment; checkout polls every 12 seconds. No money is transferred. Reference is idempotent: reuse with same amount returns same invoice; different amount yields 409. Use new reference after expiry.

## API

| Method | Path | Auth |
| --- | --- | --- |
| GET | /health | None |
| POST | /v1/invoices | Merchant API key |
| GET | /v1/invoices/:id | Merchant API key |
| GET | /public/invoices/:id | Opaque invoice link |
| GET | /v1/admin/invoices | Admin API key |
| POST | /v1/admin/invoices/:id/simulate | Admin API key |

Only integer IDR 1000–100000000. Invoice validity 15 minutes. Unique transaction IDs and atomic SQLite writes. Public data excludes merchant reference and transaction ID. Admin shows latest 100 invoices with full database summary. Single merchant API key, not multi-tenant or independent-merchant service. All status is test-only.

## VPS NAT and Cloudflare

Plan: Node.js + SQLite + cloudflared; bind to localhost. No Next.js build or additional DB server required. 512 MB RAM feasibility depends on measured RSS, OS and load. Verify OS, outbound connectivity, disk, RAM, domain and architecture before deploy. Use non-root service and private .env/data directories. Cloudflare named Tunnel should forward the chosen HTTPS hostname to localhost:3001; set PUBLIC_ORIGIN to that origin. Keep entire sandbox behind access controls before internet deployment. Do not share tunnel token. Read https://developers.cloudflare.com/tunnel/ . Use SQLite consistent backup, monitoring, request limits, access controls and restore tests before production. No VPS deployed yet.

## Limitations and next steps

Droply repo is unchanged. Next: sandbox server-to-server adapter in Droply, validate reference, amount, mode and transaction ID with atomic unique constraints. Add admin access control, rate limiting, API key rotation, tenant isolation if needed, reconciliation, backup, cancel/refund and deployment tests. Existing script discussed earlier is not copied, installed or executed; source audit and provider/commercial authorization are not confirmed. No merchant session tokens required in this phase. No real payment mode available. Avoid storing actual customer data. GitHub workflow runs syntax checks and integration tests; check Actions results.


## Phase 3: sandbox webhook outbox

Set GARDAPAY_WEBHOOK_URL=http://127.0.0.1:3000/api/gardapay/webhook and GARDAPAY_WEBHOOK_SECRET to a new 64-character hex key distinct from both API keys. Configure the same secret in Droply and apply migration 0017. Restart both servers. HTTPS is required outside localhost. Destination is fixed by server environment, never supplied by customers. No webhook sends to arbitrary invoice references; only droply-test-UUID.

Paid invoice and outbox event are committed together. Durable events retain the same UUID across retry/restart. Every delivery uses a fresh Unix seconds timestamp and HMAC-SHA256(timestamp + "." + raw JSON) with the hex-decoded shared secret. Receiver must respond 2xx with JSON {"ok":true} after DB commit. Worker checks every 2 seconds, one request at a time, timeout 12 seconds, exponential delay starting 5 seconds capped at 1 hour, max 12 attempts. After exhaustion admin can reset retry. No network calls if webhook configuration is absent; events are still queued. No historical backfill; repeated authorized simulate API call on an already-paid Droply invoice can enqueue its event if missing. Dashboard event log shows latest 100; refresh for delivery state. Do not delete database while pending events exist.

Test new Droply invoice, close customer tab, simulate in GardaPay, refresh dashboard to check delivered, reopen Droply. Test receiver unavailable and restarted, duplicate delivery and affiliate order. npm test includes a local mock receiver test covering signature, retry after restart and one durable event. Only sandbox paid events, no real provider, expiration callbacks or refunds. Single process / single SQLite instance; multi-worker leases, production request limits, long-term retention, monitoring and actual deployment remain future tasks.

## Phase 4: ShopeePay contract lab
See [adapter guide](docs/shopeepay-adapter.md). Run npm run mock:shopeepay alongside GardaPay, set GARDAPAY_SHOPEEPAY_FIXTURE_ORIGIN=http://127.0.0.1:3002, then use the admin Test adapter action. Synthetic fixture only; no real payment or changes to invoice settlement.

## Phase 5: Security hardening
See [security guide](docs/security-hardening.md). Admin now uses a revocable session cookie; use exact PUBLIC_ORIGIN/admin. Merchant API unchanged. Run npm run backup for a verified SQLite snapshot. No real payments or public deployment.

## Phase 6: VPS deployment templates
See [VPS deployment guide](docs/vps-deployment.md). Includes read-only preflight, systemd units and optional backup timer. Start with private SSH forwarding; Cloudflare Access must protect sandbox before public routing. No actual VPS or domain configured.
