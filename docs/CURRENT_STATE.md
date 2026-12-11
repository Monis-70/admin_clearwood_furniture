# ClearWood Admin — Current State (master completion, 27 Sep 2026; updated 30 Nov 2026)

Verified against the actual heads, not earlier reports. Generated detail lives in
[ADMIN_CAPABILITY_MATRIX.md](ADMIN_CAPABILITY_MATRIX.md) (every route by class, permission matrix,
every admin mutation, missing backend capabilities) and [ADMIN_API_COVERAGE.md](ADMIN_API_COVERAGE.md)
(every admin route with purpose, screen and action). Both are regenerated from pinned sources and
checked by `npm run verify`. Decisions: [ADMIN_ARCHITECTURE.md §21](ADMIN_ARCHITECTURE.md) (pre-final
closure) and §22 (this pass).

## 1. Repository state

| | State |
| --- | --- |
| Backend (`clearwood-backend-repo`) | `main` at `e37609f` (clean, same as `origin/main`): resolved category attributes and the `INVALID_CATEGORY_ATTRIBUTES` refusal, `linkUrlSchema` (tel:/mailto:), list-valued `site.usp_lines`, newest-first ties for banners and announcements, best-seller tie order, storefront cache revalidation. The admin runs against it: the real-backend specs passed on it on 30 Nov |
| Admin (this repository) | `main` at `a2a4f02` on `origin` = `github.com/Monis-70/admin_clearwood_furniture`; the e37609f alignment (§10) is in the working tree, not committed |
| Pinned contracts | `contracts/manifest.json`: backend `e37609f`, 438 routes (319 admin); `contracts:check` green |
| Deployment | none yet. Plan: [ADMIN_DEPLOYMENT_PLAN.md](ADMIN_DEPLOYMENT_PLAN.md) (static export behind nginx) |

## 2. Gates and exact test counts (final run of this pass)

| Gate | Result |
| --- | --- |
| `npm run verify` (contracts, coverage, both generated docs, typecheck, lint, format, unit/component tests, build, bundle budgets) | green |
| Unit and component tests (Vitest, MSW, axe) | **425 passed** in 66 files (30 Nov) |
| Browser, fake API (`npx playwright test`) | **14 passed** (30 Nov) |
| Browser, real local API (`npx playwright test -c playwright.real.config.ts`, desktop + mobile, axe) | **79 passed** in 12 files (30 Nov, backend `e37609f`) |
| Browser, real 429 (`npm run e2e:ratelimit`) | **1 passed** |
| Backend suite (`stack.ps1 backend-test`, Redis tests enabled) | **1157 tests in 81 files: 1152 passed, 5 skipped, 0 failed** (78 files passed, 3 opt-in files skipped) |
| Backend static gates | unchanged since `c553f92` (green in the pre-final closure) |

## 3. Route and UI coverage (generated from the repository)

| Class | Admin routes | Other routes | Total |
| --- | ---: | ---: | ---: |
| UI required: built (wired and used by a screen) | 283 | 6 | 289 |
| UI required: not wired yet | **0** | **0** | **0** |
| On hold (payments 15, refunds 6, returns 7, courier 3, e-mail 4) | 35 | 0 | 35 |
| Internal / system (`POST /media/presign`) | 1 | 0 | 1 |
| Not applicable to the admin (storefront and customer API) | 0 | 113 | 113 |
| **Total** | **319** | **119** | **438** |
| Missing backend capability (no route; must not be imitated) | 6 capabilities | | |

Implemented through phase P9. Admin routes by phase: P0 5, P1 16, P2 107, P3 3, P5 46, P6 12, P7 65,
P8 10, P9 19, on hold 35, internal 1. The 6 non-admin routes the admin calls: version, health,
readiness, the product gallery customers see, storefront search ("Try a search" on Synonyms) and the
storefront resolver ("Check an address" on product and category redirect panels).

OpenAPI: 172 of 438 routes are not described by the backend's OpenAPI document (a ratchet list that
may only shrink); 142 of them are admin routes and 139 of those are used here. The admin's contract is
the pinned route inventory plus the vendored shared types, so this is documentation debt, not drift.

## 4. What an authorised admin controls

| Area | Screens | Notes |
| --- | --- | --- |
| Catalogue | products (all tabs, bulk actions, related products), merchandising, variants, inventory, categories, collections, attributes, brands, tax classes, import/export, catalog settings | publish blockers come from the API |
| Pricing | price rules, tier prices, price lists, discount rules, coupons, customer groups, delivery charges, pricing settings, explain price, simulator | the client never computes a price or GST |
| Media | library, upload queue, product gallery | minimum image size enforced by the API |
| Search | insights, synonyms (with a live storefront try), index jobs and rebuilds, popularity, per-product search document | reindex runs in the request (C6) |
| Content | pages with a generated block builder, banners, announcements, FAQs, help centre, testimonials, stores, navigation, site settings, sitemap | publish blockers from `422 PAGE_NOT_PUBLISHABLE` |
| Enquiries | list, detail, status, assignment, internal note (versioned) | E1 |
| Customers | directory (search, status filter), customer page (contact, consent, last status change, orders, live cart), block and unblock with a reason | AG-1 (ADM-38) |
| Carts | stats, carts, a customer's cart, wishlists, clean-up | |
| Orders | list, view, status (server-allowed steps), cancel (typed confirmation), manual shipments, AWB, invoice, documents, money check, shipments + NDR, notification log, reports (CSV) | E2 |
| System | admin users, roles and permissions, audit log, entity history on records, status and integrations, maintenance (storage report, collection re-evaluation), own account | |
| Dashboard | work queues: orders to prepare, delivery problems, new enquiries, low stock, not published yet, missing images, missing information, recent admin activity | links to the filtered lists |

## 5. Risk register

Status values: FIXED · STILL OPEN · INTENTIONALLY ACCEPTED · OUT OF SCOPE · NEEDS PRODUCT DECISION.

| # | Risk | Status | Evidence / reason |
| --- | --- | --- | --- |
| F1–F8, F10–F13, F14, M1–M3, R1–R6, G1, G2 | Earlier findings | FIXED | see ADMIN_ARCHITECTURE §12 and §21 |
| F9 | No admin customer directory or search | FIXED | AG-1 (backend `fc5f5e2`); the Customers screen (ADM-38). Per-customer addresses, groups, wishlist and status history are asks (no API) |
| F14-db | Databases seeded before `127dd5d` keep the old category links, so those products stay blocked | NEEDS PRODUCT DECISION | fix in the admin (link attributes on the categories) or a reviewed one-off data migration |
| M4–M8, S1, T1 | Accepted media, import and E2E behaviours | INTENTIONALLY ACCEPTED | unchanged from the pre-final closure |
| S2 | Three permission codes have no endpoint (`order.customer.export`, `lead.enquiry.export`, `system.audit.export`); `order.customer.block` guards the customer status route since AG-1 | NEEDS PRODUCT DECISION | roles may hold them; no UI is built for them |
| S3 | OpenAPI debt (172 routes) | OUT OF SCOPE | backend ratchet |
| B1 | Bundle budget broken since P5 (all routes and icons on every page) | FIXED | per-domain route modules, lazy icons and dialogs; every page within 280 KB, largest 278.1 KB (`/content/pages`). Headroom is small; the gate fails the build on growth |
| E1 | Business enquiries have no quote, no discussion history and no link to the resulting order | NEEDS PRODUCT DECISION | missing backend capabilities; flow today: enquiry → assign → status + one note → customer orders on the storefront |
| E2 | Orders console is built while payments, refunds and courier are on hold: a paid order's cancel creates a `REQUESTED` refund nobody can process in the admin; NDR re-attempt and return need the courier | NEEDS PRODUCT DECISION | go-live sign-off for orders; the screens show the on-hold notice and never call an on-hold route |
| C1 | Deleting an FAQ group keeps its questions, ungrouped | INTENTIONALLY ACCEPTED | backend behaviour; the confirmation states the count and the "Not grouped" filter lists them |
| C2 | A help category with articles and a navigation item with children cannot be deleted | INTENTIONALLY ACCEPTED | `409 HELP_CATEGORY_HAS_ARTICLES` / `NAVIGATION_HAS_CHILDREN`, shown as written |
| C3 | `site.usp_lines` is stored as JSON but `PUT /content/settings` accepts scalars only | FIXED | the API accepts lists since `07dadb5`; Site settings edits the lines as a list (1–20, each 1–200 characters) |
| C11 | Products saved before `bc3c7a2` can hold specifications for attributes their primary category does not resolve | INTENTIONALLY ACCEPTED | listed under "Not used by &lt;category&gt;" on the Specifications tab until an admin removes them; never dropped silently; saving them is a 422 shown in place |
| C12 | Storefront freshness: without `STOREFRONT_REVALIDATE_URL`/`_SECRET` the storefront shows a change only when its own cache expires (1–5 minutes) | INTENTIONALLY ACCEPTED | copy says "within seconds (at most a few minutes)"; the local stack sets both when the storefront's `.env.local` has a secret |
| C4 | Unversioned writes: navigation items and reorders, product relations `PUT`, tier price `PATCH`, a manual collection's membership `PUT` (last write wins) | STILL OPEN (backend, low) | the admin cannot add a version the API does not check; the collection tab reads the membership again right before each add or remove, so only a change landing in that same moment can be lost |
| C5 | Not audited by the backend: synonym changes, reindex, popularity recompute, delivery zone/rate/pincode operations, customer-group member changes | STILL OPEN (backend) | every other admin mutation is audited |
| C6 | Search reindex runs inside the request | INTENTIONALLY ACCEPTED | long timeout in the admin; fine at the measured catalogue size |
| C7 | Pincode ranges can be created but not listed or deleted | STILL OPEN (backend) | no route |
| C8 | `GET /pricing/settings` does not return `shippingTaxClassCode` | STILL OPEN (backend) | the form cannot show the current value |
| C9 | Cart clean-up has no dry run | INTENTIONALLY ACCEPTED | explicit acknowledgement required |
| C10 | "Try a search" is logged as a customer search; checking an old address counts one visit | INTENTIONALLY ACCEPTED | stated beside both tools; runs only on an explicit click |
| O1 | The order and shipment state machines live only in the backend | INTENTIONALLY ACCEPTED | the admin offers every status and shows the server's `details.allowed` on refusal |
| D1 | Production values (origins, cookies, storage/CDN, trust proxy) | OUT OF SCOPE | no deployment in this phase |

## 6. Remaining items

| Class | Items |
| --- | --- |
| BLOCKER | none |
| PRODUCT DECISION | E1 enquiry quote/history/order link; E2 orders go-live while payments, refunds and courier are on hold; admin-created orders (missing capability); S2 permissions without endpoints; F14-db for databases seeded earlier |
| OPTIONAL (backend hardening) | C4, C5, C7, C8; background reindex (C6); presigned uploads; OpenAPI debt (S3) |
| OUT OF SCOPE | the 35 on-hold integration routes; deployment and production configuration (D1); review and push of the three backend commits by the owner |

## 7. Security and data integrity of admin mutations

211 admin mutations (every one listed in ADMIN_CAPABILITY_MATRIX §5):

- CSRF: 207; the 4 without are the public sign-in, refresh and password-reset pair.
- Permission: 201 guarded on the route, 2 checked in the controller (imports, S1), 8 act on the
  caller's own session. The registry's access for every wired route is checked against the backend
  guard by `coverage:check` (an optional-customer storefront route counts as public: the admin holds
  no customer session).
- Versioned updates: 25 (stale version → conflict dialog). Idempotency-Key: 18, one key per logical
  attempt. Rate limited: 16.
- Destructive and financial actions need confirmation; irreversible ones need typing (order cancel)
  or an acknowledgement (clean-ups). No on-hold route is callable. No `dangerouslySetInnerHTML`,
  `innerHTML` or `eval`; no token in script-readable storage.

## 8. Performance

- Shared JS 197.8 KB gzip; every page ≤ 280 KB, largest `/content/pages` 279.3 KB,
  `/catalog/products` 277.8 KB, `/catalog/categories` 277.8 KB, `/content/banners` 276.9 KB. Headroom
  on `/content/pages` is 0.7 KB: this pass adds only a sentence of copy to that route.
- Lists are paginated by the API; dialogs, sheets, editors and forms are lazy chunks; list screens
  do not load zod.
- Backend scale baseline (3000 products) unchanged from the pre-final closure.

## 9. Verdict

**READY FOR FINAL ADMIN RELEASE**, on the local heads above: every admin route that is not on hold or
internal is controllable from a screen, every gate is green with the counts in §2, and no BLOCKER
remains. The PRODUCT DECISION items in §6 limit what the business can do (orders go-live, enquiry
quotes, customer directory), not what the admin exposes of the backend. Nothing is deployed or pushed.

## 10. Backend e37609f alignment (30 Nov 2026)

| Area | What the admin does now |
| --- | --- |
| Contracts | synced to `e37609f`; new route `GET /admin/catalog/categories/{id}/attributes/resolved` wired (`catalog.attribute.read`) |
| Product › Specifications | offers only the attributes the primary category resolves (own + parents', "From &lt;parent&gt;"); required / variant-option badges from the `*ForCategory` flags; values outside the set are listed under "Not used by &lt;category&gt;" with Remove; no primary category = read-only; an empty set links to the category's Attributes panel; `422 INVALID_CATEGORY_ATTRIBUTES` is shown in place with the named attributes highlighted, and the set is fetched again |
| Category › Attributes | copy states the restriction; linking/unlinking refreshes the allowed set of the category and every category below it; `?tab=attributes` opens the panel |
| Site settings | selling-point lines edited as a list (add, remove, reorder; 1\u201320 lines of 1\u2013200 characters), saved as `{ "site.usp_lines": string[] }`, server 422 shown on the line |
| Links | navigation `url`, banner `ctaUrl`, announcement `linkUrl` accept `tel:`/`mailto:` exactly as `linkUrlSchema` (a test checks the copy against the contract); "Open in a new tab" is off and disabled for them |
| Copy | storefront freshness ("within seconds (at most a few minutes)"), best-seller ordering, banner/announcement order ties |
| Announcements | "Showing now: desktop / mobile" computed the way the API picks the bar |
| Pickers | store photos and testimonial images: thumbnails, reorder, upload or library; FAQ products: search by name/SKU; FAQ categories: tree checklist; testimonial product: search. Request bodies stay id arrays; no bare ids are shown |
| Images | category icon/banner/phone banner and CMS block images show a thumbnail and an "Image description (alt text)" input (`PATCH /admin/media/{id}`, `media.asset.update`), with a warning while it is empty |
| Local stack | `STOREFRONT_REVALIDATE_URL`/`_SECRET` set from the storefront's `.env.local` when it defines `CLEARWOOD_REVALIDATE_SECRET` (never printed) |

Real-backend checks for this pass: `e2e-real/backend-alignment.spec.ts` (Specifications resolved
list and 422 handling, selling-point lines read back from `GET /api/v1/settings/public`, a `tel:`
menu item).

## 11. Interim pass before backend Phase 8 (6 Dec 2026)

Sections 1–10 describe the 30 Nov state. Where this pass changed a fact, the row below supersedes
it; the final pass (after backend Phase 8) regenerates the whole document (ADM-06). Decisions:
[ADMIN_ARCHITECTURE.md §23](ADMIN_ARCHITECTURE.md). The shared local stack was not used, so the
real-backend suites (`e2e:real`, `e2e:ratelimit`) were not run in this pass.

| Item | What changed |
| --- | --- |
| ADM-01 | Contracts pinned to backend `main` `dcd74fa` (interim; re-pinned after Phase 8): 438 routes (319 admin), OpenAPI debt 171 |
| ADM-04 | Words for `IDEMPOTENCY_IN_PROGRESS`, `RETURN_ALREADY_COMPLETING`, `REFUND_LINE_EXCEEDED`, `ORDER_CHANGED`, `CAPABILITY_OFF` |
| ADM-11 | Return status registry with `COMPLETING` → "Completing…" (no screen shows returns yet: on hold) |
| ADM-17 | Money check in plain words: every check named, rupees or counts as appropriate, "What to do" on failures; unknown names fall back to the raw name |
| ADM-18 | Cash on delivery per parcel on the Shipping tab and the shipment sheet, from a successful fresh read only (a failed read says so and offers a retry); words by parcel state (to collect, nothing to collect, was due on delivery, not collected while returning); shipments are re-read after create, cancel and tracking number |
| ADM-10 | `GET /admin/payments/attention` taken off hold (lead decision): read-only **Needs attention** screen and dashboard tile. Routes: 284 admin routes wired; on hold 34 (payments 15, refunds 5, returns 7, courier 3, e-mail 4); internal 1 |
| ADM-54 | `/content/pages` 275.3 KB (was 279.6 KB, 4.7 KB headroom); `/content/pages/edit` 266.8 KB; shared JS 198.0 KB. Largest pages now `/catalog/products` 278.1 KB and `/catalog/categories` 278.0 KB |
| ADM-02 | The specifications real-stack test follows backend `524633b` (a stored value stays editable after its attribute is unlinked; adding a new unlinked one is a 422). Committed, **not run**: it needs the shared local stack (final pass). C11 now reads: stored values outside the category save, but block publishing; a new one is refused (the tab's copy says so) |

Gates of this pass (6 Dec 2026): `npm run verify` green (contracts against `dcd74fa`, coverage, both
generated docs, typecheck, lint, format, **436 unit and component tests in 66 files**, build,
bundle budgets); `npx playwright test` (fake API) **16 passed** (14 before this pass, plus Needs
attention on desktop and phone with axe including colour contrast); `contracts:check --
--against-backend` green. Not run (shared local stack in use by another agent): `npm run e2e:real`,
`npm run e2e:ratelimit`.

### Pass 2: backend Phase 2 adopted (6 Dec 2026)

Supersedes the rows above where they differ. Decisions: ADMIN_ARCHITECTURE §23 "Pass 2". The local
stack belonged to the storefront's 12B session, so no real-backend suite ran.

| Item | What changed |
| --- | --- |
| ADM-01 | Contracts pinned to backend `main` `a143814` (Phases 0–2; still interim): 446 routes (323 admin); the four new admin routes classified, wired by ADM-25 and ADM-38 |
| `c3e6775` | Admin credential bodies carry only their schema's keys (tests assert the exact bodies); both fakes refuse unknown keys with 422 like the API |
| `ff8e180` | "Check an address": a malformed path reads 'Customers get "page not found" (404).'; a pasted full address is checked by its path |
| `29227b1` | Order documents: nothing read the four removed fields (typecheck); downloads stay on the document number (tested) |
| `0904305` | Sitemap card: counts are live pages only; its words ("Listed: …") already fit, no change |
| ADM-07 | "Cancel order" follows `order.cancellable` (disabled with the reason in words when false); the order lists its stock holds, a cancelled sale as "Returned to stock (order cancelled)". Real-stack proof: final pass |
| ADM-08 | Interim guard: "Change status" offers fulfilment steps only (no Cancelled, Expired, Payment failed, Refunded, Partly refunded) until backend A-030 is on `main`; O1 now reads: order statuses are a guarded subset, shipment statuses are all offered |
| ADM-25 | Collection Products tab reads the collection's own order (`GET …/products`). Manual: drag or move buttons, **Save this order** sends only changed positions; add and remove keep places (new ones at the end) and are built on a fresh read of the members (the whole-list `PUT` would drop a product added elsewhere); re-read after every write; read whole up to 1,000, editing off beyond. Automatic: read-only, paged. Bulk "Add to a collection" marks collection caches out of date. Storefront proof: final pass |
| ADM-38 | **Customers** (`/customers`, `/customers/view?id=`): search, status filter and the handoff's columns and status words; a closed account reads "Closed account" with no contact; the page links "Orders" (orders list filtered by `customerId`) and opens the live cart on demand; Block… / Unblock… with a required reason and the version the dialog opened with (a re-read while it is open cannot flip the action), re-read after each change, both 409s in the handoff's words. F9 closed. Asks: per-customer addresses, groups, wishlist, status history. Storefront proof (sign-in refused, then allowed): final pass |
| ADM-55 | Site & SEO settings: **Assisted-order enquiry form** and **Typical delivery time** ("From (days)", "To (days)"); emptying sends `null` (removes the setting); the shared schemas check both first and their messages are shown as written; server refusals now land on the field they name. Storefront proof: final pass |
| ADM-56 | `local-stack/compose.yaml`: Redis `--maxmemory-policy noeviction`, as production (A-176). Committed, **not applied**: it takes effect at the next `stack.ps1 up` that recreates Redis (which empties the local cache), when no other session uses the stack |

Gates of Pass 2 (6 Dec 2026, code at `76d2b9a`): `npm run verify` green (contracts against
`a143814`: 29 shared files, 446 routes, 323 admin, all classified, 288 wired and none left at `P10`; coverage;
both generated docs; typecheck; lint; format; **465 unit and component tests in 69 files**; build;
bundle budgets); `npx playwright test` (fake API) **23 passed** (19 desktop, 4 phone; axe with colour
contrast on every new screen), run with one worker because other sessions held the CPU at 100%: in
parallel runs the cold-start dashboard axe test (unchanged by this pass) ran out of its 30 s during
browser teardown, and passes alone in 16–18 s; `contracts:check -- --against-backend` green (matches
the backend working tree at `a143814`). Not run (shared local stack): `npm run e2e:real`,
`npm run e2e:ratelimit`. Every new test was checked to fail without its change.

Bundle sizes (first-load JS, gzip; budget 280 KB): `/customers` 272.5 KB, `/customers/view` 257.7 KB,
`/catalog/collections/edit` 262.6 KB, `/content/site-settings` 250.9 KB, `/orders` 277.8 KB (it gained
the one-customer notice; 2.2 KB headroom), `/orders/view` 265.2 KB, `/orders/attention` 259.0 KB,
`/content/pages` 275.3 KB, `/content/pages/edit` 266.2 KB; largest `/catalog/products` 278.2 KB;
shared by every page 198.0 KB.

Asks for the lead (backend register): a customer's addresses, group membership, wishlist and status
history have no per-customer read (AG-1 follow-up); the membership `PUT` of a manual collection has no
version (C4); the attention queue has no shared DTO and its order link goes by number; the ledger
money-check row has no unit; "Run reconciliation" (handoff `5b2b8de`) waits for backend Phase 3.

The final pass still has to: re-pin after backend Phase 8; run `e2e:real` (with the ADM-02
specifications test) and `e2e:ratelimit`; prove against the real stack that a cancelled one-unit order
is on sale again (ADM-07), that a blocked customer cannot sign in to the storefront and can again
once unblocked (ADM-38), that a manual collection's new order shows on the storefront (ADM-25) and
that the public settings carry the assisted-order form and the typical delivery time (ADM-55); apply
ADM-56 at its first `stack.ps1 up`; word A-030's error code and re-check the ADM-08 guard; and settle
every BLOCKED and DECISION item of the catalogue.

### Pass 3: real stack, alignment proofs and bundle headroom (6–7 Dec 2026)

Supersedes the rows above where they differ. Decisions: ADMIN_ARCHITECTURE §23 "Pass 3". The first
pass with the shared local stack, run after the storefront's 12B finished. 12B's API on `:7181`
(backend `a143814`, clean, dev outbox on) was used as found, neither started nor stopped;
`e2e:ratelimit` started and stopped its own on `:7185`. Contracts stay pinned to `a143814` (interim).

| Item | What changed |
| --- | --- |
| ADM-58 | `stack.ps1 backend -DevOutbox -SsrToken` (dev outbox; the storefront's SSR token, never printed); `stack.ps1 status` names the API on `:7181` and `:7185` (checkout, commit, clean or not, dev outbox on/off) and the live Redis policy. `Get-BackendEnv` unchanged (same 172 keys) |
| ADM-56 | Applied live with `CONFIG SET` (1.75 MB of 128 MB in use): `allkeys-lru` → `noeviction`, no restart. A restart would bring the old policy back until `stack.ps1 up` recreates Redis; `status` shows it |
| ADM-02 | The specifications test ran on the real stack for the first time and passed (baseline and final run) |
| ADM-07 | Proven on the real stack: a cancelled one-unit COD order puts the unit back on sale in the public read (0.1 s) and on the storefront's product page (out of stock 3.2 s after the sale, in stock 1.9 s after the cancel) |
| ADM-38 | Proven: once blocked, sign-in 403 `ACCOUNT_DISABLED`, the earlier session 401 `ACCOUNT_DISABLED`, its refresh 401 `TOKEN_INVALID`, and the storefront's sign-in page refuses; unblocked, sign-in works again, on the storefront page too |
| ADM-55 | Proven: the public settings carry the assisted-order form and the typical delivery time at once after saving and drop both when cleared |
| ADM-25 | Proven: a manual collection's new order (by drag, then by "Move … down") is the public order within 0.1 s and the storefront page's order within 4 s |
| ADM-57 | The dropdown menu (behind a same-API facade) and the tooltip's positioned bubble load on first use: every page that was at or above 270 KB lost 20.5–31.1 KB; the largest page is 256.4 KB (was 278.2). A press made while the code is still on its way can be taken back (Escape, a press or focus elsewhere), as on an open menu. The fake-API axe audits wait for enter animations first |

Gates of Pass 3 (7 Dec 2026, code at `8a62fd0`): `npm run verify` green (contracts against `a143814`:
29 shared files, 446 routes, 323 admin, all classified, 288 wired; coverage; both generated docs;
typecheck; lint; format; **475 unit and component tests in 72 files**; build; bundle budgets);
`npx playwright test` (fake API) **23 passed** (19 desktop, 4 phone; one worker); `npm run e2e:real`
**82 passed** (70 desktop, 12 phone, in 8.8 min with one worker, the four proofs included; the
baseline on `4c484db`, before this pass's code: **79 passed** in 8.2 min, nothing to classify);
`npm run e2e:ratelimit` **1 passed**; `contracts:check -- --against-backend` green (matches the
backend working tree at `a143814`). The new checks were run against the code before their change:
ADM-58's fail 9 of 11, ADM-56's 3 of 3, ADM-57's fetch-on-first-use tests fail (its behaviour tests
pass on both, by design), the review fix's three fail on `c2fc405`, and the customers axe test
failed 3 runs in 5 without `settle`. The proofs
exercise features built in pass 2.

Bundle sizes (first-load JS per page, gzip; budget 280 KB), before and after this pass; shared by
every page 198.0 KB before, 206.8 KB after (the lighter shell moved common code into chunks every
page references, including the sign-in pages, which grew by 0.3 KB):

| Route | Before (KB) | After (KB) |
| --- | --- | --- |
| `/catalog/products` | 278.2 | 247.2 |
| `/pricing/price-rules` | 277.9 | 246.9 |
| `/orders` | 277.8 | 246.8 |
| `/catalog/categories` | 277.6 | 246.6 |
| `/orders/shipments` | 276.9 | 245.9 |
| `/pricing/price-lists` | 276.9 | 256.4 |
| `/search` | 276.6 | 245.6 |
| `/search/insights` | 276.6 | 245.6 |
| `/search/synonyms` | 276.6 | 245.6 |
| `/catalog/import-export` | 276.3 | 245.2 |
| `/catalog/attributes` | 276.1 | 245.1 |
| `/orders/notifications` | 275.9 | 244.8 |
| `/catalog/inventory` | 275.7 | 244.7 |
| `/catalog/collections` | 275.5 | 244.5 |
| `/content/banners` | 275.3 | 244.3 |
| `/content/pages` | 275.3 | 244.3 |
| `/pricing/coupons` | 275.3 | 244.3 |
| `/pricing/discount-rules` | 275.1 | 244.1 |
| `/carts` | 274.8 | 243.8 |
| `/system/users` | 274.5 | 243.5 |
| `/enquiries` | 274.4 | 243.4 |
| `/catalog/brands` | 274.1 | 243.1 |
| `/system/audit-log` | 274.0 | 243.0 |
| `/pricing/tax` | 273.9 | 242.9 |
| `/customers` | 272.5 | 241.5 |
| `/content/pages/edit` | 266.2 | 246.6 |
| `/orders/view` | 265.2 | 234.1 |
| `/system/roles` | 264.9 | 237.2 |
| `/` | 264.5 | 233.5 |
| `/media` | 264.3 | 233.3 |
| `/pricing/simulator` | 263.9 | 232.8 |
| `/catalog/products/edit` | 263.5 | 232.5 |
| `/pricing/delivery` | 261.5 | 241.0 |
| `/content/navigation` | 261.3 | 230.3 |
| `/content/help-centre` | 260.9 | 229.9 |
| `/content/faqs` | 260.7 | 229.7 |
| `/content/testimonials` | 260.7 | 229.7 |
| `/content/stores` | 260.7 | 229.7 |
| `/content/announcements` | 259.0 | 228.0 |
| `/orders/attention` | 259.0 | 227.9 |
| `/customers/view` | 257.7 | 226.7 |
| `/system/status` | 257.0 | 226.0 |
| `/account` | 256.2 | 225.2 |
| `/orders/reports` | 255.8 | 224.7 |
| `/catalog/merchandising` | 255.7 | 224.6 |
| `/catalog/settings` | 254.1 | 223.1 |
| `/content/site-settings` | 250.9 | 219.9 |
| `/catalog/products/new` | 250.9 | 219.8 |
| `/login` | 248.0 | 248.3 |
| `/change-password` | 248.0 | 248.3 |

Asks for the lead (backend register): none new. The refresh of a session ended by a block answers
401 `TOKEN_INVALID` (the sessions contract), every other call 401 `ACCOUNT_DISABLED` (AG-1).

The final pass still has to: re-pin after backend Phase 8 (ADM-01, with ADM-03 and ADM-05); word
A-030's error code and re-check the ADM-08 guard once A-030 is on `main`; build each BLOCKED item as
its backend phase lands: P3 (ADM-09 COD money and offline refunds, ADM-12, ADM-13, ADM-15, ADM-50),
P4 (ADM-21), P5 (ADM-09 returns, ADM-14, ADM-16, ADM-27, ADM-29, ADM-31, ADM-32, ADM-33, ADM-35,
ADM-36, ADM-39, ADM-40, ADM-44, ADM-45, ADM-48, ADM-49, ADM-52, ADM-53), P6 (ADM-51), P7 (ADM-34,
ADM-37, ADM-46, ADM-47), P8 (ADM-22, ADM-23, ADM-26, ADM-28, ADM-41), P9 Razorpay (ADM-09 online
payments, refunds, transfers), P10 Shiprocket (ADM-19, ADM-20); settle the DECISION items (which
integrations go live: ADM-09, ADM-19, ADM-24 with the SMTP provider; ADM-30, where the owner runs
the category-attribute backfill; ADM-41 exports or dropping the codes; ADM-42 enquiry quotes;
ADM-43 assisted orders); finalise the deployment plan (ADM-47) and regenerate this document, the
capability matrix and the API coverage (ADM-06).

### Pass 4: UX/UI audit on the fake API (7 Dec 2026)

Supersedes the rows above where they differ. Decisions: ADMIN_ARCHITECTURE §23 "Pass 4"; every
finding with its severity, owner, commit or reason: `docs/UX_AUDIT_ADMIN.md`. No local stack: the
STACK GATE was not opened, so U6 (the real-stack walk) did not run. Contracts stay pinned to
`a143814` (interim; origin/main is still `a143814`). Nothing was deployed.

| Item | What changed |
| --- | --- |
| U1 | The fake API serves the endpoint registry from a fixture world (orders, catalog, pricing, content, people, system), fresh per test, with the backend's refusals; the product, collection and page workflows' writes land in it |
| U2 | `npm run ux:capture`: 54 screens in up to five states at four widths (264 states, 1,056 screenshots) with probes; gallery `.artifacts/ux-admin/index.html` (git-ignored), captured again after UX-41 |
| U3 | 85 findings: 41 fixed (19 P1, 22 P2; UX-01 to UX-41, one commit each, each with a test that fails without it), 44 left with a reason (26 P2, 18 P3), 8 not defects. Every P1 is fixed. On the final build: no axe violation, no sideways scroll, an h1 on every settled state |
| U4 | `e2e/sweep.spec.ts`: the 54 screens (console, failed requests, axe at 1366 and 375 px, title, one h1, no sideways scroll at 375/412/768/820 px, 44 px shell controls) and the 7 record sheets; `e2e/visual.spec.ts`: 24 baselines (12 screens at 390 and 1440 px, Windows images) |
| U5 | `e2e/workflows.spec.ts`: 8 workflows with every step counted; the order flow also keyboard-only (passes, 15 steps). New product to published 22 → 20 (UX-37); the others unchanged (ship 15, cancel 5, customer block 9, price rule 8, collection 11, page 20) |

Gates of Pass 4 (7 Dec 2026, code at `b0aceab`): `npm run verify` green (contracts against
`a143814`: 29 shared files, 446 routes, 323 admin, all classified, 288 wired; coverage; both
generated docs; typecheck; lint; format; **521 unit and component tests in 79 files**; build;
bundle budgets); `npx playwright test --workers=1` (fake API) **118 passed** (114 desktop, 4 phone, in 10.5 min: the sweep 62, the baselines 24, the workflows 8, the earlier specs 24);
`npm run contracts:check -- --against-backend` green (matches the backend working tree at
`a143814`). Not run (no stack): `e2e:real`, `e2e:ratelimit`. Every fix's test was run against the code without that fix and failed (the sweep's checks for UX-24, UX-28 and UX-29 on a build with those three taken out: 13 of 13 failed; UX-37's workflow on a build without the form field).

Bundle sizes (first-load JS per page, gzip; budget 280 KB; every page must stay 20 KB under it):
shared by every page 206.8 KB in Pass 3, 207.3 KB now. Largest page `/pricing/price-lists` at
258.2 KB (21.8 KB under the budget).

| Route | Pass 3 (KB) | Pass 4 (KB) | Change |
| --- | --- | --- | --- |
| `/pricing/price-lists` | 256.4 | 258.2 | +1.8 |
| `/pricing/customer-groups` | 255.8 | 256.6 | +0.8 |
| `/login` | 248.3 | 248.9 | +0.6 |
| `/change-password` | 248.3 | 248.8 | +0.5 |
| `/content/pages/edit` | 246.6 | 248.8 | +2.2 |
| `/catalog/products` | 247.2 | 248.6 | +1.4 |
| `/orders` | 246.8 | 248.4 | +1.6 |
| `/pricing/price-rules` | 246.9 | 248.0 | +1.1 |
| `/catalog/categories` | 246.6 | 247.4 | +0.8 |
| `/orders/shipments` | 245.9 | 247.4 | +1.5 |
| `/search` | 245.6 | 246.7 | +1.1 |
| `/search/insights` | 245.6 | 246.7 | +1.1 |
| `/search/synonyms` | 245.6 | 246.7 | +1.1 |
| `/orders/notifications` | 244.8 | 246.5 | +1.7 |
| `/catalog/import-export` | 245.2 | 246.1 | +0.9 |
| `/content/banners` | 244.3 | 246.1 | +1.8 |
| `/catalog/attributes` | 245.1 | 245.9 | +0.8 |
| `/pricing/discount-rules` | 244.1 | 245.9 | +1.8 |
| `/catalog/collections` | 244.5 | 245.6 | +1.1 |
| `/catalog/inventory` | 244.7 | 245.5 | +0.8 |
| `/content/pages` | 244.3 | 245.3 | +1.0 |
| `/pricing/coupons` | 244.3 | 245.2 | +0.9 |
| `/carts` | 243.8 | 244.6 | +0.8 |
| `/system/users` | 243.5 | 244.3 | +0.8 |
| `/enquiries` | 243.4 | 244.2 | +0.8 |
| `/enquiries/contract-work` | 243.4 | 244.2 | +0.8 |
| `/catalog/brands` | 243.1 | 243.9 | +0.8 |
| `/system/audit-log` | 243.0 | 243.8 | +0.8 |
| `/pricing/tax` | 242.9 | 243.7 | +0.8 |
| `/customers` | 241.5 | 242.3 | +0.8 |
| `/pricing/delivery` | 241.0 | 241.8 | +0.8 |
| `/system/roles` | 237.2 | 237.9 | +0.7 |
| `/orders/view` | 234.1 | 235.8 | +1.7 |
| `/` | 233.5 | 234.8 | +1.3 |
| `/media` | 233.3 | 234.4 | +1.1 |
| `/pricing/simulator` | 232.8 | 233.6 | +0.8 |
| `/catalog/products/edit` | 232.5 | 233.3 | +0.8 |
| `/catalog/collections/edit` | 231.5 | 232.6 | +1.1 |
| `/content/navigation` | 230.3 | 231.9 | +1.6 |
| `/content/help-centre` | 229.9 | 231.5 | +1.6 |
| `/content/faqs` | 229.7 | 231.3 | +1.6 |
| `/content/stores` | 229.7 | 231.3 | +1.6 |
| `/content/testimonials` | 229.7 | 231.3 | +1.6 |
| `/content/announcements` | 228.0 | 229.8 | +1.8 |
| `/orders/attention` | 227.9 | 229.3 | +1.4 |
| `/customers/view` | 226.7 | 227.5 | +0.8 |
| `/system/status` | 226.0 | 226.8 | +0.8 |
| `/account` | 225.2 | 225.9 | +0.7 |
| `/orders/reports` | 224.7 | 225.8 | +1.1 |
| `/catalog/merchandising` | 224.6 | 225.4 | +0.8 |
| `/catalog/settings` | 223.1 | 223.8 | +0.7 |
| `/catalog/products/new` | 219.8 | 220.6 | +0.8 |
| `/content/site-settings` | 219.9 | 220.6 | +0.7 |
| `/catalog/collections/new` | 219.6 | 220.3 | +0.7 |

Asks for the lead (backend register), from the audit (UX_AUDIT_ADMIN §5): the order detail carries
its allowed actions (A-030, retires UX-03's mirror); read-by-id routes for dialog-edited records
(UX-05); customer-group members carry names, the notification log the order number, search jobs
their queued time; price-list items and price rules the product name, discount rules list filters;
rolled-up category counts and stock moves with the order number; shipment create takes a
hand-arranged AWB (3 steps fewer per parcel); page publish starts now and clears a passed end, or
refuses with a code (retires UX-34's mirror); SLUG_TAKEN with `details.field`; audit rows for block
edits, order status changes and with the record's name; roles with their admin count.

Pass 5 (after backend Phase 3) must still: ADM-08 (A-030's words), the COD half of ADM-09, ADM-10
(shared type), ADM-12, ADM-13 (with UX-42), ADM-15, ADM-50; and the left ADMIN findings it can take
(UX-47, 48, 52, 55, 61, 64, 65, 67 to 70, 73, 78, 83, 85 first). The final pass must still: open the
STACK GATE and run U6 (the real-stack walk of the gallery's screens), `e2e:real` and
`e2e:ratelimit`; re-pin after backend Phase 8 (ADM-01, ADM-03, ADM-05); everything listed under
Pass 3 above (BLOCKED items as their phases land, the DECISION items, ADM-47 and ADM-06).

### Pass 5: backend Phase 3 adopted (8 Dec 2026)

Supersedes the rows above where they differ. Decisions: ADMIN_ARCHITECTURE §23 "Pass 5". Work tree
`C:\Users\mansuri.268\cw-admin-pass5`, branch `pass5`, made from local `main` at `0ff4dcd` (one
commit ahead of origin: `npm run ux:summary`), so the main checkout fast-forwards after each push.
Lock label `admin-p5-20261208-1732-a5d6`. Backend origin/main is `4ef517f`: Phase 3 has landed, so
Part B goes first and Part A is not pushed on its own. Nothing is deployed.

Checklist (the work tree's copy is the newest; each row names its commit):

| Step | State | Commit or note |
| --- | --- | --- |
| 0.1 state | done | backend main checkout clean, on main, equal to origin/main `4ef517f`; locks taken under the label |
| 0.2 baseline | done | on the pre-pin code: `npm run verify` 529 tests in 81 files; `npx playwright test --workers=1` 118 passed (5.1 min) |
| 0.3 Phase 3 | landed | `4ef517f` |
| A16 tooling | done | `451666d` (AG-4 `stack.ps1 worker`, `backend -Jobs`), `86a8caa` (`CLEARWOOD_STACK_SECRETS`), `fc03494` (`--backend` takes the repo or its `backend` folder) |
| B1 ADM-01 re-pin | done | `aad96be`: `4ef517f`, 450 routes (admin 325), 4 new; `contracts:check -- --against-backend` green |
| B2 ADM-04 | done | `d9d55b6` |
| B3 ADM-08 | done | `6a1c5a1`: 422 `STATUS_REQUIRES_ACTION` opens Cancel order or links to the refunds; the order's Payments tab |
| B4 ADM-13 + UX-42 | done | `02ba00d`: Record cash collected (typed order number, one key per attempt) |
| B5 ADM-09 COD half + UX-43, A-078 | done | `1bea04b` (A-078), `6ca8f8f` (refunds with preview, approve, payout and UTR; online refunds read-only) |
| B6 ADM-50 | done | `b174e31`: credit notes of processed refunds |
| B7 ADM-12 | done | `808aa3e`: `/orders/payment-settings`, every field in effect |
| B8 ADM-10 + BC-42 | done | `a4fe3b2`: the queue from `PaymentAttentionDto` grouped as the API groups it, Run reconciliation with its report in words, the tile; money-check units from the server |
| B9 ADM-15 | done | `f8aa617`: recorded only (L3) |
| B10 fake-API proofs | done | `8213289`: sweep and baselines for the Payments tab and Payment settings; COD workflows 13, 6 (keyboard only) and 17 steps |
| C1 COD proof | done | `29456f7` (`e2e-real/cod-money.spec.ts`); its first real run found the shipment shape (`1518d5c`, ADM-18) and a stale UX-43 assertion (`9947aab`) |
| Push 1 (A16 + B + C1) | done | `cd6fc21..1518d5c`: verify 573 tests; fake Playwright 128 passed; `contracts:check -- --against-backend` green; e2e:real 82 passed then the two fixes (re-run 21 passed); main checkout fast-forwarded and built |
| C2 e2e:ratelimit | done | 1 passed, after push 1 |
| C4 worker | done | started from the main checkout, "job run completed" seen, its 4 processes stopped one by one |
| A1 UX-49 (L1) | done | `3be6ca2` (product workflow 20 → 21: the gallery is saved as one step) |
| A2 UX-47 | done | `b73a0c3` |
| A3 UX-48 | done | `0bed303` |
| A4 UX-52 | done | `f6fb3cc` |
| A5 UX-55 | done | `10c0731` (TabNav also on the order, shipments and carts tabs) |
| A6 UX-61 | done | `e7b53f1` |
| A7 UX-64 | done | `51ba9c7` |
| A8 UX-65 | done | `5b9c8f7` (CLS proof `e2e/carts.spec.ts`, runs with the fake Playwright) |
| A9 UX-67 | done | `034b2ed` |
| A10 UX-68, UX-69 | done | `aca5941` (UX-68), `efa2fe7` (UX-69) |
| A11 UX-70 | done | `ae5fc1a` |
| A12 UX-73 | done | `500957f` |
| A13 UX-78 | done, one part asked | `6a2916f`; the search box on synonyms needs the API to search them (asked, not imitated) |
| A14 UX-83 | done | `6b0445c` (customer tabs keep the generic title: no customer names in browser history) |
| A15 UX-85 (L8) | done | `6ce6fc1`: every control 44 px below 1024 px, the wide screen's density kept (`e2e/density.spec.ts`: failed first at 36 and 32 px); the 375 px sweep also needed the menu tree's nested lists and the page editor's schedule window re-laid |
| Fake Playwright for A1–A14 and D | done | first run 19 failed: UX-47's proof (`f42073d`: the product name capped), UX-65's proof (`880c6ef`: its sign-in), the 375 px sweep (in `6ce6fc1`) and 15 baselines; then `733ddb0` (UX-44: the date on its own line) and `251caaf` (18 baselines re-accepted, each compared by eye with its old image) |
| B1b ADM-01 re-pin (backend moved) | done | `289c16f`: backend `07d3c2e` (Phase 4.5 Part A, pushed at 02:25), 453 routes (admin 328), 3 new (`/admin/jobs`, P10); A-129 outbox adopted on Needs attention (ADM-10); `contracts:check -- --against-backend` green under STACK |
| C3 U6 | done | `18b4166` (tooling). First run: all 55 screens failed on a `/favicon.ico` 404, and 258 fake-versus-real mismatches on 55 routes (one a real defect: delivery problems linked "undefined"). `c0854a0` (the icon), `7b29a60` (NDR read in the API's shape), `49f12f8` (coupon counts), `4a64f4c` (category links), `6154dcf` (the fake in the API's shapes; the check's rules): sweep 55 passed, 0 mismatches (91 the same, 3 equal refusals, 9 with no record to read) |
| D UX-81 | done | `88aaae6` |
| D UX-44 | done | `e7fdd91` |
| D UX-79 | done | `61b960d` (drawer words), `92c8a9b` (shared pagination) |
| D UX-74 | done | `ab72121` |
| D UX-50 | done | `f618972` |
| D UX-51 | done | `90a9f98` |
| D UX-53 | done | `337bfbf` (UX-54, the rolled-up category count, stays a backend ask) |
| D UX-59 | done, thumbnails asked | `126e9d8` (banner rows carry `mediaId` only) |
| D UX-60 | done | `7f0fe77` |
| D UX-57 | done | `7822a5a` (page workflow 20 → 18 steps) |
| D UX-82 | done | `7c66efa` |
| e2e:real on the pass-5 tree | done | first run 55 passed, 3 failed, 27 did not run (the real specs behind UX-50 and UX-68, a drag fragile to taller cards), then one leftover product from a failed run; `f0ef85c` adopts the words, starts the drag with both ends in view and cleans up by id |
| Gates (final tree) | green | `npm run verify` 637 tests in 94 files, every page within budget (largest `/pricing/price-lists` 259.8 KB JS); `npx playwright test --workers=1` 132 passed; `contracts:check -- --against-backend` green at `07d3c2e`; `npm run e2e:real` 85 passed (desktop + mobile, axe); `npm run e2e:u6` 56 passed |
| Push 2 | done | `1518d5c..484fdfa` (fast-forward). The main checkout fast-forwarded and rebuilt; C2 `e2e:ratelimit` there then failed: its proof reloaded before saving the gallery (UX-49's draft; the suite runs only at C2, so not since A1) |
| C2 e2e:ratelimit (pass-5 tree) | done | `be3cbea`: the proof saves the gallery before the reload; 1 passed from the main checkout |
| final push | this commit | `484fdfa..` this commit to origin/main (fast-forward); then the main checkout fast-forwards and rebuilds, C2 runs there again and the gallery is refreshed |

### Pass 6: backend Phases 4–5 for operators (from 9 Dec 2026)

Supersedes the rows above where they differ. Decisions: ADMIN_ARCHITECTURE §23 "Pass 6". Work tree
`C:\Users\mansuri.268\cw-admin-pass6`, branch `pass6` from origin/main `e34fbbf` (pass 5's final
push); the main checkout moves only by fast-forward to what is pushed. Lock label
`admin-p6-20261209-2036-001f`. Pinned to backend `07d3c2e` (Phases 4–5 Part A). Owner decision
(2026-12-09): no cash on delivery (lead decision L1, pass 6). Nothing is deployed.

Checklist (the work tree's copy is the newest). Each item is "pending", "in progress", "waiting for
backend Part X" or "done" with its commits; under each item, its contract rows (Part A's from
CONTRACT_CHANGES `4ef517f..07d3c2e`, each push's from B0), each "pending" or "done" with its commit.

| Item | State | Commits or note |
| --- | --- | --- |
| 0.1 work tree and label | done | `pass6` from `e34fbbf`; `npm ci` |
| 0.2 baseline | done | on `e34fbbf`: `npm run verify` 637 tests in 94 files, every page within budget; `npx playwright test --workers=1` 132 passed (7.4 min) |
| 0.3 backend pushes | Part B landed | `07d3c2e..64b1136` (10 Dec 19:13, 83 commits); resumed 11 Dec by `admin-p6-20261211-1607-de23` |
| 0.4 checklist | done | this commit |
| A1 O1 in the docs (L1) | done | this commit: ADMIN_ARCHITECTURE §23 "Pass 6" L1, ADMIN_DEPLOYMENT_PLAN go-live 11–12, ADMIN_WORKFLOWS above K1 |
| A2 the job form (L3) | done | this commit |
| · `6005bec` | done (A2) | the job form: POST /admin/jobs, poll every 2 s, its words, "Start it again", 202 = the running job, JOB_QUEUE_CONFLICT |
| · `53fbe47` | done (A2) | "Commit import" as a job; IMPORT_FILE_MISSING, IMPORT_NOT_VALIDATED, IMPORT_ROWS_FAILED |
| · `4ac4117` | done (A2) | the search rebuild answers 202 PENDING: "Rebuild queued", poll, its words |
| · `9a3745d`, `2ab0792` | done (A2) | the deprecated commit and evaluate-all routes: both buttons move to the job form |
| · `b33179d`, `97a4ae4` | done (A2) | "Run retention purge now" (`system.setting.update`): deleted per table, `unfinished`, INCOMPLETE's `failed` |
| · `4e35246`, `df5d019` | done (A2) | the reapers' messages word for word; an import error with row 0 has no row number |
| A3 India time (L5) | done | this commit |
| · `3b88cef` | done (A3) | ISO only; a 422 for a date: "Pick a date and time that exist." |
| · `0493f94` | done (A3) | a datetime-local value is sent as typed (India wall-clock time); no admin input picks an end as a day |
| · `3ee962a` | done (A3) | the IST range bounds: a 422's words |
| · `ea03bcb` | done (A3) | the audit log's day filter date-only, `to` the last day; the other lists have no day filter in the admin; "Pick a date that exists." |
| · `c2737cd` | done (A3) | reports date-only, `to` the last day; the 366-day cap's sentence |
| · `b285be9` | done (A3) | document dates through `formatIstDate` / `istDateString` |
| · `4b99f4a` | done (A3) | IST days labelled as dates in India time (search trend, banner stats, export file names) |
| · `5f0a854` | done (A3) | "Day of the week (India time)" |
| A4 refusals in place (L4) | done | this commit: one mechanism in the form layer, `src/config/limits` generated from `shared`, the kit for screens that are not one form |
| · `774208c` | done (A4) | 503 words, the input kept; VALUE_TOO_LONG and DUPLICATE_RESOURCE on their field |
| · `41f2e66` | done (A4) | SLUG_TAKEN under the URL slug, in each record's words |
| · `d4b5daa` | done (A4) | `too_big` / `too_small` words built from the issue |
| · `2a470a8` | done (A4) | `maxLength` from `shared`; `bodyMarkdown` VALUE_TOO_LONG words |
| · `b6a8017` | done (A4) | a refund refusal on the line it names |
| · `87d80ed` | done (A4) | `details.field`: navigation, content settings, blocks (a config path at the top in label words, as the dialog's own checks), help categories, enquiries, pricing codes, synonyms, search |
| · `0ea0960` | done (A4) | `details.field`: the catalogue and media routes (a dotted path is a list row); product media's `items.N.role` with A6 |
| · `c2ec7b5` | done (A4) | `details.field`: admin users, roles, profile and passwords |
| · `032a466` | done (A4) | the body codes' staff sentence |
| · `b5bd676` | done (A4) | `details.field` where an admin screen shows it (status, shipment draft lines; split accounts, quotes and returns are on hold) |
| A5 who, where, which | done | this commit |
| · `867b7cf` | done (A5) | UX-16: "Open order CW/…", "Order not found"; there was no interim lookup to remove (the log linked by id) |
| · `81ba358`, `4231cd2` | done (A5) | UX-75: "Held by N admins", Delete only at 0, the 409's words |
| · `ab9ebcb` | done (A5) | UX-77: the session line, "Signed out of {n} sessions." |
| A6 media of every kind | done | this commit |
| · `0272fea` | done (A6) | a file or video icon for DOCUMENT and VIDEO, with the sentence (library, drawer, pickers, image fields, product gallery, upload hint) |
| · `d073e84` | done (A6) | HEIC / HEIF 415 words, also when the admin stops the file before sending |
| · `281913a` | done (A6) | roles a kind can fill (a cited copy of the backend's ROLES_BY_KIND: an ask); MEDIA_KIND_NOT_ALLOWED under the role; image-only pickers (they were); the product gallery lists every kind |
| A7 after a save | done | this commit |
| · `cd934bc`, `a6510df`, `1d5ac47` | done (A7) | "Saved. The storefront shows the change within a few seconds."; real specs poll up to 15 s (their run waits for C1) |
| · `ed85169`, `3ea8e65`, `6c5d79f`, `60e2917` | done (A7) | empty lists say how long records are kept: notifications 365 days, searches 180, imports, rebuilds and jobs 90 after they finish |
| A8 local stack and the sweep | done | this commit: dev-data's public calls send no Origin (scripts/dev-data.test.ts, a stand-in API on a random port); the sweep fails on any same-origin 404, the favicon a browser fetches by itself included (proven with a scratch build without src/app/icon.svg, restored) |
| A9 headroom (L11) | done | this commit: the price-list and customer-group sheets load when a row is opened: `/pricing/price-lists` 260.9 → 247.5 KB, `/pricing/customer-groups` 258.6 → 245.3 KB; `bundle:report` fails a page over 260 KB (it failed on the old screens); the largest page is `/catalog/collections` at 253.4 KB |
| A10 Part A's proofs | done | `050c248`: the fake serves Part A's reads in the API's shapes (media kinds corrected: a PDF or a video READY, no sizes, no duration, `0272fea`); five Part A screens joined the baselines (38 images), media re-accepted by eye; UX-86, UX-87, UX-88 found by the new baselines and fixed; counted workflow "Rebuild the search index as a job", 3 steps; generated docs unchanged |
| A11 colour presets and block guidance | done | this commit (storefront 14C V22, D106): the five background-and-text pairs of HOME_CMS_RECIPE §5 as one-click presets on the announcement and banner colours (`COLOUR_PAIRS`, named as §5 names them; any hex can still be typed; the placeholders are the quiet default, not navy); §1's advice per block type in the block dialog (`BLOCK_GUIDANCE`: how many items, the icon rule, when to use `band-dark`); a record dialog's sticky footer now sits flush, so a long form no longer shows through below its buttons; a sweep of the three dialogs and two baselines (four images) |
| Done in pass 5 | done | `b275f69`, `ece6ad7` (`289c16f`) |
| O1, not built | skipped (L1) | `6406e17`: the COD confirmation template's label and `{{amountDue}}` |
| Nothing for the admin | done | `3a33ffd`; `1a22d9e`; `bc09c5f`; `a74e59f`, `045827b`; `b2d25dd`; `d530600`; `1e5120b` (`stack.ps1` already sets `NODE_ENV`) |
| Push A | done | pushed `e34fbbf..e0db9d5` (18 commits); the main checkout fast-forwarded and rebuilt. On the pushed code: `npm run verify` 678 tests in 98 files, every page ≤ 260 KB; `npx playwright test --workers=1` 144 passed; `contracts:check -- --against-backend` green (`07d3c2e`); e2e:real 85 (the full run 82, then the three files `e0db9d5` changed, 26) and the job form 1, with a worker started and stopped for it; e2e:ratelimit 1 from the main checkout. Found on the real stack and fixed before the push: the gallery picker's words in four real steps (`ce6e834`), UX-89 (`e7cb16a`, `d4c2fc0`), a toast race (`9797496`), a sub-pixel width check (`e0db9d5`) |
| UX-89 rebuild counts | done | `e7cb16a`, `d4c2fc0`: a rebuild of the brands, pages… says what it changed ("6 search entries updated", or "Already up to date"), never "0 of 0", and the API's counts say they are products ("64 of 64 products indexed"; ask reindex-counts-non-product); the fake counts as the API does |
| B0 re-pin | done | this commit: pinned to `64b1136` (backend Part B, pushed 10 Dec, 83 commits, 53 CONTRACT_CHANGES rows, each below): 9 shared files, 462 routes (admin 337), 9 new (pincode ranges listed, edited and deleted; shipping settings read and saved; sign-in blocks of an admin and a customer, read and cleared) classified P10, built in B1 and D1; words for the parcel refusals (SHIPMENT_CHANGED, AWB_ALREADY_ASSIGNED, PROVIDER_OPERATION_DUPLICATE, NDR_NOT_ACTIONABLE, NDR_ALREADY_RESOLVED, SHIPPING_PROVIDER_DISABLED) and SIGN_IN_COOLDOWN, one test each; the new audit actions and attention kinds named; the fakes' attention queue carries `signIns` and `oneTimeCodes`; `contracts:check -- --against-backend` green |
| · `b7d7809` | done (B0) | re-pin `contracts/openapi-debt.json` (136 routes) |
| Nothing for the admin (Part B) | done (B0) | `455b97c`, `a07a967` (reasons shown as sent); `fed1236`, `8a272ed`, `53b94e5`; `d545157`; `5532182`; `1b11c10`; `f89802e`; `894817c`, `d124779`, `0b15209`; `6420ba3`; `6060b26`; `c186efc`; `bc1a7c9`; `b1000a1`; `2a0c78d`; `33d607c`; `86d0488`; `d729b6d`; `7909378`; `78a4b72`; `fe151d7`; `ae2153d`; `7adccd7`; `e6cc301`; `f0fb469` |
| Push B (B0, D1, A11) | done | pushed `e0db9d5..75f7b6a` (10 commits, 11 Dec); the main checkout fast-forwarded and rebuilt. Gates on the pushed code: `npm run verify` 691 tests in 99 files, every page ≤ 260 KB; `npx playwright test --workers=1` 151 passed; `contracts:check -- --against-backend` green (`64b1136`); e2e:real 86 passed (the job form on the shared API's own runner); e2e:u6 sweep 56 passed, fake versus real 92 same and 4 mismatches, each a Part B shape B1 adopts (the order's `allowedActions` and `timeline[].noteIsCustomerVisible`; `ShipmentDto` on the shipments list and read, BC-65; `NdrRecordDto` on the NDR queue, BC-66); e2e:ratelimit 1 from the main checkout |
| B1 manual fulfilment | pending (not waiting: Part B landed) | next: the fake in Part B's shapes first (U6 to 0 mismatches), then the rows below |
| · `cee0d24` | pending (B1) | each order, parcel and return action only while `allowedActions` lists it; CHANGE_STATUS from `toStatuses`; delete `SHIPPABLE_ORDER_STATUSES`, `FINAL_ORDER_STATUSES`, `FINAL_SHIPMENT_STATUSES` and the shipment status dialog's list; RETURN_TRANSITION_INVALID and AWB_ALREADY_ASSIGNED words |
| · `76dde62`, `19ad013` | pending (B1) | "Ship" only while SHIP is listed; status choices from `toStatuses` (D10) |
| · `a3f689c` | pending (B1) | "Schedule pickup" (SCHEDULE_PICKUP, `pickupDate`) and "Add tracking number" (ASSIGN_AWB) as listed; STATUS_REQUIRES_ACTION opens the dialog `details.action` names; AWB_ALREADY_ASSIGNED, PROVIDER_OPERATION_DUPLICATE words |
| · `8e0b91c` | pending (B1) | "Ship by hand" in one dialog (courier, AWB, optional https tracking link; `shipmentCreateBodySchema`; Idempotency-Key); AWB_TAKEN on its field; `trackingUrl` as a link on the parcel (UX-46) |
| · `c262e9b` | pending (B1) | the shipment create keeps its key when the same click is retried |
| · `267959a` | pending (B1) | "When did this happen?" (`occurredAt`, India time); "That is later than now. Enter when it actually happened." |
| · `8cc3cc2` | pending (B1) | "Cancel parcel" when listed; "Cancellation requested from the courier. The parcel stays with them until they confirm it." |
| · `7368b77` | pending (B1) | SHIPMENT_CHANGED and RETURN_CHANGED words, then reload |
| · `55d03fc`, `63c8ac3`, `5cf3f24` | pending (B1) | NDRs RESOLVED or CLOSED shown settled, with nothing to decide; NDR_NOT_ACTIONABLE words, then reload |
| · `a8942e3`, `0a08785` | pending (B1) | the shipment status, cancel and NDR dialogs: "What you write here is for the team. Customers see our standard words." |
| · `75e0a08` | pending (B1) | A-200: "Show this note to the customer" on the status dialog, "Show the reason and note to the customer" on the cancel dialog, with their help; timeline notes "Shown to the customer" / "Team only" |
| · `594527c` | pending (B1) | the order's History lists each status change: "Status changed from {from} to {to}", by name or "System" (UX-45) |
| · `ab0d3e5`, `332888c` | pending (B1) | Shipping settings (`GET`/`PUT /admin/shipping/settings`): couriers from `options.providers`, pickup points from `options.pickupLocations`, the return window; field words; "Shipping settings saved. New shipments and returns use them now."; a refused courier's words |
| · `9bcd3a5` | pending (B1) | pincode ranges listed by zone, edited and deleted with their `version`, and their words (ADM-22, UX-72) |
| · `55c5aa2` | pending (B1) | under the zone form's priority: "The active zone with the highest priority serves every pincode no other zone or range covers. Of equal priorities, the oldest zone does." |
| · `1fd85fd` | pending (B1) | a zero-amount delivery component reads "Delivery — Free" (BC-44) |
| · `f7874ec` | pending (B1) | BC-65: shipment answers typed as `ShipmentDto`; `readShipment`'s flat fallback deleted; the fake in that shape; the sheet links its order by number |
| · `b91311e` | pending (B1) | BC-66: the NDR queue typed as `NdrRecordDto`, the decision's answer as `NdrActionResultDto`; `readNdr` deleted; the fake in that shape |
| · `f1d4597`, `c21c96e` | pending (B1) | the reconcile report's `capturedWithoutTransfers` words |
| · `33edfd3` | pending (B1) | the site contact settings' help: "Leave it empty to remove it from the site." |
| B2 returns and documents | waiting for backend Part C | |
| B3 accounts, customers, enquiries, carts | waiting for backend Parts D and E; D1 done | D1 (ADM-45) came early in the Part B push: done in this commit, the rows below |
| · `c5fc753`, `91d57a7` | done (D1) | 429 SIGN_IN_COOLDOWN on the sign-in page with "or ask a super admin to clear it."; the ACCOUNT_LOCKED branch goes |
| · `77be6e0` | done (D1) | "Sign-in blocks" on an admin user's and a customer's page; "Clear sign-in blocks" for a SUPER_ADMIN, then "Sign-in blocks cleared: {cleared}. They can try again now." |
| · `86dba3f`, `894817c`, `0f01162` | done (D1) | Needs attention shows `signIns[]` and `oneTimeCodes[]` with their reason; "Clear sign-in blocks" from a sign-in entry for a SUPER_ADMIN (fixes `cod-money.spec.ts:194`) |
| · `bc2efde` | done (D1) | an empty "Sign-in blocks" list: "Sign-in blocks are forgotten after 24 hours without a failure."; the purge's new table names |
| B4 catalogue, pricing, media, CMS, search | waiting for backend Parts F and G | |
| B5 audit, lists, exports | waiting for backend Part H | |
| C1 e2e:real at every push | done for Push A; again at each push | `e2e-real/jobs.spec.ts` (`b638bbf`, `cc5a39c`, `d4c2fc0`): the job form, a search rebuild (the brands, incremental) queued and finished, read every 2 s and not after it ends, then on Background jobs (A2). Correction (lead, 11 Dec, L3): the shared API on :7181 hosts the jobs (start-local-api.ps1 sets JOBS_IN_PROCESS; `check-local-api.ps1 -Port 7181 -ExpectJobs` says "jobs: hosted"), so the spec runs with the rest of e2e:real and no worker is ever started; Push A's own worker was a mistake. Its header comment is corrected in the next C1 commit |
| C2 e2e:ratelimit after each fast-forward | done for Pushes A and B; again at each push | 1 passed from the main checkout at `e0db9d5`, then at `75f7b6a` |
| C3 e2e:u6 from the first B0 | in progress | Push B: the sweep on real data 56 passed; fake versus real 4 mismatches (B1's shapes, above); `75f7b6a` compares a job's result as free-form JSON |
| D closing pass 6 | waiting for B5 | |
| next | Part B | B1 (manual fulfilment), owed now: the fake in Part B's shapes (U6's four mismatches), then L6's `allowedActions` with the mirrors deleted, Ship by hand, the parcel rows, Shipping settings at `/orders/shipping-settings`, delivery areas, A-200; then push. After it, the interim STOP waits for backend Part C |