# ClearWood Admin — Architecture

Status: **proposal for review** (Phase 2 deliverable). No application code has been written.
Companion documents: [ADMIN_INFORMATION_ARCHITECTURE.md](ADMIN_INFORMATION_ARCHITECTURE.md) ·
[ADMIN_API_COVERAGE.md](ADMIN_API_COVERAGE.md) · [ADMIN_ROLE_PERMISSION_MATRIX.md](ADMIN_ROLE_PERMISSION_MATRIX.md) ·
[ADMIN_WORKFLOWS.md](ADMIN_WORKFLOWS.md) · [ADMIN_COMPONENT_SYSTEM.md](ADMIN_COMPONENT_SYSTEM.md) ·
[ADMIN_STATE_AND_ERROR_MODEL.md](ADMIN_STATE_AND_ERROR_MODEL.md) · [ADMIN_DEPLOYMENT_PLAN.md](ADMIN_DEPLOYMENT_PLAN.md)

---

## 1. Evidence base

Everything below was derived from the repositories on this machine. Nothing was invented; where a
fact could not be established it is marked **UNKNOWN**.

| Source | Location | What was used |
| --- | --- | --- |
| Backend repo | `Desktop/clearwood-backend-repo` @ `2fa6db0` for the analysis (2026-09-25 15:07 IST); **re-synced to `b5861fd`** ("api fix", 2026-09-25 18:12 IST, clean tree) for implementation | routes, controllers, services, middleware, `shared/` schemas/enums/types, seed data, env schema, infra runbook, `docs/PROJECT_CONTEXT.md`, `docs/ROADMAP.md`, `docs/api/*.http`, `docs/openapi-debt.json` |
| Route inventory | analysis: `Desktop/clearwood-audit/tools/route-inventory.ts`; implementation: `scripts/contracts/backend-inventory.cts`, run by `npm run contracts:sync` inside the backend and pinned to `contracts/route-inventory.json` | runtime Express stack + static parse; drift is a build failure (`contracts:check -- --against-backend`) |
| OpenAPI | generated in-process from `buildOpenApiDocument()` | 262 documented operations; 172 routes recorded as debt |
| Role matrix | `backend/prisma/seed/data/roles.ts` resolved with its own resolver | SUPER_ADMIN 86 · ADMIN 79 · CATALOG_MANAGER 36 · ORDER_MANAGER 15 · CONTENT_MANAGER 24 (15 dangerous codes) |
| Legacy admin prototype | `Desktop/New folder (4)/clearwood/frontend/admin` (React 18 + Vite, old monorepo `b917255`) | patterns only (cookie session, CSRF echo, single-flight refresh); 10 prototype screens |
| Planning archive | `Desktop/ClearWood_recovered/*` | programme history (Prompt 15 = "Admin panel UI", never built) |
| Admin workspace | `Desktop/admin_clearwood` | **empty** — greenfield |
| Production API | `https://api.clearwoodfurnitures.shop` | **UNKNOWN**: this workstation's Zscaler proxy answers `403 Internet Security by Zscaler`. The last recorded state (PROJECT_CONTEXT §49) says the VPS API was not running and `.env` still held development values, so production settings must be re-confirmed by the owner |

Mounted surface at `2fa6db0`: **434 routes**, of which **315 are under `/api/v1/admin`** (310 require
an admin session, 4 are public auth endpoints, 1 is optional-auth logout).

At `b5861fd`: **437 routes**, **318 admin** — added `GET /roles/{id}`, `POST /users/{id}/password`,
`GET /enquiries/assignees`; `GET /catalog/categories` is now only the paginated list (the tree is
`/categories/tree`). Still 86 permission codes. Every admin route is classified in
`src/config/api-coverage.ts` and listed in `docs/ADMIN_API_COVERAGE.md`.

## 2. Backend contract the admin must honour

| Concern | Backend behaviour (source) | Admin consequence |
| --- | --- | --- |
| Prefix | everything under `/api/v1` (`app.ts`, `routes/index.ts`) | one base URL constant |
| Envelope | `{success,data,meta}` / `{success:false,error:{code,message,details,traceId}}` (`utils/response.ts`, `errorHandler.ts`) | the API client unwraps once; components never see the envelope |
| Lists | `page`, `limit` (max 100), `sort`, `order`; `meta{page,limit,total,totalPages,hasNext}` (R5) | server-side pagination everywhere |
| Validation | Zod; 422 `VALIDATION_ERROR`; details = `[{location,path,code,message}]` from middleware **or** an object (`{field, issues}`, `{rejected, writable}`, …) from services | two-shape field-error mapper |
| Money | integer paise (D5); rates in basis points | `toPaise`/`toRupees`/`formatINR`/`percentToBp` from `shared/money.ts` at the input edge |
| Time | ISO-8601 UTC strings; MySQL `dateStrings` uninterpreted (§35) | display in `Asia/Kolkata`, send UTC ISO |
| Optimistic locking | `version` on Category, Attribute, AttributeValue, Product, ProductVariant, Collection, PriceAdjustment, Brand, most pricing/CMS rows; 409 `STALE_RESOURCE {yourVersion,currentVersion}` | every versioned PATCH echoes the loaded version; conflict dialog |
| Idempotency | optional `Idempotency-Key` (8–200 chars) on 18 admin mutations; replay header `Idempotent-Replay` | one key per logical attempt, reused on retry |
| Auth | admin realm cookies `cw_adm_at`/`cw_adm_rt` (httpOnly, `Path=/api/v1/admin`), `cw_adm_csrf` (readable, `Path=/`) (`realm.config.ts`, `cookie.service.ts`) | never store tokens; `credentials: 'include'` |
| CSRF | double-submit; mutating cookie-auth request must send `X-CSRF-Token` = cookie; refresh exempt (`csrf.service.ts`) | header added by the client for POST/PUT/PATCH/DELETE |
| CORS | explicit allowlist `CORS_ORIGINS`; unknown `Origin` → 403 `CORS_ORIGIN_NOT_ALLOWED`; exposed headers: `X-Request-Id` only (`app.ts`) | the admin origin must be allowlisted in **both** deployment options (browsers send `Origin` on same-origin POST too) |
| Rate limits | global `/api` limiter `RATE_LIMIT_MAX`/`RATE_LIMIT_WINDOW_MS` (defaults 120 per 60 s, keyed per IP); 10 per 60 s per IP(+identifier) on `admin-login`, `admin-refresh`, `admin-forgot`, `admin-reset`, `media-upload`, `media-replace`, `media-presign`, `catalog-bulk`, `catalog-destructive`, `catalog-import`, `catalog-export`, `inventory-bulk`, `coupon-bulk`, `pincode-import` | request budget is a design constraint (§9); never loop single-item destructive calls; batch uploads |
| Uploads | multer memory storage, field `files`, `MAX_UPLOAD_SIZE_MB` (15) × `MAX_UPLOAD_FILES` (20); 413 `FILE_TOO_LARGE`; type by magic bytes (415); SVG sanitised; renditions generated inline | read limits from `GET /admin/media/config`; XHR for progress |
| Feature flags | `PAYMENT_DRIVER=mock`, `RAZORPAY_ENABLED=false`, `MAIL_DRIVER=log`, `OTP_DRIVER=log`, `SHIPPING_DRIVER=manual`, `SHIPROCKET_ENABLED=false`, `SHIPPING_PROVIDER_VERIFIED=false`, `FEATURE_CUSTOMER_RETURNS=false` (`config/env.ts`, `infra/README.md`) | on-hold surfaces stay hidden (§11) |

## 3. Technology decision

### 3.1 Chosen stack

| Layer | Choice | Why |
| --- | --- | --- |
| Framework | **Next.js (App Router), current stable 16.x, `output: 'export'`** | Preferred direction; App Router file routing, layouts, code-splitting per route. Static export because the admin has no SEO need, the session cookies are httpOnly and path-scoped to `/api/v1/admin` (a Next server could not read them without proxying), and the VPS already runs 4 PM2 workers + MySQL + Redis — a static build adds **no runtime process** and no server attack surface |
| UI runtime | React 19, TypeScript `strict` | |
| Styling | Tailwind CSS v4 with CSS-variable tokens derived from `shared/tailwind-preset.cjs` | one source of brand values; see component doc |
| Primitives | shadcn/ui (Radix) | accessible dialogs, menus, popovers, tabs, comboboxes |
| Server state | TanStack Query v5 | caching, dedupe, invalidation, `placeholderData` for tables |
| Tables | TanStack Table v8 (headless) | column visibility, selection, sorting state; data stays server-paginated |
| Forms | React Hook Form 7 + `@hookform/resolvers` + **Zod 3** | Zod is pinned to v3 because `@clearwood/shared` is built on `zod ^3.23.8`; the admin validates with the **same schemas the API uses** |
| Icons | lucide-react | |
| Charts | Recharts, dynamically imported, only on Search insights and Carts stats | the only real time-series/aggregate data the API returns |
| Drag & drop | dnd-kit | category tree, galleries, menus, blocks, curated orders (all backed by reorder endpoints) |
| Toasts | sonner (shadcn default) | |
| Markdown preview | react-markdown without raw HTML, lazy | help articles (`bodyMarkdown`) |

Deliberately **not** used: Vite and CRA (instruction), a BFF/route handlers/Server Actions (the API
already provides every contract; unsupported in static export anyway), Next middleware/proxy,
`next/image` optimisation (the backend already produces a rendition ladder), Redux/Zustand (session
context + TanStack Query cover the state), axios (a ~200-line `fetch` wrapper plus XHR for upload
progress is enough).

### 3.2 Static-export constraints (verified against nextjs.org static-exports guide, v16.3.6)

Unsupported in `output: 'export'`: dynamic segments without `generateStaticParams`, rewrites,
redirects, headers, proxy/middleware, Server Actions, default image optimisation, cookies API.
Therefore:

- **Entity pages use query parameters**, never `[id]` segments: `/catalog/products/edit?id=…`,
  `/content/pages/edit?id=…`, `/enquiries?id=…`.
- Security headers, SPA fallback and the `/api` reverse proxy live in **nginx**
  ([ADMIN_DEPLOYMENT_PLAN.md](ADMIN_DEPLOYMENT_PLAN.md)).
- Every page is a client component tree under a thin server shell; no data is fetched at build time.

### 3.3 Consuming the backend contracts (`@clearwood/shared`)

The shared package (Zod schemas, enums incl. `PERMISSION_CODES`, DTO types, money utils, CMS
`blockRegistry`) is the contract. The admin lives in a separate folder, and the backend repo must
not be modified, so:

- **Recommended now — pinned vendored snapshot.** `scripts/sync-contracts` copies
  `clearwood-backend-repo/shared/src` at a named commit into `src/contracts/shared/`, writing a
  manifest (commit SHA + per-file SHA-256). CI fails if the files differ from the manifest; syncing
  is a reviewed PR. Internal imports in `shared/src` are relative, so the copy compiles unchanged.
- **Later — published package.** The backend CI publishes `@clearwood/shared` to a private
  registry; the admin depends on a semver. Requires a backend repo change, so it is proposed, not
  assumed.

The same sync step regenerates the route inventory and fails when a mounted admin route is neither
mapped in the endpoint registry nor listed as on-hold/internal (see §11 and the coverage document).

## 4. System context

```mermaid
flowchart LR
  subgraph Browser
    SPA["Admin SPA (static Next export)"]
  end
  subgraph VPS["VPS (nginx + PM2)"]
    NG["nginx admin.clearwoodfurnitures.shop\nstatic files + /api proxy"]
    NGA["nginx api.clearwoodfurnitures.shop"]
    API["Express API x4 workers\n127.0.0.1:7180"]
    DB[(MySQL 8)]
    RD[(Redis 7)]
  end
  S3[(Object storage / CDN\nmedia renditions)]
  SPA -- "same-origin /api/v1/admin/* (cookies, X-CSRF-Token)" --> NG
  NG -- proxy --> API
  NGA -- proxy --> API
  API --> DB
  API --> RD
  API --> S3
  SPA -- "img src (renditions)" --> S3
```

Recommended topology is **same-origin** (the admin host proxies `/api/` to the same upstream);
the cross-origin alternative and the exact backend env each one needs are in the deployment plan.

## 5. Source layout

```
src/
  app/                      routes only (thin): (auth)/login, (auth)/change-password, (app)/**
  features/<module>/        api.ts (query/mutation hooks + keys), components/, forms/, copy.ts
  components/ui/            shadcn primitives (generated, owned)
  components/patterns/      AppShell, DataTable, FilterBar, ConfirmDialog, MediaPicker, …
  contracts/shared/         vendored @clearwood/shared snapshot + manifest (read-only)
  lib/api/                  client, errors, csrf, refresh, upload (XHR), download (blob), endpoints registry
  lib/auth/                 SessionProvider, usePermission, RequirePermission, nav guards
  lib/format/               money (paise), dates (IST), numbers, enum labels
  lib/query/                QueryClient, key factories, invalidation helpers
  config/                   navigation (with required permissions), env (NEXT_PUBLIC_*)
tests/                      unit, component (MSW), e2e (Playwright)
scripts/                    sync-contracts, check-coverage, csp-hashes
```

## 6. API client

One module, `lib/api/client.ts`, is the only code that talks to the network.

1. `fetch(base + path, { credentials: 'include', headers })` with `Accept: application/json`,
   `X-Request-Id` (UUID, matches `^[A-Za-z0-9_-]{8,64}$` so the backend echoes it), and for
   POST/PUT/PATCH/DELETE `X-CSRF-Token` read from `document.cookie` (`cw_adm_csrf`).
2. Timeouts via `AbortController` (15 s default; 170 s for import/commit/upload/export, just under
   the 180 s proxy read timeout in the deployment plan).
3. Envelope unwrap → `{ data, meta }`; failure → typed `ApiError { status, code, message, details, traceId, requestId }`.
   Non-JSON failures (nginx 413/502/504 HTML) become synthetic codes (`PAYLOAD_TOO_LARGE_PROXY`,
   `UPSTREAM_UNAVAILABLE`, `GATEWAY_TIMEOUT`).
4. **Session renewal** (fixes a defect in the legacy prototype, which only refreshed on
   `TOKEN_EXPIRED`): when the access cookie expires the browser stops sending it and the API answers
   `401 NOT_AUTHENTICATED`, so both `TOKEN_EXPIRED` and `NOT_AUTHENTICATED` on a non-auth route
   trigger **one** refresh:
   - single-flight inside the tab, and a **cross-tab Web Lock** (`navigator.locks.request('cw-adm-refresh')`),
     because two tabs presenting the same rotated refresh cookie are treated as token reuse and the
     backend revokes the whole family (`TOKEN_REUSE`);
   - after acquiring the lock, first replay the original request (another tab may have refreshed);
     only if it still fails is `POST /admin/auth/refresh` called with an empty body;
   - the refresh response carries `AdminMe` → the session context is updated (permissions may have
     changed; that is exactly what `TOKEN_EXPIRED "Your permissions changed"` means);
   - refresh failure (`401 TOKEN_*`, `ACCOUNT_DISABLED`) → clear the query cache, broadcast
     `session-ended` on a `BroadcastChannel`, route to `/login?reason=…&next=<relative path>`.
5. `403 PASSWORD_CHANGE_REQUIRED` → route to `/change-password` (never retried).
6. `403 CSRF_TOKEN_INVALID` → re-read the cookie once and retry once; if the cookie is absent the
   session is treated as lost (the cookie is re-issued on login/refresh).
7. Uploads use `XMLHttpRequest` (upload progress events; `fetch` has none). Downloads use `fetch` →
   `Blob` → object URL; the file name is built client-side because `Content-Disposition` is not
   readable cross-origin.
8. The endpoint registry (`lib/api/endpoints.ts`) declares each call as `{ method, path, permission, csrf, idempotent }`;
   the coverage gate compares it with the route inventory.

## 7. Session and authorisation model (client side)

- Bootstrap: `GET /admin/auth/me` (allowed while a password change is pending). 401 → one refresh
  attempt → otherwise anonymous.
- Session context holds `user`, `roles`, `permissions: Set<string>`, `mustChangePassword`. For
  SUPER_ADMIN the backend already returns every code, so the client check is a set lookup; the
  client never inspects role names for access decisions.
- `can(p)`, `canAll(ps)`, `canAny(ps)`; navigation entries and route guards declare their required
  permissions; actions render hidden (no access to the area), disabled with a reason (area visible,
  action not permitted), or read-only (forms). **The client is never the security boundary**; every
  403 from the API is rendered as a permission state and the UI does not retry it.
- Tokens: `tokens.accessToken` in login/refresh bodies is ignored and never stored. Nothing auth
  related goes to `localStorage`/`sessionStorage`.
- Cross-tab: `BroadcastChannel('cw-admin')` events `signed-in`, `signed-out`, `session-updated`.

## 8. Data layer

- Query keys: `[module, entity, scope, params]`, e.g. `['catalog','products','list',{page,q,…}]`,
  `['catalog','products','detail',id]`.
- Policies: reference data (category tree, attributes, brands, tax classes, media config, permission
  registry, block types) `staleTime 5 min`; lists `30 s` with `placeholderData: keepPrevious`;
  details `60 s`; `refetchOnWindowFocus: false`; `retry` once for GET on network/5xx only; never
  retry 4xx; mutations never auto-retry (idempotent-key mutations may be retried by the user with
  the same key).
- Invalidation is explicit per mutation (table in [ADMIN_STATE_AND_ERROR_MODEL.md](ADMIN_STATE_AND_ERROR_MODEL.md));
  versioned updates write the server response into the detail cache instead of refetching.
- Forms: RHF + the shared Zod schema; PATCH sends **only dirty fields + `version`** (avoids
  re-sending seeded values the current schema rejects, e.g. navigation `menuColumn` 11–13).

## 9. Performance strategy

- Static assets, per-route chunks; heavy editors (page builder, rule builders, charts, markdown,
  dnd) via `next/dynamic`.
- Server-side pagination/filter/sort everywhere; default `limit=25` (backend `ADMIN_LIST_DEFAULT_LIMIT`),
  max 100; debounced search (350 ms); URL-synchronised filters (shareable, no duplicate fetch).
- **Request budget**: the global limiter (default 120/min per IP, shared by every admin behind one
  office NAT) is treated as a hard budget: no polling except a background job's progress (every
  2 s while it is queued or running, never in a hidden tab, stopping when it ends; pass 6 L3);
  dashboard widgets load lazily when scrolled into
  view with `staleTime 5 min`; no hover prefetch; a dev-only request counter warns above 30 calls/min.
- Images: rendition URLs (THUMB/SMALL in tables and grids) with `srcset`, `loading="lazy"`, fixed
  dimensions; ORIGINAL only in the asset drawer.
- Budgets (CI): initial JS per route ≤ 200 KB gzip; dashboard first view ≤ 12 API requests for a
  SUPER_ADMIN.

## 10. Security model

| Area | Decision |
| --- | --- |
| Tokens | cookie-only; the admin never reads or stores access/refresh tokens |
| CSRF | header echo on every mutation; refresh exempt by backend design |
| Authorisation | backend authoritative; client gating is UX only |
| XSS | React escaping; no `dangerouslySetInnerHTML` except sanitised CMS HTML rendered inside a **sandboxed iframe without `allow-scripts`**; `rawConfig` of `CUSTOM_HTML` blocks is shown only as text in a code field |
| Markdown | rendered without raw HTML |
| Redirects | `next` parameter accepted only as a same-origin relative path |
| Headers (nginx) | CSP (`default-src 'self'`, `connect-src 'self'` [+ API origin in cross-origin mode], `img-src` self + media CDN, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`); HSTS; `Referrer-Policy: same-origin`; `X-Content-Type-Options: nosniff`; `Permissions-Policy` minimal. Next's inline bootstrap scripts need `script-src 'self' 'unsafe-inline'` initially; a post-build hash step replaces `unsafe-inline` in the hardening phase |
| Uploads | client pre-checks from `/media/config` for UX only; magic-byte validation, SVG sanitising and size limits stay server-side |
| Errors | show backend `message` (human-written) + `traceId`; never render `details.hint` (development only) or stack traces |
| Destructive actions | confirm dialogs; typed confirmation for irreversible ones (see component doc) |
| Secrets | none in the admin; `NEXT_PUBLIC_*` values are public by definition (API base, environment label) |
| Dependencies | lockfile, `npm audit` in CI, pinned majors |

## 11. On-hold scope (must stay inactive)

Hidden entirely, with a read-only "Integrations on hold" panel on **System status** that is driven by
`GET /api/v1/version` drivers (`payment: mock`, `mail: log`, `shipping: manual`, `otp: log`):

- Razorpay / payment provider: `/admin/payments/*`, `/admin/webhooks*`, `/orders/{id}/split-preview`,
  `/orders/{id}/retry-transfers`, `/orders/reconcile` (15 routes).
- Refunds: `/orders/{n}/refunds*`, `/refunds/{id}/*` (5). The needs-attention queue
  (`/payments/attention`) left this list in the interim pass (§23, ADM-10): it is shown read-only.
- Customer returns: `/returns*` (7).
- Courier provider: `/orders/{n}/serviceability`, `/shipments/{n}/pickup`, `/shipments/{n}/sync`,
  and the `courierId` path of `/shipments/{n}/awb` (3 routes + 1 path).
- SMTP: `/auth/forgot-password`, `/auth/reset-password`, notification templates, and the
  invite-by-email path of `POST /users` (4 routes + 1 path).
- OTP: customer realm only; nothing in the admin.

## 12. Findings in the backend (documented, not changed by the admin)

Status re-checked against backend `b5861fd` ("api fix", 25 Sep 2026), which addressed most of them.
The admin follows the current behaviour; nothing is worked around on the client any more (F9, the
last one, was closed by AG-1 at backend `fc5f5e2`).

| # | Finding (analysis at `2fa6db0`) | Status at `b5861fd` | Admin handling now |
| --- | --- | --- | --- |
| F1 | `GET /admin/catalog/categories` registered twice; the tree shadowed the paginated list | **Fixed**: duplicate removed; the list (`includeDeleted`) is reachable, the tree is `/categories/tree`; the backend test suite fails on any duplicate | "Recently deleted" uses the list (P3) |
| F2 | 27 OpenAPI responses disagreed with CMS controllers | **Fixed in OpenAPI**: 201 creates, 200 `data:null` deletes/reorders | client types follow the controllers (unchanged) |
| F3 | Custom roles could not be assigned | **Fixed**: `roleCodeSchema` accepts custom codes; unknown or inactive roles are refused (422) | role create/edit/delete moved from GAP to P1 |
| F4 | No endpoint returned a role's permissions | **Fixed**: `GET /admin/roles/{id}` returns `permissions` | role editor loads grants first (P1) |
| F5 | Admin-set passwords were not temporary | **Fixed**: every admin-created password sets `mustChangePassword=true` | forced change screen built in P0 |
| F6 | No admin-to-admin password reset | **Fixed**: `POST /admin/users/{id}/password` (needs `system.user.update` and holding everything the target holds; ends their sessions; audited CRITICAL) | "Reset password" on Admin users (P1) |
| F7 | Import commit did not verify the file | **Fixed**: sha256 stored at validation; commit answers `409 IMPORT_FILE_MISMATCH` | no client-side hashing needed; the error is explained (P6) |
| F8 | Banner `isActive=false` read as true | **Fixed**: `booleanQuerySchema` | the filter is sent as-is (P7) |
| F9 | No admin customer directory/search API | **Fixed** at `fc5f5e2` (AG-1): `GET /admin/customers`, `GET /admin/customers/{id}`, `POST /admin/customers/{id}/status` | the Customers screen (ADM-38, §23 Pass 2); addresses, groups, wishlist and status history per customer are still asks |
| F10 | Enquiry assignee picker needed `system.user.read` | **Fixed**: `GET /admin/enquiries/assignees` (needs `lead.enquiry.assign`, eligible admins only) | picker uses it (P8) |
| F11 | Reports gated by `payment.settings.read` | **Fixed**: per-kind permissions (`order.order.export` for sales/GST/top products, `catalog.inventory.read` for inventory movement) | refund and split-payout kinds stay hidden (on hold) (P9) |
| F12 | Seeded menu columns 11–13 above the 0–10 schema | **Fixed for new seeds** (`NAVIGATION_MENU_COLUMN_MAX`); rows already in production keep 11–13 | the editor flags them for correction; PATCH sends changed fields only (P7) |
| F13 | (Phase 2, at `3a81325`) `GET /catalog/inventory/low-stock` excluded deleted variants but not the variants of a product in the trash, so trashed products filled the low-stock queue and the dashboard | **Fixed and committed** (backend `a03a1b4`, local commit, not pushed): `product: { isMadeToOrder: false, deletedAt: null }` in `inventory.service.ts`, regression test in `tests/low-stock.test.ts` | nothing on the client; the queue shows what the API returns |
| F14 | (Phase 2) 66 of the 71 seeded live products fail today's publish gate with `INVALID_CATEGORY_ATTRIBUTES` (specifications of attributes not linked to the primary category) | **Fixed in the seed** (backend `127dd5d`): the gate is right and stays as it is; the seeded category tree now links the attributes seeded products use (inherited from top-level categories). Create-only is kept, so databases seeded earlier keep their links and are fixed from the admin (link the attribute on the category). Regression: `tests/seed-publish-gate.test.ts` (every seeded demo product passes the live gate; a foreign attribute is named; an ancestor link satisfies it) | the Specifications tab reads the live blockers and marks each specification the primary category does not use (§21). Unpublishing such a product still cannot be undone until it is fixed |

New routes at `b5861fd`: `GET /roles/{id}`, `POST /users/{id}/password`, `GET /enquiries/assignees`
(318 admin routes; 437 in total).

## 13. Testing strategy

| Level | Tooling | Scope |
| --- | --- | --- |
| Unit | Vitest 5 (jsdom) | API client (envelope, error mapping, renewal single-flight + Web Lock, CSRF retry, timeouts, proxy errors), error copy, 422 mapping, safe redirects, permissions vs seeded roles, formatting |
| Component | Vitest + Testing Library + MSW + axe-core | screens and patterns against an in-memory fake of the auth contract (`src/tests/msw/backend.ts`: httpOnly cookies modelled server-side, readable CSRF cookie, rotating refresh with reuse detection) |
| Contract | `coverage:check`, `contracts:check`, `coverage:doc --check` | registry ↔ pinned inventory (method, path, guard, CSRF, idempotency), classification bijection, no on-hold calls, pinned files untouched, generated doc current; the validator itself is unit-tested for every failure mode |
| E2E | Playwright with the installed Edge, against the production static export served like nginx | sign-in and return to the requested page, forced password change, silent renewal, dead session, sign-out, cross-tab sign-out, no tokens in storage, 404, query parameters, mobile drawer; the API is a contract-faithful fake installed for every test, so no request can reach a real backend |
| Accessibility | axe-core in component tests; @axe-core/playwright with colour contrast in the browser | WCAG 2.2 AA tags; keyboard skip link |
| Performance | `bundle:report` budgets on the export | §16 |

Against a real local backend (seeded MySQL + Redis) the same Playwright suite can run through
`npm run preview` with `CLEARWOOD_API_ORIGIN`; that environment is not set up on this workstation yet
(no Redis, and the local MySQL holds other databases), so it is proposed for Phase 1 with a
dedicated database. Never pointed at production.

## 14. Implementation plan (after review, module by module)

Route counts refer to [ADMIN_API_COVERAGE.md](ADMIN_API_COVERAGE.md). Every phase ends with: its
routes registered in the endpoint registry, the coverage gate green, unit/component/E2E tests for
its workflows, axe clean, and a review stop.

| Phase | Scope | Routes | Exit criteria (beyond the common ones) |
| --- | --- | --- | --- |
| P0 Foundation — **done** | Next.js static export, tokens, primitives, contracts sync + manifest, API client, session (sign-in, forced password change, renewal, cross-tab), permissions, app shell + navigation, DataTable/Form/Confirm/Conflict/State patterns, System status, coverage gate + generated coverage doc, Vitest + MSW + Playwright | 5 | met: see §16 |
| P1 Access & administration | My account (sessions, voluntary password change, sign out everywhere), admin users (create with temporary password, edit, status, roles, **reset password**, delete), roles & permissions (**create/edit/delete custom roles** with grants from `GET /roles/{id}`), audit log, dashboard widgets | 16 | against a local backend: sign-in → change password → dashboard; RBAC E2E for SA/AD/CM |
| P2 Media | library, folders, batched upload, asset drawer, replace/reprocess, trash/restore/permanent delete, storage check, MediaPicker | 16 | 413/415/422/429 paths demonstrated |
| P3 Catalog structure | category tree + paginated list with recently deleted, attributes/groups/values, brands, catalog settings, tax classes (read) | 37 | tree drag with keyboard alternative; version conflict demo |
| P4 Products & merchandising | product list/filters/bulk, editor tabs, variants + matrix, gallery, inventory, collections (manual + rules), merchandising | 43 | create → publish with blockers → live, end to end |
| P5 Pricing & promotions | price rules + conflicts, tiers, price lists, discount rules, coupons (+ bulk, redemptions), customer groups, simulator/explain, tax & GST, delivery charges | 54 | simulator totals equal the server breakdown (no client arithmetic) |
| P6 Import/export & search | guided import (validate → preview → commit, `IMPORT_FILE_MISMATCH` explained), export, history; search insights, synonyms, reindex with progress, popularity; collection maintenance | 17 | dry run → commit end to end |
| P7 Content | pages + block builder + revisions + scheduling, banners, announcements, navigation, FAQs, help centre, testimonials, stores, site & SEO settings, sitemap | 65 | publish gate blockers rendered; sandboxed HTML preview |
| P8 Enquiries & customers | enquiries queue with assignees, contract work view, carts & wishlists, dashboard widgets completed | 10 | dashboard ≤ 12 requests for SA |
| P9 Orders (limited) — **needs sign-off** | orders, manual shipments, NDR, documents, notification log, reports (active kinds only); on-hold banner | 19 | no on-hold route reachable (enforced by the gate) |
| P10 Hardening | CSP hashes, full accessibility audit, performance review, security review, operator guide; deployment only when authorised | — | go-live checklist in the deployment plan |

## 15. Unknowns requiring confirmation

1. Production env values: `CORS_ORIGINS`, `ADMIN_ORIGIN`, `ADMIN_COOKIE_DOMAIN`, `AUTH_COOKIE_SAMESITE`,
   `RATE_LIMIT_MAX`, token TTLs, `STORAGE_DRIVER`/CDN host (for CSP `img-src`), `TRUST_PROXY`.
2. Whether the admin host is served by the same VPS/nginx as the API (decides same-origin proxy).
3. Storefront public URL (for "View on storefront" links and SEO previews).
4. Whether the limited Orders console (P9) should ship at all while order verification is limited.
5. Whether a staging API exists.
6. Who holds SUPER_ADMIN in production (the bootstrap account was created as SUPER_ADMIN by an early seed; fresh installs create ADMIN).

## 16. Phase 0 implementation record (deviations and decisions)

Built against backend `b5861fd`. Where the implementation differs from the sections above, this
section wins.

**Stack as installed** (all pinned exactly in `package.json`): Next.js 16.3.6 (Turbopack, `output:
'export'` for builds, a same-origin `/api` rewrite for `next dev` only), React 19.3, TypeScript 5.9.3,
Tailwind 4.3, radix-ui 1.6 primitives in shadcn style, TanStack Query 5.103, **TanStack Table 9.2**,
React Hook Form 7.88 + resolvers 5.9, **Zod 3.25.76** (the backend's exact version), lucide-react 1.48,
sonner 2, Inter via `@fontsource-variable/inter` (self-hosted, no build-time network).

| Deviation | Why |
| --- | --- |
| TanStack Table **v9** instead of v8 | v9 is the current stable major; only the headless column/selection/visibility features are used, so the migration risk is contained in one component (`data-table.tsx`) |
| TypeScript 5.9.3, `noUncheckedIndexedAccess` off | the vendored shared contracts must compile unchanged with the backend's compiler settings; that flag breaks `money.ts` |
| ESLint 9 (not 10) | `eslint-config-next` 16.3 depends on `eslint-plugin-jsx-a11y`, which only supports ESLint ≤ 9 |
| `vite` is a dev dependency | Vitest 5 declares it as a required peer; it is the test transformer only and never builds the app |
| Sign-in and the forced password change moved from P1 to P0 | the session architecture cannot be exercised without them; P1 keeps My account, admin users, roles, audit and dashboard widgets |
| Settings routes renamed to `/system/*` | the approved navigation groups administration under "System" |
| `refetchOnWindowFocus` on by default (was off) | it only refetches data that is already stale, so lists stay current when an operator returns; config, probes and diagnostics opt out (`src/lib/query/policies.ts`) |
| Toaster and sonner load after hydration | they are only needed after an action; keeps 8–10 KB off every page's critical path |
| Tooltips carry their own provider | pages without tooltips (sign-in, 404) no longer ship the positioning code |
| No start-up request without a session hint | the readable `cw_adm_csrf` cookie exists only while a session exists, so a signed-out visitor costs the API zero requests (no `/auth/me`, no refresh) |
| Technical error details only for unexpected failures | wrong password, validation or permission answers need no diagnostics; network/5xx/unexpected answers keep code, status and reference |
| Coverage document is generated | `npm run coverage:doc` builds `ADMIN_API_COVERAGE.md` from the gate's sources; the response-shape column of the analysis version was dropped (see the backend OpenAPI) |

**Contracts pipeline**: `contracts:sync` copies backend `shared/src` into `src/contracts/shared`,
generates `contracts/route-inventory.json` from the mounted Express app (run inside the backend
checkout with its own tsx; read-only) and writes `contracts/manifest.json` (commit, dirty flag, per-file
sha256). `contracts:check` fails on hand edits; with `--against-backend` it also fails on drift.

**Measured** (static export, gzip): every page shares 198 KB of JS (React 19 + Next.js runtime +
TanStack Query + the session layer); sign-in adds 43 KB (form + Zod), app pages add 61–66 KB (shell,
Radix overlays, icons). Budget in `scripts/bundle-report.mjs`: 280 KB JS and 40 KB CSS per page,
and every page at least 20 KB under the JS budget, so at most 260 KB (L11, pass 6).
CSS is 9 KB. Hashed chunks are cached as immutable, so returning visits download no JS.

**Load on the VPS and database from the admin**: static files only (no Node process); zero requests
for signed-out visitors; one `/auth/me` per page load; one shared refresh per expiry across all tabs;
server-side pagination only; debounced search; no polling (System status probes run when the page
opens and on request; since pass 6 a background job's progress is the one exception, L3); on-hold
routes can never be called (build gate).

## 17. Phase 1 implementation record

Tested against the real backend `b5861fd` running locally (`local-stack/`, see README), not only the
fake API. Backend source unchanged.

| Decision | Why |
| --- | --- |
| Admin users, roles, audit log, My account are full screens; catalog, content and enquiry lists are **read-only previews** (`preview: 1` in `navigation.ts`) | the dashboard work queues and the command palette need somewhere real to land; editing arrives in later phases |
| Dialogs, sheets, role editor, password card, confirm dialogs, the mobile drawer, the session-expiry notice, the permission notice and the requirement text are loaded on demand (`next/dynamic`) | keeps every page under the 280 KB JS budget (was 345 KB on admin users) |
| Filters, page size and row selection use native `<select>`/checkbox | Radix Select/Checkbox cost ~10 KB per list page for no accessibility gain |
| Command palette (Ctrl/Cmd+K) lists only pages, actions and search sources the admin may use; remote search is debounced (250 ms, min. 2 chars) and cancelled on each keystroke | "never expose unauthorised actions"; no request storms |
| Recently viewed and saved filters live in `localStorage` per admin id, capped (12 / 10), relative URLs only; labels never contain customer names or emails | device-local convenience without keeping personal data in the browser |
| Session-expiry warning reads `/auth/sessions` once, 20 s after load (then every 30 min) | the refresh-token lifetime is not in `/auth/me`; no polling of anything else |
| "Your access changed" toast when a renewal returns different permissions | role changes take effect without a reload and are explained |
| Admin-user details come from the list response | the backend has no `GET /users/{id}`; a `?id=` link works for users on the loaded page, recently viewed links add `q=<name>` so the search brings the admin onto the first page, and a link to an admin who is not listed says so |
| "View on storefront" not shown | `NEXT_PUBLIC_STOREFRONT_URL` is not configured |
| No bulk actions | no bulk endpoints are used in this phase |

Measured: largest page `/products` 279.8 KB, `/system/users` 279.1 KB, sign-in 245 KB (shared 198 KB).

## 18. Hardening pass (local stack)

Backend changes (uncommitted, in `clearwood-backend-repo`, each with a regression test):

| Change | Why |
| --- | --- |
| `prisma/seed.ts` closes the drivers (`closeDrivers()`) before disconnecting Prisma | the container opens the shared Redis client at import; its socket or reconnect timer kept `prisma db seed` alive forever with `CACHE_DRIVER=redis` (`tests/seed-exit.test.ts`) |
| Low stock filters and pages in SQL, skips made-to-order products, returns `productId`, `productName`, `variantName` (`LowStockItemDto`, additive) | it loaded every active variant into memory; made-to-order products are `MADE_TO_ORDER` by `stockStatusFor` and always available, so their count is no stock risk (`tests/low-stock.test.ts`) |
| No code change for ADMIN; `tests/admin-role-workflow.test.ts` pins the rule | ADMIN may add admins by role code (grant check), may not read roles or change an existing admin's roles |

Admin decisions:

| Decision | Why |
| --- | --- |
| "Add admin" needs only `system.user.create`; without `system.role.read` the picker offers the standard roles | matches the API and the documented matrix (§5 of the permission matrix); the API refuses ungrantable roles |
| No "unassigned enquiries" queue | `GET /enquiries` filters by `assignedToId` but has no "unassigned" value |
| Pages list left as is | blocks are 77% of the response (20.9 KB → 4.8 KB raw, 6.5 → 1.0 KB gzip for 9 pages); too small to justify changing the list contract now |
| Nav icons only for built areas (the chosen icon of unbuilt areas is a comment) | 23 unused icons shipped on every app page; a test requires an icon once an area is built |
| `use-list-params` no longer imports `@shared/constants` | one number pulled every shared constant (Indian states…) into each list page; a test holds the copy equal |

Measured after: `/catalog/products` 276.2 KB, `/system/users` 275.8 KB, other app pages 265.6–275.2 KB.

## 19. Phase 2 implementation record (catalogue management)

Built and tested against backend `3a81325` running locally (`local-stack/`), plus one backend fix
(F13, uncommitted). The read-only catalogue previews are replaced by full screens: products (list,
create, editor with ten sections), variants and the variant matrix, categories (tree, list, trash,
editor sheet), attributes and values, brands, tax classes, price rules, inventory, collections
(manual and rule-based), media library and picker, import & export. Everything is gated by
`endpoints.ts` (134 catalogue endpoints) and `canCall`; `coverage:check` holds the registry equal to
the pinned route inventory.

| Decision | Why |
| --- | --- |
| **Contextual workbench** (`components/patterns/workbench.tsx`) beside the product, category and collection editors: status, completeness factors with links to the tab that fixes each, blockers/warnings, next actions, related counts, facts, recent activity | one place that says what is wrong and where to fix it; only the API decides what is wrong |
| Product blockers come from `GET /products/{id}/publish-blockers` (`use-publish-blockers.ts`, re-read on every version), shared by the workbench, the Publishing tab and the tab badge | the detail's `publishBlockers` is the snapshot of the last publish attempt, so a draft could read "Ready" while the live gate refused it |
| Actions are rendered only when `canCall` allows them (Publish, Unpublish, Duplicate, Trash, price-rule links, activity panel); a read-only role sees facts, no buttons | "never show an action the admin cannot perform"; verified as Catalog Manager and Content Manager against the real API |
| Forms: one `EditorForm` (Zod from shared helpers, 422 mapping, sticky save bar with Discard, unsaved-changes guard, version-conflict dialog) | every section saves independently with its own `version`; a stale save never overwrites |
| The conflict dialog compares the **parsed** values that were sent (paise, `null` for empty) with the latest record, treats empty text and `null` as equal, and compares every submitted field (labelled or not) | it compared raw form strings with record values and listed only some fields, so it showed false differences and could say "the fields you changed were not touched" (found by the real-backend conflict test) |
| `SelectField` is controlled (`useController`) | an uncontrolled `<select>` whose options load late showed the placeholder and would have saved `null` (e.g. cleared the brand) |
| Mutations that can repeat (create, stock adjust, bulk, matrix generate, import commit) send one `Idempotency-Key` per payload (`useIdempotencyKey`); stock adjustments send `expectedBalance` | a double click or retry is applied once; a concurrent stock change is refused (`INVENTORY_CONFLICT`) and the balance reloads |
| Bulk product actions call `POST /catalog/bulk` and show per-product results; the list refreshes only when the summary is closed | refreshing first removed the changed rows, emptied the selection and unmounted the summary, hiding failures |
| Import is check → review → apply of the same bytes; no polling (a job seen mid-run offers **Refresh**) | the API answers upload and commit when they finish; `IMPORT_FILE_MISMATCH` is explained. Superseded in pass 6 (L3): the apply is a job and the server keeps the checked file |
| Custom tooltip (`ui/overlay.tsx`, floating-ui) replaces Radix Tooltip/Popover; the bubble is `aria-hidden`, Escape closes it, the pointer can rest on it | 7 KB less on every list page; every caller exposes the same text to assistive technology |
| Dialogs, editors, create forms, tabs and the products API in row actions are loaded on demand; every page has the Suspense + `SectionLoader` wrapper | Turbopack duplicated shell modules on pages without it (~7 KB) and does not tree-shake unused methods of an imported API object |
| Ctrl/Cmd+K is ignored while another dialog is open (retried once when that dialog is just closing) | the palette opened underneath a modal and could not be used |
| Text-only scroll boxes (import errors, bulk lists, matrix preview, category checklist) are focusable | keyboard users could not scroll them (axe `scrollable-region-focusable`, read-only role) |
| The section tab strips are `relative` | their visually hidden text escaped the horizontal scroller and widened the page to 786 px on a phone |
| The shared search box follows the URL when it changes elsewhere | "Clear filters" and saved filters were undone by the stale text being debounced back into the URL |
| Counts use `formatCount` ("1 row", "2 variants") | singular forms were wrong across the catalogue screens |
| No hard-coded taxonomy, GST, pricing or stock rules: option lists, rates, blockers, completeness and price effects come from the API; the price-rule summary only restates the stored fields | backend is the source of truth |

Tests: 245 unit/component tests (41 files; catalogue models, form kit, workbench, variant dialog,
stock dialog, import flow, bulk actions, tooltip, conflict dialog, palette shortcut, search box);
fake-API Playwright 14; real-backend Playwright 42 (desktop: product list/search/filter, create,
validation, save, conflict across two tabs, publish gate fixed step by step then publish and
unpublish, variants matrix/duplicate refusal/price/stock, categories create/edit/tree/move/delete,
collections create/add/order/delete, media upload/attach/reorder/primary/remove, inventory ledger,
price rules, import errors/mismatch/apply, palette shortcuts, bulk trash, Catalog Manager and Content
Manager permission checks; mobile: product cards and editor, draft create, discard and save, media
picker, category sheet, stock dialog, palette). Records they create carry the run label and are
removed by `afterAll` sweeps even when a test fails.

Measured: largest page `/catalog/products` 279.4 KB, `/catalog/categories` 279.0 KB, editors
264.6 KB, create forms 252.9 KB, shared 200.1 KB (JS gzip; the report still counts the 38.6 KB
`noModule` polyfill chunk that modern browsers skip).

## 20. Media & Gallery record (product media, multi-image upload)

Extends the Phase 2 media system against the same backend (`3a81325`, no backend change); only
existing endpoints are used, plus the public `GET /catalog/products/{slug}/gallery` (registered in
`endpoints.ts` and `EXTERNAL_ROUTES_USED`).

| Decision | Why |
| --- | --- |
| `apiRequest(..., { form, onUploadProgress })` sends through XMLHttpRequest and resolves a standard `Response`, so headers, CSRF, request id, envelope, renewal and CSRF retry are the same code path as `fetch` | `fetch` cannot report upload progress; a second client would drift. A caller's abort rejects at once (`AbortError`) |
| One file per `POST /media/upload` | the controller validates a multipart batch as a whole: one bad file failed its neighbours |
| `upload-queue.ts`: a framework-free store (two at a time, chosen order, cancel while queued/sending, retry for network/5xx only, remove finished rows, in-list duplicate skip, client pre-check from `/media/config`); `429` re-queues the file and pauses for `Retry-After` | renditions are made inside the upload request and production allows 10 uploads/min per network, so more parallelism does not finish sooner; progress and states come from the request only (`processing` = every byte sent, API still working) |
| Attach one image per request, in the chosen order, serialised; the first becomes Primary when the product has none; de-duplicated files wait for **Use existing image** | the attach service commits item by item (not one transaction), so a batch refusal would leave earlier items attached while the client saw an error |
| Gallery edits (order, primary, role, alt, device, scope, file title/focal point) are a local draft (`gallery-model.ts`) reconciled with the API rows; **Save gallery** sends only changes (file PATCH, item PATCHes with the Primary promotion last, one reorder) and waits for the refetch | "never silently discard": Discard and the unsaved-changes guard cover it; uploads, attach and detach stay immediate because they are the API's own events |
| "Shown for" offers only this product's variants and the option values its variants use; the API still refuses a foreign variant (`422`) | no cross-product association from the UI; the backend stays the guard |
| **What customers see** reads the storefront resolver for live products only | ordering rules (variant > option value > generic, then role, then position) stay in the API; drafts are not public (404) |
| Remove from product vs Delete media file: the latter loads usage (`GET /media/{id}`) first, offers trash (reversible) or permanent delete (typed DELETE); `409 MEDIA_IN_USE` is shown in the dialog; `force=true` is never sent | distinct, explained consequences |
| All consistency through invalidation: gallery changes invalidate `['media']` (library, asset, gallery, public gallery), the product detail (blockers, completeness, workbench) and `['catalog']` | no hand-written multi-cache updates |
| Media tab, picker, preview, details sheet and delete dialog are separate lazy chunks; thumbnails use the smallest WebP rendition ≥ 480 px, the preview ≥ 1600 px; library data loads only when the picker opens | the editor page grew by 0.9 KB (the workbench Media block) |
| Per-item button names use `aria-label` that starts with the visible text | a visually hidden suffix starting with a space loses the space in some accessibility name computations ("Retrybad.png") |

Tests: 278 unit/component tests (44 files; new: upload queue 13 incl. 3/4/10/20 files, progress,
isolation, cancel, retry, 429 pause, dedup, dispose; gallery draft 8; XHR transport 4; Media &
Gallery component 6; workbench Media block 2). Real-backend Playwright 55 (was 42): `media.spec.ts`
12 mandatory tests + a security test (CSRF 403, foreign variant 422, 16 MB upload 413 from the API
and refused before sending by the admin), plus a Content Manager read-only gallery with `403` on
attach (`catalog-roles.spec.ts`). Fake-API Playwright 14.

Measured: `/media` 263.0 → 266.3 KB, `/catalog/products/edit` 264.6 → 265.5 KB (JS gzip, budget
280 KB); on-demand chunks: Media & Gallery 15.6 KB, picker 4.4 KB, details sheet 4.6 KB, preview
4.0 KB, delete dialog 4.2 KB.

Known limits (backend, not changed): `MAX_IMAGE_DIMENSION` downscales oversized images rather than
refusing them and there is no minimum dimension (superseded: §21 adds a minimum for product images); soft-deleted files stay attached (the gallery marks
them "In trash" and `MEDIA_NOT_READY` blocks publishing); a file cancelled after its bytes were sent
cannot be recalled, so cancel is offered only while queued or sending.

## 21. Pre-final closure record (audit and backend-contract closure)

Audited against the actual heads: backend `c553f92` (three local commits on `3a81325`, not pushed:
`a03a1b4` F13, `127dd5d` F14, `c553f92` minimum product image; tree clean) and this repository,
which became a git repository in this pass (baseline `484cf95`). Current counts, risks and
decisions: [CURRENT_STATE.md](CURRENT_STATE.md). Route, permission and mutation matrices:
[ADMIN_CAPABILITY_MATRIX.md](ADMIN_CAPABILITY_MATRIX.md) (generated, checked by `npm run verify`).

| Decision | Why |
| --- | --- |
| F14: the publish gate is unchanged; the seeded category tree links the attributes seeded products use | the rule (specifications must belong to the primary category lineage) is right; the seed was incomplete. Create-only seeding is kept, so a database seeded earlier is fixed from the admin, never overwritten |
| The Specifications tab reads the live publish blockers and marks each specification the primary category does not use | the admin states what the API refuses, with its own ids (`details.attributeIds`); no rule is re-implemented in the client |
| Product images need 1024 px on the shortest side (`MIN_PRODUCT_IMAGE_DIMENSION`, 0 turns it off), enforced by the API on attach (`422 IMAGE_TOO_SMALL`), not on upload | icons, swatches and brand logos are smaller by design. The admin pre-checks JPEG/PNG/WebP/AVIF with `createImageBitmap` before sending and shows too-small library images as not selectable; the API stays the guard. Seeded demo images (1200×900, 800×1000) stay attached: the rule applies to new attachments |
| The media library accepts dropped files (same queue, same limits, one file per request) | parity with the product gallery |
| A real 429 test runs against a second, test-only local API (`stack.ps1 backend-ratelimit`: 3 uploads per 20 s, its own Redis prefix, port 7185; static admin on 7186) | the main local API keeps production-like limits; `npm run e2e:ratelimit` proves the queue waits for the API's `Retry-After` and resumes in order |
| `contracts:sync` also pins the backend's OpenAPI debt list (`contracts/openapi-debt.json`); `contracts:check` detects hand edits and drift | the capability matrix reports OpenAPI coverage from pinned data, like everything else |
| `matrix:doc` classifies every route (built, final UI phase, on hold, internal, not applicable) and lists capabilities with no route (`MISSING_BACKEND_CAPABILITIES`) | "do not invent endpoints": a missing capability is recorded, never imitated. Generation fails on an admin mutation without a permission guard unless it is an own-session route or a known controller check (imports) |
| The picker's scroll area is focusable | with every library image disabled (all below the minimum) the region had no focusable content (axe `scrollable-region-focusable`) |

Tests added: attributes, brands and tax screens (15 component tests: lists, create, validation
before sending, versioned edit, refused delete, read-only and no-access roles); real-backend
`taxonomy.spec.ts` (3: attribute with a value, brand with a stale-version 409, tax class with a
duplicate-code refusal); `media.spec.ts` minimum-size and library drop tests; the 429 test; the
signed-out visitor now asserts zero API requests.

## 22. Master completion record (every admin route controllable)

Started from admin `14590b9` and backend `c553f92` (both clean). The backend was not changed in
this pass. Local commits `012bebe` … `0cede44` plus a closing commit; nothing pushed, no remote, no
deployment. Result: implemented through phase 9, 282 of 318 admin routes wired to a screen, 0 left
unwired; the other 36 are on hold (35) or internal (1). The 6 non-admin routes the admin needs are
wired too. Current counts: [CURRENT_STATE.md](CURRENT_STATE.md).

| Decision | Why |
| --- | --- |
| App code imports one route module per domain (`src/lib/api/routes/<domain>.ts`, `xRoutes`); `endpoints.ts` is only the aggregate for scripts and tests | Turbopack does not tree-shake property access on a namespace import, so the single registry shipped every route on every page and broke the 280 KB budget (B1). Coverage and matrix generation still read the aggregate |
| Navigation icons are named in `navigation.ts` and loaded after the page (`src/config/nav-icons.tsx`) | icons are decoration (every entry has a text label); they were a fixed cost on every page |
| Dialogs, sheets and forms of list screens are separate lazy modules; list screens never import zod | the same budget; zod helpers live in `pricing/fields.ts` and `content/dialogs/fields.ts` |
| The page builder generates each block's form from the shared block registry's Zod schema (`content/dialogs/config-editor.tsx`) and pre-checks it before saving | the backend comment asks for a generated builder; 22 block types stay in sync with no per-type code. The API remains the judge; publish blockers are shown from `422 PAGE_NOT_PUBLISHABLE` `details.blockers`, never computed |
| Custom HTML and rich text edit `rawConfig` when present | the backend keeps the author's original next to the sanitised copy precisely so it can be edited again |
| Order status and shipment status offer every status; a refusal shows the server's `details.allowed` | the state machine is the backend's; the admin does not copy it |
| Order cancel needs the order number typed; shipment clean-up and cart clean-up need an explicit acknowledgement | irreversible actions (stock release, refund request, expired carts) |
| Manual shipments, AWB and invoice use an Idempotency-Key per logical attempt (`useIdempotencyKey`) | a double click or a retry after a timeout never creates a second shipment or invoice |
| Enquiry follow-up sends only changed fields with the version; assignment is offered only with `lead.enquiry.assign` | the API refuses an assignment without it (403) and a stale version (409 `STALE_RESOURCE`, handled by the conflict dialog) |
| Site settings form fields use `__` instead of `.` | react-hook-form reads dots as nesting; the API keys (`site.contact_phone`) are restored at the boundary |
| `site.usp_lines` is shown read-only | it is stored as JSON but `PUT /content/settings` accepts only scalar values, so no correct write exists (recorded as C3) |
| Refunds, returns, payment settings, courier pickup/sync/serviceability and e-mail templates are never called; the screens show the on-hold notice | "do not fake on-hold integrations"; the coverage gate fails if a `hold:*` route is wired |
| The carts entry moved from `/customers/carts` to `/carts` | one URL for the navigation and the coverage table |
| "Try a search" (Synonyms) calls the real storefront search; "Check an address" (product and category redirect panels) calls the storefront resolver. Both run only on an explicit click, each click is a new query, and neither shares a cache key that a save would refresh | the storefront is the only judge of what a customer gets. Both calls have side effects (a logged customer search; a visit on a followed redirect), stated beside the tool (C10) |
| `coverage:check` treats an `optional-customer` backend route as public | anyone may call it and a customer session only changes the pricing audience; the admin never holds one. A registry entry with any other access still fails |
| The shipment sheet and NDR tab are a lazy module | kept `/orders/shipments` (279.6 KB) clear of the budget edge (now 275.5 KB) |

Tests added: unit/component 302 → 354 (pricing 12, search 7, content 12, enquiries 2, carts 3,
orders 6, dashboard 1, address check 1, coverage gate 1, plus updated shell/dashboard expectations);
real-backend `operations.spec.ts` (6: page build/publish/unpublish/delete, FAQ/announcement/synonym
round trips with a storefront search try, enquiry note, orders/shipments/reports/notifications/carts
on real data with axe, site-settings round trip, read-only address check on a live product). Every
test that creates data deletes it or restores the DEV record it touched.

## 23. Interim pass before backend Phase 8 (6 Dec 2026)

An early, partial pass over the admin issue catalogue (ADM-01 … ADM-54, the lead's
`03-ADMIN-ISSUES.md`), authorised by the lead while backend Phase 2 was still running. It covers only
the items that need nothing beyond backend `main` today. Limits: the shared local stack (MySQL
`:3317`, Redis `:6381`, API `:7181`) was not used (another agent was running its suite on it), so
`npm run e2e:real` and `npm run e2e:ratelimit` did not run; only this repository changed; nothing
was pushed or deployed. The final pass, after backend Phase 8, re-checks everything recorded here.

| Item | Decision | Why |
| --- | --- | --- |
| ADM-01 | Contracts pinned to backend `main` at `dcd74fa` (clean checkout, equal to `origin/main`: Phases 0–1). **Interim**: the final pass re-pins after Phase 8 | Phases 0–1 changed `shared/`: return status `COMPLETING`, OTP purpose `CONTACT_CHANGE`, `CartValidationDto.droppedCoupon`, `CustomerLoginResponse.claimed`, the `emailCode`/`phoneCode` of `customerProfileUpdateSchema`; the rest is formatting. The routes are unchanged (438, 319 admin; only source line numbers moved) and the OpenAPI debt went from 172 to 171 (`PATCH /auth/me`). A branch is never pinned: `work/phase1-2` (A-039, A-030) is not on `main` |
| ADM-04 | The Phase 1 codes have fixed words in `error-messages.ts`: `IDEMPOTENCY_IN_PROGRESS` (now "reload to see the result", no "Try again"), `RETURN_ALREADY_COMPLETING`, `REFUND_LINE_EXCEEDED`, `ORDER_CHANGED`, `CAPABILITY_OFF`; one test each | the API's sentence is written for developers; the admin shows the words agreed in the backend's `CONTRACT_CHANGES.md`. A keyed write still in flight is not retried from the error: the first attempt finishes on its own |
| ADM-11 | Return statuses have one registry, `RETURN_STATUS` in `features/orders/model.ts` (badges, labels and filter options), typed by the pinned `ReturnStatus`; `COMPLETING` reads "Completing…" | no screen shows a return yet (the returns routes are on hold, ADM-09), so the words wait in the registry the returns screens will use; a re-pin that adds a status fails the typecheck until it has words |
| ADM-17 | The Money check tab (now a lazy chunk, `money-check.tsx`) names every check the pinned backend emits in plain words, with the right unit (rupees or a count) and a "What to do" line when it fails; failed checks come first. A name the admin does not know falls back to its raw name with the server's own sentence and plain numbers | the four Phase 1 checks (`consumed_reservations_have_ledger_rows`, `committed_order_consumed_its_stock`, `cod_allocated_equals_due`, `closed_order_holds_no_money`) had only a developer sentence, and every value was shown as rupees, so 3 held units read "₹0.03". The server still decides every result; later phases add checks, which appear by their raw name until they are given words |
| ADM-18 | A parcel's cash-on-delivery amount is shown on the order's Shipping tab and in the shipment sheet, only from a read made while it is on screen that **succeeded** (`shipmentRead`: fetched after mount, not fetching, no error; else "Checking the amount…" or "Couldn't check the amount" with "Check the amount again"). Shipment reads use the new `cachePolicy.live` (no stale time, read again on every view); creating, cancelling or adding a tracking number re-reads every shipment on screen. The amount in a write's response is never shown. The words follow the parcel: "₹X to collect", "Nothing to collect" (0), "₹X was due on delivery" (delivered), "₹X, not collected: coming back to us" (RTO under way) | the backend moves the amount between the parcels of an order when one is created, cancelled or gets an AWB (A-007), so a cached amount can be wrong for the crew handing a parcel over. TanStack Query keeps the old data after a failed read and counts the error as "fetched after mount", so an error must not count as fresh (found in review). A delivered or returning parcel keeps its amount and no collection is recorded yet (A-038), so neither is called "to collect" or "collected". The admin shows the server's figure, never one it kept |
| ADM-10 | **Lead decision:** `GET /admin/payments/attention` leaves the on-hold registry (`hold:refunds` 6 → 5; 284 admin routes wired). It feeds a read-only **Needs attention** screen (`/orders/attention`, `order.refund.read`) and a dashboard tile: each entry's kind (stock hold, refund, payout reversal), the server's reason word for word, and a link to its order. No action buttons in this pass | stock-hold entries (A-010: a confirmed order's stock never taken off, a sale with no stock movement) matter even while online payments are off. "Run reconciliation" (`POST /orders/reconcile`, still `hold:payments`) and refund actions wait for backend Phase 3. The order link opens the order list filtered by number: the queue names orders by number and the order view is addressed by id. The response has no shared DTO (OpenAPI says "any object"), so `AttentionQueue` follows the backend service at the pinned commit: a gap for the backend (a shared type), recorded for the lead. The read is one bounded request (the server caps each list). Browser check (fake API, `e2e/orders.spec.ts`): desktop and phone, axe with colour contrast, no overflow |
| ADM-54 | `/content/pages` went from 279.6 KB to **275.3 KB** (4.7 KB under the 280 KB budget): `RowActions` left the content kit (`row-actions.tsx`), the page status and type words left `model.ts` (`page-labels.ts`, re-exported), and the sitemap card loads lazily. `/content/banners` fell from 277.2 to 275.2 KB on the way | the route at the budget edge was the pages **list**, not the block builder: the list carried the reorder kit, every content label and the publish-gate copy it never uses. The builder (`/content/pages/edit`, 266.8 KB) already loads its block dialog (block registry and zod), settings form, history, preview and SEO tabs lazily and keeps 13.2 KB of headroom for ADM-32, so it was not split further |
| ADM-02 | `e2e-real/backend-alignment.spec.ts` (the specifications test) follows backend `524633b`: after its attribute is unlinked, the value the product already holds is edited and **saves**; the refusal case **adds** a value for a second attribute unlinked while the form is open and expects 422 `INVALID_CATEGORY_ATTRIBUTES` naming only that attribute, shown in place. The "Not used by &lt;category&gt;" box no longer says saving is refused: it says a stored value is kept on save but blocks publishing, and a new one is refused. **Not run in this pass** (it needs the shared local stack); the final pass runs it with `npm run e2e:real` | `524633b` keeps a product's stored specifications editable (66 seeded products predate the F14 links) and refuses only newly added foreign attributes; the publish gate still reports the stored ones. The test expected the old refusal, and the box's copy described it (CURRENT_STATE C11) |

### Pass 2: backend Phase 2 adopted (6 Dec 2026)

A second client-only pass, run beside the storefront's 12B, which owned the shared local stack: no
`e2e:real`, `e2e:ratelimit`, `local-stack/stack.ps1` or docker command ran, and the backend and the
storefront were only read. The backend's `docs/handoff/ADMIN.md` §3 words are binding. The final
pass, after backend Phase 8, re-checks everything recorded here.

| Item | Decision | Why |
| --- | --- | --- |
| ADM-01 | Contracts pinned to backend `main` at `a143814` (clean, equal to `origin/main`: Phases 0–2), still **interim**: the final pass re-pins after Phase 8. Eight new routes, four of them admin (`GET /catalog/collections/{id}/products`, `GET /customers`, `GET /customers/{id}`, `POST /customers/{id}/status`), classified `P10` (for a screen, not wired) until ADM-25 and ADM-38 wire them. The inventory script now reads the limiter name of `authRateLimit('name', { … })` | Phase 2 added the customer directory (AG-1), the ordered collection read (A-059), `cancellable` (A-039), strict credential bodies, the two public settings and the corrected document type. Since `c3e6775` the backend passes options to its limiters, which the static parser did not match: 14 routes would have lost their limiter in the inventory and the generated docs |
| ADM-01 · `c3e6775` | Credential bodies are strict: the admin sends sign-in `{ email, password, deviceLabel }`, both password changes `{ currentPassword, newPassword }` (never `confirmPassword`) and renewal `{}`; tests assert those exact bodies. The MSW backend and `e2e/fake-api.ts` refuse a key the shared schema does not declare (login, refresh, change-password) with 422 `VALIDATION_ERROR` and an `unrecognized_keys` issue, as the API's validation middleware does, taking the allowed keys from the vendored schemas | an unknown key used to be dropped silently; now the API refuses it, so a stray field (a "remember me" box, the repeated password) would break sign-in or the password change in production while the fakes still accepted it. With a stray key the suite fails (checked: 9 tests) |
| ADM-01 · `ff8e180` | "Check an address" on the product and category redirect panels shows the resolver's answer for a malformed path, 'Customers get "page not found" (404).', and no validation error; the admin never checks the path's grammar itself. A pasted full address keeps only its path (query and fragment dropped) before it is checked, and the field takes up to 2,000 characters | the resolver now answers anything outside the path grammar with 200 `NOT_FOUND` instead of 422, so a pasted `https://…/products/old-sofa?utm_source=…` would read as a false "page not found"; the storefront resolves the path alone |
| ADM-01 · `29227b1` | Nothing changes in the screens: `OrderDocumentDto` lost `orderId`, `shipmentId`, `mimeType` and `downloadUrl`, and the typecheck on the re-pin proves nothing read them. A test lists a document typed as the new DTO and downloads it only through `GET /admin/documents/{documentNumber}/download` | no document route ever sent those fields; the download stays on the document number |
| ADM-01 · `0904305` | No change: the sitemap card says "Listed: N products, …" and "Search engines read the sitemap to find pages", which stays true now that the counts are live pages only | the brief changes the words only if they claim otherwise; they do not |
| ADM-07 | **Lead decision (words):** "Cancel order" follows the server's `order.cancellable`; when it is false the button is disabled and described by `cancelBlockedReason` in words: NOT_PLACED "This order was never placed, so there is nothing to cancel.", PAYMENT_FAILED "The payment failed, so this order is already closed.", DISPATCHED "This order is packed for dispatch or already with a courier, so it can't be cancelled.", DELIVERED "This order has been delivered, so it can't be cancelled.", REFUNDED "This order has been refunded, so it can't be cancelled.", CANCELLED "This order is already cancelled.", EXPIRED "This order expired before it was paid, so it is already closed.", anything else "This order can't be cancelled now.". The dialog keeps "The order stops, its stock is released" and shows a refusal as it arrives. The order's stock holds are listed on its overview ("Stock for this order"), each with a status from the typed `RESERVATION_STATUS`, where RETURNED reads "Returned to stock (order cancelled)" | backend `3fab82c` (A-039, AG-2) returns a cancelled order's units to stock and states, from the rule both cancel endpoints enforce, whether an order can be cancelled; the admin no longer offers a cancel the server would refuse. The order view showed no stock holds, so the RETURNED words had nowhere to appear; the holds are already in the order detail, so no request is added. The real-stack proof (cancel a one-unit order, the unit is on sale again) runs in the final pass |
| ADM-08 | **Interim guard:** "Change status" no longer offers Cancelled, Expired, Payment failed, Refunded or Partly refunded (exactly the statuses backend A-030 makes the server refuse) and says "Only fulfilment steps are offered here. To cancel, use Cancel order. Refunded, expired and payment-failed are set by their own actions." Cancelling stays on `POST /admin/orders/{id}/cancel`. This supersedes §22's "offer every status" for orders (shipments still offer every status). A-030's new error code is not worded yet | A-030 is not on backend `main` (handoff §8): until it is, the status route can end an order without releasing its stock or moving money. Its error code reaches `main` later; the final pass words it and re-checks this guard against the server's rule |
| ADM-25 | The collection's Products tab reads `GET /admin/catalog/collections/{id}/products` (the collection's own order), never the product list. **Manual:** read whole, 100 a page, at most 10 pages (the PUT takes at most 1,000 products, and adding or removing sends the whole list); past 1,000 the tab shows the first 1,000 and turns adding, removing and reordering off, saying why. A product is dragged by its handle (native drag; the drop row is outlined) or moved with Move up / Move down (keyboard and touch; the handle is hidden on a phone); the order is a draft until **Save this order**, which sends only the products whose stored position differs from the place shown (0, 1, 2…), in batches of 500 (`reorderSchema`). Adding and removing send the whole id list (`PUT`, order ignored by the server), built on a read of the members made for that write and never on the list on screen: the PUT removes every product it does not list, so a product added elsewhere meanwhile (the products list's bulk "Add to a collection", which now also marks collection caches out of date, or another admin) would otherwise be dropped (found in review). The PUT itself has no version, so a change landing between that read and the write can still be lost (ask: a version on the membership, or add-one / remove-one routes). An unsaved order stays over the fresh read: a removed product drops out, an added one follows at the end. Every write is followed by a re-read; a failed reorder batch re-reads before a retry. The limitation note is replaced by "Products keep their place. New ones are added at the end; drag to change the order." **Automatic:** read-only, a page at a time (25/50/100) with the usual pager. Coverage row `P10` → `P2`. `e2e/fake-api.ts` gained `api.on(method, path, permission, handler)` for per-spec routes, guarded like the API (session, permission, CSRF on writes) | backend `a6fd326` (A-059): the PUT says who is in and keeps positions, so the tab could stop sorting by name and stop asking the operator to re-save the order after every change. An automatic collection with no rule limit can match any number of products, so only a manual one is read whole. Sending only changed positions keeps a one-product move to one or two writes. Tests: the stored order, a drag saved as positions, add at the end and remove without re-sorting under an unsaved order, the paged read-only automatic list, the 1,000 cap (all 4 fail on the old tab), a remove built on a fresh read that keeps a product added elsewhere, and the bulk action marking the collection's list out of date (both fail without their fix); a real Chromium drag (desktop) and the move buttons (phone), both with axe. The storefront check (a reorder shows on the storefront) runs in the final pass |
| ADM-38 | **Customers** (nav group Customers, phase 8, `order.customer.read`): `/customers` lists `GET /admin/customers` with the handoff's words: search "Search by name, email or phone" (debounced; sent only from the 2nd character, the API's minimum), a Status filter, columns "Name", "Email", "Phone", "Status", "Joined", "Last sign-in"; statuses ACTIVE "Active", BLOCKED "Blocked", CLOSED "Closed", GUEST "Guest", PENDING_VERIFICATION "Not verified". No default sort is sent, so the API orders a search by the field it matched, else newest first; Name, Email, Phone and Joined sort (the schema's `sort` values; "Last sign-in" does not). `/customers/view?id=` shows one customer (`GET /admin/customers/{id}`): contact with verified badges, marketing and WhatsApp consent, last sign-in, a sign-in lock while it lasts, the last status change with its reason; "Orders" opens the orders list filtered by `customerId` (the list now reads `customerId` from the URL and says "Only this customer’s orders are listed." with "Show all orders"); "Live cart" opens the existing cart sheet, which reads `GET /admin/customers/{id}/cart` only when opened. A closed account reads "Closed account" everywhere, its contact is never shown, and it has no status buttons. **Block…** / **Unblock…** (only with `order.customer.block`) open a lazy dialog: "Block {name}?" – "They are signed out everywhere at once and can’t sign in or check out until you unblock them." / "Unblock {name}?" – "They can sign in and check out again.", a required "Reason" (3–500 characters) and "Block customer" / "Unblock customer"; the body is `{ status, reason, version }` with the version last read, and every outcome is followed by a fresh read. The dialog keeps the customer as it opened them (status, name, version): a re-read while it is open (window focus) cannot turn Block into Unblock or move the version on, so a change made meanwhile comes back as 409 `STALE_RESOURCE` (found in review). 409 `STALE_RESOURCE` reads "Someone else changed this customer. Reload to see the latest, then try again." and 409 `CUSTOMER_CLOSED` "This customer closed their account, so it can’t be blocked or unblocked." (also in `error-messages.ts`), each with "Reload customer". Coverage rows `P10` → `P8`. **Asks for the lead (backend):** a customer's addresses, group membership, wishlist and status history have no per-customer read; the page shows none of them rather than assembling them from other lists (`MISSING_BACKEND_CAPABILITIES`) | backend `fc5f5e2` (AG-1) closed F9; handoff §3 gives the words. Blocking ends every session of the account, so it confirms with a reason and is reversible (Unblock); no typed confirmation. Tests: the list in the handoff words with a closed account and the 2-character search, block then unblock with the exact bodies and versions and a re-read each time, both 409s in the handoff words, the dialog keeping its action and version across a re-read (fails without the fix), a closed account, the orders list filtered by customer (fails on the old orders screen); Playwright: the flow with axe on the list, dialog and page, the stale version, a reader without `order.customer.block`, and a phone. The storefront check (a blocked customer can't sign in; unblocked can) runs in the final pass |
| ADM-55 | Site & SEO settings gains a "Checkout and delivery" section with the handoff's words: **Assisted-order enquiry form** (`checkout.assisted_enquiry_form`, a lead form key; empty sends `null`) and **Typical delivery time** with **From (days)** and **To (days)** (`shipping.typical_eta_days` as `{ min, max }`; both empty send `null`; one value changed sends the pair). Both are checked with the shared rules before anything is sent (`leadFormKeySchema`, `typicalEtaDaysSchema`), and the field shows the schema's message as written ("Use lowercase words joined by dashes", "max must be at least min", "Required", "Number must be greater than or equal to 1"); only a value that is not a whole number reads "Enter whole days", because the schema never sees text. Unchanged values are not sent; the form still ignores keys it does not show. The form now passes `aliases` from each API key to its field, so a 422 naming `site.contact_phone` or `shipping.typical_eta_days.max` lands on that field (before, a server field error on this form was set on a field that does not exist and was not shown; the shared mapper capitalises the first letter of a server message) | backend `2fb2c74` (BC-35, BC-38): the two settings exist only while set (`OPTIONAL_SETTINGS`), and `GET /settings/public` carries them exactly then, so emptying must send `null` and never an empty string. Tests: set both and remove both with the exact bodies, four refusals in the schema's words with no request, a server refusal on the field it names (all fail on the old form). The storefront check (its public settings carry both) runs in the final pass |
| ADM-56 | `local-stack/compose.yaml` starts Redis with `--maxmemory-policy noeviction` (was `allkeys-lru`), `--maxmemory 128mb` unchanged; README "Complete local stack" says why and when it takes effect. **Committed, not applied:** no docker or `stack.ps1` command ran. The next `stack.ps1 up` (`docker compose up -d --wait`) recreates the Redis container because its command changed; Redis keeps nothing on disk here, so that empties the local cache and must happen only when no other session uses the stack | handoff §7 (A-176): production runs `noeviction`, because an evicted cache epoch would serve stale pages; local runs should behave the same. The final pass applies it (at its first `up`) and checks it |

### Pass 3: real stack, alignment proofs and bundle headroom (6–7 Dec 2026)

The first pass with the shared local stack. It started only when storefront 12B had finished
(`157ef91`, 23:33, clean tree, no test or build process). Its session then left the API on `:7181`
running (started 23:34 with its own launcher, dev outbox and SSR token on, backend `a143814`, clean):
this pass used it as found and did not start or stop it. The only API this pass started was
`e2e:ratelimit`'s own on `:7185`, which the suite stopped. The backend and the storefront were only
read; contracts stay pinned to `a143814` (interim). Nothing was deployed.

| Item | Decision | Why |
| --- | --- | --- |
| ADM-58 | `stack.ps1 backend -DevOutbox -SsrToken` (either alone): `-DevOutbox` sets `DEV_OUTBOX_ENABLED=true` for that process (`GET /api/v1/dev/outbox`, BC-28); `-SsrToken` sets `INTERNAL_SSR_TOKEN` to the storefront's `CLEARWOOD_INTERNAL_TOKEN` from `../frontend_clearwood/.env.local` (BC-5), refuses to start without one of 32 characters or more and never prints it. `stack.ps1 status` ends with one line per API port: "not running", or `ready <code>; <checkout> @ <commit> (clean \| N uncommitted); dev outbox on\|off`, from status codes and the listener's command line only (git with `--no-optional-locks`). `Get-BackendEnv` is unchanged: against the real env it returns the same 172 key names in the same order before and after; the switches work on a copy. `local-stack/stack.test.ps1` checks it all without starting anything (functions read from the syntax tree, throwaway fixtures, an in-process fake API) and runs with the unit tests (`scripts/local-stack.test.ts`) | 12B wrote its own launcher (`start-api.ps1`: it dot-sources `stack.ps1` for `Get-BackendEnv` and adds the same two variables); every session can now start that API the same way and see which API answers. Backend Phase 3 dot-sources the script, so `Get-BackendEnv` must not change (its key names are frozen in a test). Commit `4580351`; 9 of its 11 checks fail on the old script |
| ADM-56 | Applied live at 23:39 on 6 Dec: `INFO memory` showed 1.75 MB used of 128 MB (8 keys; the rule was half or less), then `CONFIG SET maxmemory-policy noeviction` (`OK`); `CONFIG GET` before `allkeys-lru`, after `noeviction`. No restart, no recreate. `stack.ps1 status` now prints the live policy ("Redis :6381 - maxmemory-policy noeviction, as production", or the policy and how to set it, or no answer) | the running container keeps the command line it was created with, so a restart brings `allkeys-lru` back until `stack.ps1 up` recreates it with the compose setting (pass 2); the status line makes that drift visible to every session. Commit `4c484db` (three checks; they fail on the previous script) |
| ADM-02 · baseline | `npm run e2e:real` on `4c484db` (one worker, Edge): **79 passed** (67 desktop, 12 phone) in 8.2 min, nothing to classify. The specifications test (ADM-02) ran on the real stack for the first time and passed: a stored value stays editable once its attribute is unlinked, a newly added one is refused in place with 422 `INVALID_CATEGORY_ATTRIBUTES` | the test change was committed in the early pass; it needed the real stack to run |
| ADM-07 · proof | `e2e-real/alignment.spec.ts`: a one-unit product (set up through the admin API) is bought cash on delivery through the public checkout; the public product read must show it sold out, then the admin cancels it ("Cancel order", typed confirmation, axe) and its stock table says "Returned to stock (order cancelled)"; the anonymous public read must show the unit again, and the storefront's product page (`data-availability`) must go from out of stock to in stock. Final run (order `CW/2026-27/000026`): public read sold out 0.1 s after the order, back in stock 0.1 s after the cancel; storefront page out of stock 3.2 s after the order, in stock 1.9 s after the cancel | the sale is observed before the cancel, so a copy cached before it could not pass the check. Commit `d566abc`. `e2e-real/proof-helpers.ts` holds the freshness windows (API 150 s, from SYSTEM_DESIGN §2; a storefront page 300 s for its own cache on top), the storefront probe and the timing annotation |
| ADM-38 · proof | A customer registers with a password and signs in; the admin blocks them with a reason; each sign-in on a fresh request context: 403 `ACCOUNT_DISABLED`; the session from before the block 401 `ACCOUNT_DISABLED` (`GET /auth/me`) and its refresh 401 `TOKEN_INVALID`; the storefront sign-in page shows "This account can’t be used to sign in." After Unblock, sign-in is 200 and the storefront page signs in (lands on `/account`); the customer then closes their own account. Final run: refused at once after the block; sign-in 200 0.1 s after the unblock, the storefront page 2.2 s after it | the refresh answer is the sessions contract's (an ended session renews with 401 `TOKEN_INVALID`), the other calls the AG-1 contract's; no ask. Commit `27f98f0` |
| ADM-55 · proof | Site & SEO settings: the admin sets "Assisted-order enquiry form" and "Typical delivery time" 3–6 days; the anonymous `GET /settings/public` carries both; emptying the fields removes both; the values found before are put back. Final run: public at once after saving, gone 0.1 s after clearing | the admin write drops the settings cache, so the 60 s window is never needed. Commit `51c6373` |
| ADM-25 · proof | The storefront-sync collection test also reorders: the second product is dragged onto the first row (a real Chromium drag) and saved; the public collection read and the storefront's collection page must list the new order; "Move … down" and a second save bring it back. Final run: the public order followed the drag in 0.1 s and the move in 0.1 s; the storefront page showed the new order 4 s after the save | Commit `0c0af06` |
| ADM-57 | 25 pages were at or above 270 KB (not only the four the catalogue listed). They shared one layer: the Radix dropdown menu with its popper, dismiss and focus layers and floating-ui, pulled into every page by the account menu, the row and column menus and the sidebar's tooltips (198 KB shared + about 51 KB + the table left no room for lazy dialogs to help). `ui/dropdown-menu.tsx` is now a facade with the same parts and props over `dropdown-menu-impl.tsx`, which loads on first use: until a menu first opens its trigger is the same button with the closed-menu ARIA; hover or focus fetches the code; a press the Radix trigger answers (main button without Ctrl, Enter, Space, ArrowDown) mounts the real menu open, a keyboard press with focus on the first item; from then on it is the Radix menu. The tooltip's positioned bubble (floating-ui) moved to `tooltip-bubble.tsx`, fetched when a tooltip first opens. `@typescript-eslint/no-restricted-imports` refuses a static import of either. Every shell page lost 19.6–31.1 KB; the largest page is `/pricing/price-lists` at 256.4 KB (it imports a Sheet statically), so every page has at least 23.6 KB of headroom | the four listed pages alone needed ≥ 13 KB each, more than any page's own lazy candidates; the shared layer was the only lever. The facade keeps every caller unchanged (26 files) and the behaviour Radix had: tests for the trigger's ARIA, a pointer open, a keyboard open on the first item with focus returned on Escape, and a menu that starts open, plus the fetch-on-first-use tests (which fail on the old implementation). Commit `c2fc405` |
| ADM-57 · tests | The fake-API specs' axe audits wait first until no finite animation runs and every visible toast is opaque (`settle` in `e2e/fake-api.ts`, as `e2e-real/stack.ts` already did for toasts) | a dialog or toast fading in is half-transparent and axe measured its mid-animation contrast: the customers block test failed 3 runs in 5 on the ADM-57 build (the block dialog's chunk now brings layers the eager menu used to preload, so it opens a moment later); 10 of 10 after. Commit `bb2de41` |
| ADM-57 · review | While the menu code is still on its way after a press, Escape, a pointer press or focus anywhere but the pressed trigger (another menu's press too) takes the press back, and so does a second press on the same trigger, as on an open menu; taking it back, or a failed fetch, reports `onOpenChange(false)`. A menu with `defaultOpen={false}` opens on its first press | found by the code review of `c2fc405`: a late menu could open over whatever the user did next and take focus, and two triggers pressed in that time opened two modal menus, which eager Radix never allowed. Three tests, all failing on `c2fc405`. Commit `8a62fd0`; every gate was run again on it |

### Pass 4: UX/UI audit on the fake API (7 Dec 2026)

No local stack: everything ran on the fake API, whose fixture world is bound to the endpoint
registry (`api.serve(def, handler)`), built fresh per test (`registerWorld`), and answers in the
backend's shapes and refusals (shared Zod schemas → 422 `VALIDATION_ERROR`; a stale `version` →
409 `STALE_RESOURCE`). The backend and the storefront were only read; contracts stay pinned
(interim). Nothing was deployed. The audit, its 84 findings and the reasons for what is left are in
`docs/UX_AUDIT_ADMIN.md`.

| Item | Decision | Why |
| --- | --- | --- |
| U1 fixtures | `e2e/fixtures/*` (orders, catalog, pricing, content, people, system, reference, kit), one world per test; `superAdmin()` and `readOnlyAdmin()` accounts; variants `empty`/`error`, `holdReads()` for loading states. Detail screens have a rich and a sparse entity (`ord_1`/`ord_new`, `prd_1`/`prd_34`, `col_1`/`col_7`, `pg_1`/`pg_blank`, `cus_1`/`cus_31`). The writes of the U5 workflows are served with the backend's checks, and every change lands in the world | a screen is only audited honestly with data that looks like production's, refusals included; a fresh world keeps tests independent |
| U2 capture | `e2e-ux/capture.spec.ts` + `playwright.ux.config.ts` + `scripts/ux-gallery.mjs` (`npm run ux:capture`): 54 screens in up to five states at 375/768/1280/1920 px (264 states), probes per state, gallery at `.artifacts/ux-admin/index.html` (git-ignored). `scripts/ux-summary.mjs` (`npm run ux:summary`) counts the probes' findings by kind (the audit's before-and-after table). The gallery in the report was captured after UX-41 | screenshots plus machine probes make each finding checkable; re-running is one command |
| UX-01 | `scripts/flatten-export-segments.mjs` runs after `next build` and renames the segment prefetch files Windows wrote as nested folders to the flat names the router requests (vercel/next.js#92339). Recorded in ADMIN_DEPLOYMENT_PLAN §4 | every link prefetch answered 404 on a Windows build |
| Interim mirrors | Retired for orders and parcels in pass 6 (lead decision L6): the order page, the parcel sheet and both status dialogs follow `allowedActions` (BC-49, backend D10), and `SHIPPABLE_ORDER_STATUSES`, `FINAL_ORDER_STATUSES`, `canShipFrom`, `FINAL_SHIPMENT_STATUSES` and the parcel dialog's own list are deleted. Page publishing keeps `pageOnStorefront` (page.service `isLive`, UX-27) and `publishOutcome` (UX-34) until backend Part G's `state` is adopted (B4, lead decision L8) | O1 says the server decides: an action the API does not list is not offered, and a change in between still answers with the route's code |
| IST helpers | `istDateString`, `formatIstDate`, `istLocalToInstant`, `istDateTimeLocal` in `lib/format/datetime.ts` (pass 6, L5: copies of `shared/time.ts`, held equal by a test); reports and the audit log send IST calendar days as picked (UX-06; until pass 6 they sent instants); months are written from a fixed list (UX-11) | operators work in IST whatever the browser's zone; the API refuses spans over 366 days |
| EditorForm stale fallback | A 409 `STALE_RESOURCE` on a form without `conflict` re-reads the screen's queries, says "Nothing was saved. Close this and open it again to start from their version." and disables Save (UX-05). A form keyed by version must pass `conflict` (the comparison dialog): the page settings form did not, and the fallback's re-read rebuilt it from the other admin's values (UX-36) | record dialogs have no read-by-id route (ask); a keyed form has one |
| Words for codes | Registries typed by the shared enums for every status the screens print (`MEDIA_STATUS`, payment methods, refund statuses, NDR actions, search jobs, collections, schedules, windows); `formatCount` for counted nouns; `blockerDetails()` for the page publish gate's structured details (UX-35) | the brief's "plain words"; a registry typed by the enum fails to compile when the backend adds a value |
| Pickers | A product search offers results only for the term in the box (UX-39); `SearchInput` gains `onTextChange` | keeping previous data made the last term's products clickable during the next search |
| Shell | Toasts open below the 56 px header (UX-41); the sidebar brings its current entry into view by moving its own scroller's `scrollTop` (UX-40: `scrollIntoView` also moved the browser's sequential-focus starting point, so the first Tab skipped the skip link); shell controls are 44 px below 1024 px (UX-28) | found by every walkthrough; the skip-link test caught the first version |
| U4 sweep and baselines | `e2e/sweep.spec.ts` (54 screens + 7 record sheets) and `e2e/visual.spec.ts` (12 screens × 2 sizes, Windows images) | they keep the audit's results from regressing; baselines are accepted only after looking at the diff |
| U5 workflows | `e2e/workflows.spec.ts`: 8 workflows, each step counted and asserted, the order flow also keyboard-only. One reduction made: the New product form takes the tax class (22 → 20, UX-37). The ship flow's reduction needs the backend (shipment create taking a manual AWB, ask) | an added step fails the test; two writes from one fulfilment dialog would split a step that must succeed or fail as one |
| Budgets | Every page stays at least 20 KB under the 280 KB gate (largest in the final table of the report) | the brief |

### Pass 5: backend Phase 3 adopted (8 Dec 2026)

Cash on delivery's money paths, the attention queue and payment settings (backend `4ef517f`), the
admin findings Pass 4 left, the local stack's job worker (AG-4) and the real-stack proofs. The work
ran in a git worktree under the lead's STACK/HEAVY locks; the backend and the storefront were only
read. Nothing was deployed. The checklist with every commit is CURRENT_STATE §11 "Pass 5".

| Item | Decision | Why |
| --- | --- | --- |
| Base | Branch `pass5` from local `main` at `0ff4dcd` (one commit ahead of origin), not from origin/main | the main checkout then fast-forwards after the push instead of diverging |
| Interim pin | `4ef517f` (Phase 3). Lead decision L2 (pass 5): adopt Phase 3 only; a later phase's route is classified on hold with reason "pass 6", with words for any new code a screen can receive | the backend's Phases 4–5 are not on main; the final pass re-pins after Phase 8 |
| `cod-collected` while unwired | B1 classifies it `hold:payments`; ADM-13 moves it to P9 when the dialog exists | every commit passes the coverage gate on its own |
| Lead decision L1 (pass 5) | Product Media and collection Products are a draft until Save (UX-49): add, remove, reorder, primary, roles and alt text change only the draft; "N unsaved changes" with Save and Discard; the leave guard covers it; a removed item stays dimmed with Undo; an uploaded file goes to the library at once and is attached on Save; Save applies the draft in API order and keeps what failed as unsaved, in the API's words | one save per intent, as every other form |
| Lead decision L3 (pass 5) | Online payment stays `hold:payments` ("Online payment starts later"): split accounts and rules, split preview, retry-transfers, reversal retry, webhooks and the online half of refunds. Returns stay on hold until pass 6 | Razorpay is off (`RAZORPAY_ENABLED=false`) until the owner goes live |
| Lead decision L4 (pass 5) | Cash-on-delivery money: "Record cash collected" (ADM-13, UX-42), COD refunds paid outside the system with their UTR (ADM-09's COD half), credit notes (ADM-50), A-078 (refunds move `paymentStatus`; DELIVERED and PARTIALLY_REFUNDED are shippable) and ADM-08's refusal words | the routes the backend's handoff §4 lists as live now |
| Lead decision L5 (pass 5) | Payment settings (ADM-12): a screen typed from `PaymentSettingsDto`; online-only fields read-only under "Online payment (starts later)" while `availability` says so; "Saved. Checkout uses it now." | every setting is in effect since A-037 |
| Lead decision L6 (pass 5) | The attention queue (ADM-10) typed from `PaymentAttentionDto`, all 14 kinds in staff words, linked by `orderId`, "Run reconciliation" with its report in words, a dashboard tile with the total; money-check rows formatted by their `unit` (BC-42) | the backend closed BC-40 to BC-42 |
| Lead decision L7 (pass 5) | AG-4: `stack.ps1 worker` and `backend -Jobs` (`451666d`) | reconciliation and the COD alert run in the worker since Phase 3 |
| Lead decision L8 (pass 5) | UX-85: below 1024 px every control is at least 44 px, in the component layer | one rule instead of per-screen fixes |
| Money words (ADM-04) | The Phase 3 refusals are worded in `src/features/orders/error-words.ts` and registered by the orders API module (`registerErrorRules`); most keep the API's sentence under a title. `REFUND_LINE_EXCEEDED` keeps the API's sentence (A-078 made it three situations; the handoff asks for it word for word). `REFUND_AWAITING_VERIFICATION` is a 403 about the refund, never a permission message | the shared error chunk loads on all 56 pages and `/pricing/price-lists` is 1.8 KB from the 260 KB line |
| ADM-15 (split rules' versioned 409) | Nothing built in pass 5: the split-account and split-rule screens stay `hold:payments` (L3). When the integrations pass opens them, a rule update sends its `version` and a 409 `STALE_RESOURCE` (`expected`, `actual`; A-164) goes through the existing conflict dialog (`VersionConflictDialog`), as every versioned form does: reload the latest, compare it with the values tried, or go back to them, never a silent overwrite | the backend split the 409 in Phase 3; the screens that would receive it are not open yet |
| Payments tab (ADM-08, B3) | The order page gets a lazy **Payments** tab (payments, refunds, their actions); the overview links to it. A 422 `STATUS_REQUIRES_ACTION` names its action: `CANCEL` offers "Open Cancel order", `REFUND` links to the order's refunds | money has one place on the order, and the status menu offers fulfilment steps only (A-030) |
| Cash collected (ADM-13, B4) | The dialog sends the server's `duePaise` as `amountPaise` (shown, never computed) with a typed order number; the payment then says "Recorded by you." or "Recorded by another admin: History names them." | the admin reads no admin directory for a name; History already shows who did it |
| A-078 (B5) | The orders Status filter drops Refunded and Partly refunded (the Payment filter finds them); the SHIPPABLE mirror adds Delivered and Partly refunded, and `canShipFrom()` also needs an unfulfilled or partly fulfilled order; the ship dialog shows "Refunded before dispatch: n" | refunds move `paymentStatus`, not the order's status, since A-078 |
| Refund dialog (ADM-09, B5) | The preview is the server's (`refunds/preview`), re-read as the inputs change (debounced on their JSON text); "Ask for this refund" is enabled only while the preview matches the inputs; one Idempotency-Key per payload. The online-refund notice shows only where online money is involved, and online refunds are read-only | O1: the admin never computes a refundable amount |
| Credit notes (ADM-50, B6) | "Credit note" is issue-or-show (one per refund, idempotent). A `CREDIT_NOTE_*` refusal stays on its refund and the button hides: asking again would only repeat it. Ask for the backend: `OrderDocumentDto.refundId`, so a credit note can be matched to its refund | the refusals say what to check; a document list cannot tell which refund a note belongs to |
| Payment settings (ADM-12, B7) | Under Orders, not System: order-taking rules used by the people who run orders. Only changed, applicable fields are sent; `SETTING_NOT_AVAILABLE` shows as the form's alert. Form kit: `EditorForm` passes `disabled` to react-hook-form only when read-only, because `disabled: false` re-enabled natively disabled fields | one save per intent; the OTP check must stay off until SMS works |
| Attention queue (ADM-10, B8) | Stock, order and event entries link to the order's overview; money entries to its Payments tab. "Run reconciliation" is confirmed but not typed: it is the worker's own sweep, run sooner. The report shows only what the run found or did. The dashboard tile is "Money and stock problems". Money check (L6 read narrowly, for the lead to overrule): the admin keeps its plain-words labels and "What to do" lines, because the server's `message` is a developer sentence, but every figure follows the server's `unit`, also for checks without words yet; the 11 Phase 3 checks have words | BC-41, BC-42; staff read the labels, the server decides the result and the unit |
| Seeded roles (observation) | `payment.cod.collect` is held by SUPER_ADMIN and ADMIN only: the seeded ORDER_MANAGER cannot record cash collected. Left as seeded; for the lead | a role decision for the backend's seed, not the admin |
| Shipment shape (ADM-18, push 1) | The admin shipment routes answer the backend's `shipmentService.toDto` (flat `weightGrams`, `packageCount`, `packagingType`, `courierName`, no `orderNumber`, no item or event ids), not the shared `ShipmentDto`. `readShipment()` (`src/features/orders/shipment-wire.ts`) reads either shape; without an order number the sheet offers "Open its order" and the list hides its Order column. Ask for the backend: answer `ShipmentDto` | the first real run of the COD proof crashed the sheet on real data |
| UX-43 spec (push 1) | `e2e-real/operations.spec.ts` expected the refunds list on the overview; since B3 it lives on the Payments tab, which the spec now opens | a stale assertion, not a regression |
| UX-49 (A1, L1) | Save order: attach (with the draft's role: the API demotes the old primary) → detach → asset patches → item patches → re-read and reorder by draft ids (`new:<mediaId>` resolved by the re-read). Undo is the removed card, dimmed, until Save. An upload reaches the library at once and joins the draft | one save per intent; nothing half-saved without saying which part failed |
| UX-47 (A2) | Column meta `collapse: 'xl' \| '2xl'` hides a column below that width and moves it into a per-row "Details of …" toggle (`aria-expanded`/`aria-controls`); the Products table collapses Category, Complete and Updated at 2xl. Class names come from literal maps (Tailwind) | price, stock and actions stay in view at 1366 px |
| UX-48 (A3) | Specifications open with "Required for <category>", then the category's groups; one answer from a few (select, swatches, yes/no) is a radio choice with Clear; TEXTAREA is a text area | the form asks what publishing needs first |
| UX-52 (A4) | Pickers show each record's state from its read; what the API refuses is listed but disabled with the reason: page blocks (publish gate: products not ACTIVE, switched-off collections, categories, FAQs), menu items (refused on save), library files not READY (product publish gate). Banner and FAQ targets, collection members and pricing pickers show the state but stay choosable: the API takes them. A stored target switched off since stays chosen, with a warning | no control the API cannot back, and no invented refusal |
| UX-55 (A5) | `TabNav` (`src/components/patterns/tab-nav.tsx`): the WAI-ARIA tabs pattern with manual activation (panels load data), on the page editor and the order, shipments and carts tabs. `ReorderList` and the block builder name every Move button after its item; two items with one name get their order among themselves | one tablist rule; buttons named alike told screen readers nothing |
| UX-61, UX-64 (A6, A7) | Ratings "4.5 out of 5"; store addresses keep address line 2; navigation opens on `MAIN` and lists menus in `NAVIGATION_MENU_KEYS` order. The enquiry drawer puts keys and codes in words; form-answer numbers stay as sent (years, pincodes); Closed is neutral (the API has no won/lost) | words, not codes |
| UX-65 (A8) | Figure tiles draw their (known) labels with placeholder values while loading; the top-abandoned panel always renders; the average cart is whole rupees via `formatINR`; cart issue levels Note / Warning / Stops checkout. `e2e/carts.spec.ts` holds CLS under 0.1 (pass 4: 0.47) | nothing below the figures moves |
| UX-67 (A9) | `delivery-model.ts`: "Free" never "₹0"; the per-item charge "for each item after the first", as the engine charges it; kg; "from 1 item"; "1 day", "3–7 days" | the words match what checkout charges |
| UX-68, UX-69 (A10) | `PRIORITY_WORDS` states each kind's priority from the backend: rules and automatic discounts all apply, lowest first; price lists, customer groups and the fallback zone highest wins; delivery rates lowest wins. The zone dialog no longer claims overlapping ranges follow priority (the backend takes the first range found). The price-rule dialog names its product and target, puts % after the number, says inclusive cut-offs, and shows the server's collision (conflicts read); the simulator's trace is grouped by line and engine step, reasons in words, collisions marked. The fake's traces use the engine's format | the server decides; the admin says what it does |
| UX-70, UX-73 (A11, A12) | A disabled customer-group choice always says why (could not load + Try again; no permission; loading). Every sheet opens on its title (`SheetContent` `onOpenAutoFocus`, title `tabIndex -1`); a sheet can opt out | no silent states; no tooltip over a sheet's actions |
| UX-78 (A13) | Insights read the synonym sets once (the API's largest page, 100) to offer Edit synonym; beyond that page the API's own conflict refusal stops a duplicate. Searches link to the catalog's search for the word (not logged as a customer search). A search box on synonyms needs the API (`q`, read by term): asked, not imitated | no unbounded reads, no client-side imitation |
| UX-83 (A14) | `useDocumentTitle()` names the record in the tab on order, product, collection and page screens and restores the page title unless the next page set its own. Customer tabs stay "Customer": browser history keeps titles, and (§17) nothing the browser keeps carries a customer's name or email | privacy over convenience, the same rule as recently viewed |
| U6 tooling (C3, `18b4166`) | `e2e-real/u6.spec.ts` (tag `@u6`, `playwright.u6.config.ts`, `npm run e2e:u6`) sweeps the screens against :7181 with fixture ids swapped for real ones, then compares the shape of every read the fake serves (`FakeApi.servedReads()`, `read()`) with the real answer into `.artifacts/fake-vs-real.json`; `e2e:real` leaves `@u6` out | the fake's shapes are proven against the real API, not assumed |
| UX-81 (`88aaae6`) | One `formatPercent` (`src/lib/format/percent.ts`): exact basis points, up to two decimals, everywhere | the same number never reads two ways |
| UX-44, UX-79 (`e7fdd91`, `61b960d`, `92c8a9b`) | The order header reads "Shipping: X · Placed …"; the media drawer "Where it is used"; the media grid uses `DataTablePagination` | one shape per idea |
| UX-74 (`ab72121`) | `formatDateTime` joins "IST" with a no-break space; a list declares the API's own default sort so its header shows it; `formatPhone` groups an Indian mobile without inventing a country code | the operator reads what the server does |
| UX-50 (`f618972`) | `WorkbenchIssue.fixLabel` ("Go to Pricing"); the media summary and the Publishing tab's media checklist leave out what a listed blocker already says | one problem, said once per panel, with where to fix it |
| UX-51 (`90a9f98`) | A product's first option comes from the primary category's resolved attributes (variant-defining there first, then the global ones: exactly what the API accepts); `MoneyField` takes a placeholder; the variant dialog's actions are sticky | no option the API refuses, none it accepts missing |
| UX-53, UX-59 (`337bfbf`, `126e9d8`) | `When` (`components/patterns/when.tsx`): the IST date first on every row, "how long ago" beneath it only while it is days. The category tree opens one level; a parent counts "linked directly" (UX-54 stays a backend ask). Announcements and banners show a place in line from the API's display order (`displayOrder`), banners only per placement; thumbnails asked | dates and orders read one way |
| UX-60 (`7f0fe77`) | FAQs filter the full list the API sends, and reordering pauses while filtered; `ReorderList` adds Move to the top / bottom above three items; help categories count their subtree; the delete warning follows the server's refusal order | long lists without one-step drudgery |
| UX-57 (`7822a5a`) | `startingConfig` starts a new block's required lists (from its publish schema) with one blank item; a single-choice media picker chooses on click; beside an image only its library description is offered, because the storefront reads it first (`resolve.ts`: image alt, then the block's) | fewer clicks, and no field that does not decide what customers get |
| UX-82 (`7c66efa`) | Verbs for every button; "Cancel" / "Keep the …" / "Done" / "Close" by what the dialog does; every empty state explains (ADMIN_COMPONENT_SYSTEM content rules) | the same words for the same act |
| Re-pin 2 (pass 5, `289c16f`) | Backend main moved to `07d3c2e` during the pass, so the push waits for a re-pin (Step 0.3). Adopted now, because the pinned shape needs it: A-129 `outbox` on Needs attention (reason word for word; topic, record, attempts, failed at, error; order on its overview; no retry, no "settled by the next check"), and the three `/admin/jobs` routes classified P10. Left for the final pass, each still working as built: zone-less entered dates meaning IST (`0493f94`; the admin keeps sending instants, still accepted), IST date-only list and report ranges (`ea03bcb`, `c2737cd`; instants still accepted), the job runner (ADM-35, ADM-52, retention purge), `SLUG_TAKEN` under the slug field (`41f2e66`, UX-58), validation and `VALUE_TOO_LONG` / `DUPLICATE_RESOURCE` words and the 503 wording (`d4b5daa`, `774208c`), stricter input limits as `maxLength` (`2a470a8`), the weekday condition label (`5f0a854`), the notification log's order number (`867b7cf`), session devices (`ab9ebcb`), roles (`81ba358`) | a re-pin adopts what its shapes break; behaviour the new backend still accepts waits for the pass that owns it |
| UX-85 (A15, L8, `6ce6fc1`) | Below `lg` (1024 px) every control is 44 px: `Button` sizes `h-11` / `size-11`, inputs, selects and tabs `h-11`, the tab nav `min-h-11`; a checkbox keeps its 16 px box inside a 44 px touch area (`after:size-11`). From `lg` the old density. `ReorderList` stacks its moves on a phone, offers Move to the top / bottom only from `lg`, and takes an inner list through `nested` (the row's full width on a phone, between the item's controls on a wide screen); a block's schedule window wraps between its dates only | one control size a thumb can hit, without losing the desktop's density; a three-level menu never squeezes its text |
| First full Playwright run of pass 5 (`f42073d`, `880c6ef`, `733ddb0`, `251caaf`) | UX-47: the product name is capped (a nowrap cell sets an auto-layout table's column width). UX-65: the CLS proof signs in like every spec. UX-44: the order's date has its own line. 18 baselines re-accepted, each compared by eye with its old image and named with the change that explains it | a proof that never ran is not a proof; a baseline is accepted only with its reason |
| e2e:real on pass 5 (`f0ef85c`) | The real specs adopt UX-50's and UX-68's words; the gallery drag starts with both cards in view (dragTo scrolls each end in turn, and a scroll between the press and the drop drags the image); storefront-sync's cleanup deletes its own product by id and reads the products list's rows as `data` | the real suite tests what the screens say now, and leaves the shared data as it found it |
| U6 (C3: `c0854a0`, `7b29a60`, `49f12f8`, `4a64f4c`, `6154dcf`) | The admin ships its icon (`src/app/icon.svg`). Where the API's answer differs from the shared types, the screens read both shapes in one place: shipments (`readShipment`) and delivery problems (`readNdr`: the parcel nested, the order by id when no number); a coupon's always-sent zero counts are left out; a category link is named from its nested attribute. The fake answers in the API's shapes (wire converters over a world kept in the shared DTOs, record stamps where the API sends them, the backend's own values). The check compares records keyed by data by their values, free-form JSON as an object, fields sent for some records when both send them, and fails on a different refusal | the fake taught the screens fields the API never sends; now a field the fake invents or lacks is a failing check, not a surprise on real data |

### Pass 6: backend Phases 4–5 for operators (from 9 Dec 2026)

The contract the admin was already pinned to (backend `07d3c2e`, Phases 4–5 Part A), then each
backend push of Phases 4–5 as it lands. The work runs in a git worktree under the lead's STACK/HEAVY
locks; the backend, the storefront and the lead's tools are only read. Nothing is deployed. The
checklist with every commit is CURRENT_STATE §11 "Pass 6".

| Item | Decision | Why |
| --- | --- | --- |
| Base | Branch `pass6` in the worktree `C:\Users\mansuri.268\cw-admin-pass6`, from origin/main `e34fbbf`; the main checkout only fast-forwards to what is pushed, then rebuilds its export | the backend session proves the pushed admin from the clean main checkout at each of its pushes |
| Lead decision L1 (pass 6) | Owner decision (2026-12-09): no cash on delivery. The shop takes online payment only and opens once Razorpay is live (backend Phase 9, then the integrations pass). Nothing more is built for COD: a contract row whose admin action concerns only COD is skipped and listed (`6406e17`: the COD confirmation template's label and `{{amountDue}}`). What is built stays, neither deleted nor hidden: COD collected, COD refunds with their UTR, the COD fields of Payment settings, the COD rows of Needs attention, and their tests; with COD off there are no COD orders, so those actions never appear. The local stack keeps COD on: the real-stack specs place COD orders through the public API until online payment exists, and calling an existing COD route to prepare test data is setup, not building | the owner's decision; deleting working, tested screens would be churn the integrations pass may undo |
| Lead decision L3 (pass 6): the job form | One hook, `useJob` (features/jobs), for every kind: `POST /admin/jobs` with CSRF and a new Idempotency-Key per click; the 202 is a queued job, never the outcome, and a 202 naming work already under way is shown as that job; `GET /admin/jobs/{id}` every 2 s while QUEUED or RUNNING (TanStack `refetchInterval`, so never in a hidden tab), stopping when it ends, on a read error, or when the screen closes; the handoff's words per state, a failure in the server's words, **Start it again** only after `JOB_TIMED_OUT` or `JOB_WORKER_LOST` (a rebuild: **Rebuild again** after any failure); once per job, its end refreshes what it changed. Each place keeps the id its start answered (in memory, by kind and record: an import's apply belongs to its `importJobId`), so leaving a screen never loses its job; after a reload it is found among the kind's QUEUED and RUNNING jobs (one page of each) by its options, so one import never shows another's. Placement: the rebuild on Search ? Index maintenance ("Rebuild queued"), the apply on Import & export (nothing attached again; `IMPORT_FILE_MISSING` offers **Check the file again**: the CSV input, its kind chosen), **Refresh all automatic collections** on the Collections list (the backend's "evaluate all", in the words the admin already used; the collections it could not refresh named and linked), **Run retention purge now** on System status (`system.setting.update`; a destructive confirmation, not typed: it deletes only what the hourly purge would; deleted per table, "More expired records remain; the hourly purge continues.", an incomplete purge's tables). **Background jobs** (`/system/jobs`, System group): newest first with `queuedAt`, kind (held kinds only, the API refuses others) and status filters, read every 5 s while a row is active; ADMIN_INFORMATION_ARCHITECTURE §4 records the place. `POST /search/reindex` (still mounted, the same job), and the deprecated `POST /catalog/import/jobs/{id}/commit` and `POST /collections/evaluate-all` are not called: `internal`. An import error with row 0 reads "Whole file" | the handoff's job form (§5); the work belongs where it is started, the list is the one place to follow it all; polling stays inside the request budget |
| Lead decision L5 (pass 6): India time | A day filter or a report range sends the days as picked, date-only `YYYY-MM-DD`, with `to` the last day wanted: the API keeps that whole day in India (A-082), so the admin never adds a day and never sends an instant or `T23:59:59` (the audit log and reports sent instants until now). A moment or a window edge typed in a `datetime-local` input is sent as typed, India wall-clock time with no zone, which the API reads as IST (`0493f94`); never converted to UTC (coupons, discount rules, price lists and rules, collections, banners, announcements, blocks, pages, testimonials, `featuredUntil`, a scheduled publish, the simulator's "Price as of"). A stored instant is shown in such an input in India time whatever the browser's zone. One value is not sent as typed: a block's config `endsAt` is stored as it is sent and its schema is `z.string().datetime()`, so it holds the instant the India time names (`instantFromDateTimeLocal`). The India-time functions are `shared/time.ts`'s, copied into `lib/format/datetime.ts` and held equal by a test under a New York zone: that module builds its zod schemas as it loads, and importing it would ship zod (about 13 KB) with every page that shows a date, the page editor over 260 KB (L11). A 422 for a day that does not exist reads "Pick a date that exists." (query: the admin sends only days there), for a date and time "Pick a date and time that exist." (body), under its field in forms; the report cap keeps "A report may cover at most 366 days.", also for the API's own refusal. Document dates show as printed, "Dated DD/MM/YYYY" (`formatIstDate`); per-day tables say "Day (India time)"; the weekday condition reads "Day of the week (India time)". NDR `reattemptDate` is not changed: the API still reads it with `Date` (an ask for the lead) | the backend's S4 rule; the brief's L5 |
| Lead decision L4 (pass 6): refusals in place | One mechanism in the form layer (`lib/validation/server-errors.ts`), never per screen: a refusal that names a field (`details.field` on any status, or a 422 issue's `path`) shows under it and takes focus; one that names none, or a field the form does not show, shows at the top; what was typed is kept, a 503 too. The words come from the answer: A-195's limits ("This is too long: at most 191 characters."), the record's words for SLUG_TAKEN (page, store, article), VALUE_TOO_LONG "This is too long.", DUPLICATE_RESOURCE "This value is already used by another record.", the 503 "The service is briefly unavailable. Try again in a moment." (title "Service unavailable"), the body codes' staff sentence; otherwise the code's words, else the API's. The two change-password forms lose their own INVALID_CREDENTIALS handling and the `password`→`newPassword` alias: c2ec7b5 names `currentPassword` and `newPassword`. A list in the request is read against the request (`refusedRow`): a refund line refused as `lines.N.qty` (b6a8017), a shipment line (`items.N.qty`), a relation, a collection member, a variant matrix attribute show on their row. Screens that are not one form use `splitRefusal` with `FieldRefusal` / `refusedControl` / `useRefusalFocus` (a small module without React Hook Form). Exception: the block dialog's generated config editor lists its own checks at the top by label path, so the API's `config.<path>` refusals join that list in the same words. `maxLength` and the form schemas' `max` come from `src/config/limits/<module>.ts`, generated from `shared` by `npm run limits:gen` and held by a test (a union takes the limit its options agree on): EditorForm `limits`, `FormLimits` outside it, the table for a plain input. Left typed: list counts, format patterns (pincode, UTR), the path check (no limit in `shared`) and the saved-filter name (kept in the browser). Typed limits had drifted from the schemas: manufacturing note 2000 → 255, coupon terms 4000 → 1000, media ids 40 → 64, pincode state 120 → 64, search words 100 → 120 | the backend now names the field and the limit in the answer (c2ec7b5, 41f2e66, 87d80ed, 0ea0960, b5bd676, b6a8017, d4b5daa), so a screen that guessed placed a refusal at the top or nowhere; limits typed into the admin drifted (2a470a8) |
| A7 (pass 6): after a save (A-129) | "Saved. The storefront shows the change within a few seconds." (`STOREFRONT_SOON`, lib/notify) after every save of a customer group (and its members), price list (and its prices), tier, a category move, and a brand, attribute (and its values), price (a product's pricing, a price rule) or category change (editor, activation, restore, its attributes): the worker may deliver what follows these, and the admin cannot count the products a save reaches, so they always say it; a specific word ("Now at …", "3 customers added.") stays as the description. Variant saves are not among the kinds named and keep their words. Real-stack reads of the storefront right after a save ask again for up to 15 s (`settled`, storefront-sync; the category banner, the published product, its gallery and price, a collection). Empty operational lists say how long records are kept, as the handoff names it: notifications 365 days, searches 180 days, imports, rebuilds and jobs 90 days after they finish | the backend's outbox delivers after the response (cd934bc, a6510df, 1d5ac47); retention-purge removes old records hourly (ed85169) |
| A9 (pass 6): headroom (L11) | Every page stays at least 20 KB under the 280 KB budget, so at most 260 KB, and `scripts/bundle-report.mjs` enforces it: a page over 260 KB fails `bundle:report` (so `verify`) as one over 280 does. The two pages at the line imported the Sheet statically for a panel that opens only when a row is picked; each panel moved whole into a lazy chunk (`price-list-sheet.tsx`, `customer-group-sheet.tsx`: the same sheet, title, description and contents, closed the same way), so the Radix dialog, its scroll-lock sidecar and the panel load when a list or a group is opened. Measured on the A8 build and after: `/pricing/price-lists` 260.9 → 247.5 KB, `/pricing/customer-groups` 258.6 → 245.3 KB (the brief's 259.8 and 257.8 KB before A4–A8); the largest page is now `/catalog/collections` at 253.4 KB. The gate failed on the old screens ("/pricing/price-lists 260.9 KB"). Every new screen, dialog and sheet stays a `next/dynamic` chunk | the room Part F's pricing work needs; a line only read off the table drifts (pass 5 ended with price lists 1.8 KB from it, and A4–A8 crossed it) |
| A11 (pass 6): the storefront's colours and block advice | The announcement bar's and the banners' colours offer the storefront's five background-and-text pairs (its HOME_CMS_RECIPE §5, design direction A) as one-click presets, named as the recipe names them, in one constant (`COLOUR_PAIRS`, content/dialogs/colour-presets.tsx) that changes only if the owner picks another direction; a preset sets both fields, any hex can still be typed, and the pressed preset is the one both fields match. The block dialog shows the recipe's advice for its type in a line or two (`BLOCK_GUIDANCE`): how many items it wants, the icon rule (every item or none), when to use `band-dark` (the workshop story only: one dark band per page). A record dialog drops its bottom padding when it holds a form's sticky footer, so a form long enough to scroll no longer shows through below the buttons | the storefront's 14C asks (V22, D106); presets keep a shop that is one shop |
| D1 (pass 6): sign-in blocks (ADM-45, A-020) | A failed sign-in never locks an account (backend c5fc753): after five failures one browser or network waits 1, 2, 4… up to 15 minutes while every other device signs in as usual. The sign-in page shows 429 SIGN_IN_COOLDOWN as "Too many attempts from this device. Please try again in N minutes, or ask a super admin to clear it." and keeps the form; the 401 ACCOUNT_LOCKED rule, its unlock-time hint and the session's 'locked' end are gone. An admin user's sheet (Details) and a customer's page show "Sign-in blocks": each browser or network, its failures, until when it waits, or "Sign-in blocks are forgotten after 24 hours without a failure." A SUPER_ADMIN gets "Clear sign-in blocks" there and on a Needs attention sign-in entry (the API checks the role: the registry says SESSION, the matrix lists the role guard), then "Sign-in blocks cleared: {cleared}. They can try again now." Needs attention gains the groups Sign-ins (each linked to its account) and One-time codes, with the server's reason. The customer's `lockedUntil` now reads "A device waits until" (77be6e0: one device's cooldown, never the account's). Both sections load lazily | the backend's lead decision D5; a lockout punished the owner for a stranger's guesses |
| A10 (pass 6): Part A's proofs | The fake API serves Part A's reads in the API's shapes, checked against the backend at the pin: jobs (`POST /admin/jobs` answering 202 with the queued job, `GET /admin/jobs/{id}` moving one step per read, the list), sessions (`deviceLabel`; `createdAt` the sign-in, `lastUsedAt` the latest renewal), roles (`adminCount`), notification logs (`orderNumber` and `subject`, added where the route answers) and media kinds. A PDF or a video is READY at once with no sizes, no duration and no renditions (`0272fea`; the backend never writes `durationSec`); the fixture's two videos had sizes and a duration, one PROCESSING, and now follow it. The visual baselines cover the screens Part A changed: background jobs, roles, the account (the whole page, for its sessions), the notification log and index maintenance joined (19 screens, 38 images); media was re-accepted after looking (A6's file and video icons and the upload sentence; the header's "Manage folders", UX-82, had stayed under the 1 % tolerance). Looking found three things, fixed: an order number broken at its hyphen (UX-86), a session line starting with "·" on a phone (UX-87), and a rebuild card that did not say what it rebuilds (UX-88: `JobProgress` takes a `subject`, `jobSubject`'s words). Counted workflow "Rebuild the search index as a job": 3 steps, the one `POST /admin/jobs` with its Idempotency-Key, never `/search/reindex`. The coverage document and the capability matrix with its permission matrix regenerate unchanged. Left as it was, for the lead: the fake's notification log shows readable recipients and worded skip reasons, where the API masks a recipient when it writes it (`ra***@example.com`) and logs a skip with no recipient and its own reason ("no active template"); older than Part A | the brief's A10; a baseline is only a proof once someone has looked at it |
| UX-89 (pass 6): what a rebuild changed | The API counts a rebuild's `total` and `processed` for products only (backend `reindexAll`): a rebuild of the brands, categories, collections, pages or help articles answers 0 of 0, and "Everything" counts its products while checking every kind. Its `written` is the entries that changed: the SQL search driver rewrites no entry whose checksum is unchanged (`sql.search.driver` `indexMany`). The admin says what such a rebuild changed ("6 search entries updated", or "Already up to date") on its card, in Background jobs and in the recent rebuilds list, shows "Indexing" rather than "Indexing 0 of 0" while it runs, and where the API counts it says they are products ("64 of 64 products indexed"; a Products row keeps "41 of 64"). The fake counts as the API does (the system world's counts per kind, `SEARCH_COUNTS`; one seeded rebuild changed nothing). Ask for the lead: count every kind, or say in the shared type that the counts are products only (reindex-counts-non-product) | found by Push A's real-stack runs of the job form (C1): "Brands 0 of 0", then, with the first wording, "0 indexed" for brands that were simply current; a figure that says nothing happened when the work was done misleads (P1) |
| L6 (pass 6): `allowedActions` | Every order and parcel action shows only while its `allowedActions` lists it (Change status, Ship items, Cancel order, Refund, Record cash collected, Issue invoice; Update status, Add tracking number, Cancel shipment), and each status dialog offers only CHANGE_STATUS's `toStatuses`. The routes' refusals stay handled (INVALID_ORDER_TRANSITION, STATUS_REQUIRES_ACTION, ORDER_FOLLOWS_PARCELS with a link to its parcel), because a change in between still answers with the route's code. A blocked cancel says why without a disabled button. The fake computes `allowedActions` with the backend's rules (order.service `allowedActions`, `settableNow`; `shipmentAllowedActions`; `ndrAllowedActions`), ported with their tables | the server decides (O1); a control the API would refuse is not offered |
| c8ce192 (pass 6): rebuild counts | Backend G3 counts a rebuild's entries of every type, so the job form says "{processed} of {total} search entries indexed", what was removed and failed, and the counts per type; UX-89's products-only words and its "written when total is 0" fallback are retired (L12) | the API's counts now mean what they say |
