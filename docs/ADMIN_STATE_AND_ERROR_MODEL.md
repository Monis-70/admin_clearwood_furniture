# ClearWood Admin — State & Error Model

## 1. Where state lives

| Kind | Owner | Examples | Persistence |
| --- | --- | --- | --- |
| Server state | TanStack Query | lists, details, reference data | memory only; cleared on sign-out |
| Session | `SessionProvider` (React context) | user, roles, permission set, mustChangePassword | memory only; rebuilt from `/auth/me` or refresh responses |
| URL state | Next router search params | filters, page, sort, selected `id`, `tab` | the URL (shareable) |
| Form state | React Hook Form | dirty fields, validation | component; guarded by `UnsavedChangesGuard` |
| UI preferences | `localStorage` | sidebar collapsed, table column visibility/density | device; **never** auth data or business data |
| Cross-tab | `BroadcastChannel('cw-admin')` + Web Locks | signed-in/out, session-updated, refresh lock | ephemeral |

No token, permission list or entity data is written to browser storage.

## 2. Query keys and cache policy

Keys: `[module, entity, scope, params?]` built by per-module factories, e.g.
`catalogKeys.products.list(params)`, `catalogKeys.products.detail(id)`.

| Data | Examples | `staleTime` | Notes |
| --- | --- | --- | --- |
| Session | `/auth/me` | 5 min, and on every refresh response | revalidated after unexpected 403 |
| Reference | category tree, attribute groups/attributes, brands, tax classes, media config, permissions registry, block types, navigation menus list | 5 min | shared by pickers; invalidated by their own mutations |
| Lists | products, media, enquiries, coupons, audit | 30 s | `placeholderData: keepPreviousData`; no refetch on focus |
| Details | product, page, collection, enquiry | 60 s | replaced from mutation responses |
| Live figures | an order's shipments, one shipment (`cachePolicy.live`) | 0, read again on every view | a parcel's cash on delivery moves when another parcel of the order changes (A-007): the amount is shown only from a successful read made while it is on screen, never from the cache, a failed read or a write's response |
| Heavy/diagnostic | search analytics, cart stats, low stock, storage check | 5 min / manual | storage check never automatic |
| Job progress | a job the admin started or found (`GET /admin/jobs/{id}`), the Background jobs list | 2 s while QUEUED or RUNNING (the list 5 s while a row is active); never in a hidden tab | stops when the job ends, on a read error, or when its screen closes (L3) |

Global defaults (implemented in `src/lib/query/query-client.ts` and `policies.ts`):
`refetchOnWindowFocus: true` (it only refetches data that is already stale, so a list older than
30 s refreshes when the operator comes back, reference data rarely does), switched off for config,
probes and diagnostics; `refetchOnReconnect: true`; `retry`: 1 for GET on network errors, timeouts
and 502/503/504 only, never for 4xx or 429; mutations `retry: 0`. Queries pause while offline.

## 3. Invalidation map

| Mutation | Invalidate / update |
| --- | --- |
| Category create/update/move/reorder/delete/restore/bulk | category tree; that category's detail; product lists (category filter labels) |
| Category attribute attach/detach | that category's attributes |
| Curated product reorder | that category's products list |
| Attribute / value / group changes | attributes list + detail; attribute groups |
| Product create/duplicate | products lists; navigate to detail |
| Product update/publish/unpublish/categories/specs/relations/restore | write detail from the response; products lists; publish blockers |
| Product delete | products lists; remove detail |
| Bulk action | products lists; details of the ids that succeeded; collections and their product lists |
| Variant changes / matrix generate | product detail (variants), variants list, inventory queries of those variants |
| Stock adjust / bulk adjust | inventory snapshot + ledger of the variant(s); low-stock list; product detail stock |
| Gallery attach/update/reorder/detach | product media list; product detail; media asset usage |
| Media upload/replace/reprocess/update/delete/restore/folders | media lists; asset detail; folder tree |
| Collection changes / evaluate / products | collections list + detail; collection products (an add or remove first reads the members again: the membership `PUT` replaces the whole list) |
| Pricing entity changes | that entity's list/detail; price-rule conflicts; "explain" of affected product |
| Coupon changes / bulk generate | coupons list; coupon detail/redemptions |
| Import commit | lists of the imported entity (products, variants, categories, attributes, price rules, inventory); import jobs |
| Synonym changes / reindex | synonyms list; search jobs |
| Page, block, revision changes | page detail (from response), pages list, revisions |
| Banners/announcements/FAQs/help/testimonials/stores/menus | their list; reorder is optimistic |
| Content settings | settings query |
| Enquiry update | enquiry detail (from response); queue |
| Customer block / unblock | customer detail and customers list, read again after success and after a 409 |
| Admin user changes | users list; if it is the current user → `/auth/me` |
| Sign-out / session lost | `queryClient.clear()` |

## 4. Mutation patterns

- **Pessimistic by default**: the UI waits for the server and renders its response (the server
  normalises slugs, derives publication state, sanitises HTML, computes completeness).
- **Optimistic** only for reorders and simple toggles on non-versioned lists, with rollback.
- **Versioned entities**: send `version`; on `409 STALE_RESOURCE {yourVersion, currentVersion}`
  open `VersionConflictDialog` ("Someone else changed this record") with **Reload latest**,
  **Compare** (your values beside the saved ones, changed fields only) and **Cancel**; never auto-merge.
  A customer's block or unblock has no fields to compare (only a reason): its dialog shows "Someone
  else changed this customer. Reload to see the latest, then try again." with **Reload customer**.
- **Idempotency**: for the 18 routes that support it, a UUID `Idempotency-Key` is created when the
  user starts the action and reused for retries of the same attempt. `Idempotent-Replay: true`
  (readable same-origin) is treated as success. `409 IDEMPOTENCY_IN_PROGRESS` → "This change is
  already being saved. Wait a moment, then reload to see the result."; `409 IDEMPOTENCY_KEY_REUSED`
  → new key and ask the user to retry.
- **Double submit**: buttons disabled while pending; destructive dialogs cannot be confirmed twice.
- **PATCH bodies** contain dirty fields only (plus `version`).

## 5. Error model

```ts
type ApiError = {
  status: number;          // HTTP status (0 for network)
  code: string;            // backend SNAKE_CASE code, or a client code below
  message: string;         // backend message (human-written) or client copy
  details: unknown;        // backend details
  traceId?: string;        // backend error.traceId (= x-request-id)
  requestId: string;       // id the client sent
};
```

Client-side codes: `NETWORK_ERROR` (fetch failed / offline), `TIMEOUT` (AbortController),
`PAYLOAD_TOO_LARGE_PROXY` (non-JSON 413 from nginx), `UPSTREAM_UNAVAILABLE` (non-JSON 502/503),
`GATEWAY_TIMEOUT` (non-JSON 504), `UNEXPECTED_RESPONSE` (non-envelope body).

### 5.1 Handling by status

| Status / code | Where it comes from | UI behaviour |
| --- | --- | --- |
| 400 `INVALID_JSON`, `DATABASE_ERROR`, `BAD_REQUEST` | error handler | generic "The request could not be processed" + traceId (a client bug; logged in dev) |
| 400 `REFRESH_TOKEN_IN_BODY_NOT_ALLOWED` | refresh | never sent by the admin |
| 400 `MALFORMED_BODY`, `REQUEST_ABORTED`; 415 `UNSUPPORTED_CONTENT_ENCODING`, `UNSUPPORTED_CHARSET` | body parsers (backend 032a466; each was a 500) | "The request could not be read" with the staff sentence: reload and try again, and send the trace id if it keeps happening |
| 401 `NOT_AUTHENTICATED`, `TOKEN_EXPIRED` | authenticate | one renewal attempt (A3) then sign-out |
| 401 `TOKEN_INVALID`, `TOKEN_REUSE`, `ACCOUNT_DISABLED` | authenticate / refresh | sign-out with the specific reason |
| 429 `SIGN_IN_COOLDOWN` (+ `details.retryAfterSeconds`, `until`) | login, change-password, close-account (A-020, c5fc753) | form error with the wait in minutes and "or ask a super admin to clear it."; the input is kept; **never** a sign-out (an open session is never refused for failures). 401 `ACCOUNT_LOCKED` is gone |
| 401 `INVALID_CREDENTIALS` | login, change-password | form error; **never** a sign-out. On change-password it names `currentPassword` and shows under it (c2ec7b5); sign-in's names no field, so it shows at the top and never says which half was wrong |
| 403 `PASSWORD_CHANGE_REQUIRED` | authenticate | redirect `/change-password` |
| 403 `CSRF_TOKEN_INVALID` | csrf | re-read cookie, retry once; else session-lost |
| 403 `FORBIDDEN` (+ `details.required`) | requirePermission / handlers | permission state; no retry; background `/auth/me` revalidation |
| 403 `ROLE_NOT_GRANTABLE`, `ROLE_NOT_MANAGEABLE`, `ADMIN_USER_NOT_MANAGEABLE`, `LAST_SUPER_ADMIN` | admin users | explained inline on the action |
| 403 `CORS_ORIGIN_NOT_ALLOWED` | CORS | full-page configuration error ("This admin address is not allowed by the API") — deployment issue |
| 404 `NOT_FOUND` | any | detail: "This item no longer exists" + back link; list: refetch |
| 409 `STALE_RESOURCE` | versioned writes | conflict dialog |
| 409 `*_IN_USE`, `CATEGORY_HAS_PRODUCTS`, `NAVIGATION_HAS_CHILDREN`, `HELP_CATEGORY_HAS_*`, `GROUP_IS_DEFAULT`, `TAX_CLASS_DEFAULT` | guarded deletes/changes | dialog listing what blocks it (from `details`) and how to resolve |
| 409 `SLUG_TAKEN`, `SLUG_REDIRECT_CONFLICT`, `DUPLICATE_RESOURCE`, `CONFLICT`, `VARIANT_COMBINATION_EXISTS` | uniqueness | under the field `details.field` names (§5.2): `SLUG_TAKEN` in the record's words ("Another page already uses this slug. Choose another one."), `DUPLICATE_RESOURCE` "This value is already used by another record.", a taken admin email in the API's sentence |
| 409 `INVENTORY_CONFLICT`, `STOCK_BELOW_RESERVED`, `VARIANT_RESERVED`, `INSUFFICIENT_STOCK` | inventory | reload snapshot + explanation |
| 409 `WRITE_CONFLICT` | DB deadlock (P2034) | "Another change landed first — try again" (safe to retry) |
| 409 `IMPORT_NOT_VALIDATED`, `IMPORT_FILE_MISMATCH` (commit with a different file than the one validated, since b5861fd), `IDEMPOTENCY_*`, `COUPON_EXHAUSTED`, `INVALID_ORDER_TRANSITION` (+ `details.allowed`) | workflows | step-specific message (the API's own sentence) |
| 409 `ORDER_CHANGED`, `RETURN_ALREADY_COMPLETING` | order cancel and COD collection, return completion (backend A-016, A-038) | the admin's fixed words from the backend's `CONTRACT_CHANGES.md`: "This order changed while you were working on it. Reload it and try again." / "This return is already being completed. Refresh in a moment." |
| 403/409/422 Phase 3 money refusals: `STATUS_REQUIRES_ACTION`, `COD_*`, `NOT_A_COD_ORDER`, `REFUND_*`, `PAYOUT_*`, `CREDIT_NOTE_*`, `SETTING_NOT_AVAILABLE`, `RECONCILIATION_RUNNING` | order status, COD collected, refunds, credit notes, payment settings, reconciliation (backend 4ef517f) | `src/features/orders/error-words.ts`: a title per code over the API's sentence, which is written for staff; the admin's own words where the sentence names a raw status (`COD_NOT_COLLECTABLE`, `REFUND_NOT_APPROVABLE`, `REFUND_NOT_EXECUTABLE`) or the `details` decide (`COD_ALREADY_COLLECTED` "Already recorded on <IST>", `CREDIT_NOTE_NOT_ISSUABLE` without `reason: NO_PARTS` = not processed yet). `REFUND_LINE_EXCEEDED` keeps the API's sentence: since A-078 it covers three situations. `REFUND_AWAITING_VERIFICATION` is a 403 about the refund, never shown as a missing permission (ADM-05). These words are registered by the orders API module (`registerErrorRules`), so they load with the orders screens, not with the chunk every page loads |
| 404 `CAPABILITY_OFF` | a capability switched off in this environment | "This isn't switched on for this shop yet." |
| 413 `FILE_TOO_LARGE`, `PAYLOAD_TOO_LARGE`, `PAYLOAD_TOO_LARGE_PROXY` | multer / body parser / nginx | "This file is larger than N MB" (N from `/media/config`) |
| 415 `UNSUPPORTED_FILE_TYPE` | upload validator | "The file's contents aren't a supported type"; for a `.heic` or `.heif` file (d073e84; also when the admin stops it before sending): "iPhone photos (HEIC) can't be uploaded yet. Save it as JPEG (on an iPhone: Settings → Camera → Formats → Most Compatible) and upload it again." |
| 422 `VALIDATION_ERROR` | Zod middleware or services | field mapping (§5.2) |
| 422 `VALUE_TOO_LONG` | a value past its column (backend 774208c) | under the field it names: "This is too long."; at the top when it names none |
| 422 `MEDIA_KIND_NOT_ALLOWED` | product media attach (`items.N.role`) and edit (`role`) (backend 281913a) | on the refused file's card and in its details, under the role, with focus on its details: "This file can't be used here. A PDF can only be a dimension sheet, and a video only a video." |
| 422 `REFUND_CALCULATION_INVALID` | refund preview and request | on the refused line (`lines.N.qty`, `lines.N.orderItemId`, read against the lines sent; b6a8017), else at the top, in the API's sentence |
| 422 `PRODUCT_NOT_PUBLISHABLE`, `PAGE_NOT_PUBLISHABLE` | publish gates | checklist of every blocker with links to the fixing tab |
| 422 `VARIANT_MATRIX_TOO_LARGE`, `ATTRIBUTE_NOT_VARIANT_DEFINING`, `VARIANT_OPTIONS_INCONSISTENT`, `CATEGORY_NOT_PURCHASABLE`, `UNSAFE_SVG`, `FILE_INFECTED`, `SEARCH_QUERY_TOO_SHORT` | domain rules | inline explanation |
| 429 `RATE_LIMITED` | global or scoped limiter | "Too many requests from this network — wait a minute"; queued uploads pause and resume; mutations are not auto-retried |
| 500 `INTERNAL_SERVER_ERROR` | error handler | "Something went wrong on our side" + traceId; never show `details.hint` |
| 501 `PRESIGN_NOT_SUPPORTED` | presign | never called |
| 503 `SERVICE_UNAVAILABLE` | the database or a dependency out of reach (backend 774208c) | "Service unavailable: The service is briefly unavailable. Try again in a moment."; a form keeps what was typed |
| 502/503/504 without the API's envelope | proxy, provider, `/ready` 503 | "The API is unavailable" banner with retry; GETs retried once |

### 5.2 Refusals in place (L4)

One mechanism for every form, in the form layer (`src/lib/validation/server-errors.ts`:
`mapServerErrors`, `applyServerErrors`), never per screen. `EditorForm` (features/catalog/form-kit)
calls it for every editor; the other forms call `applyServerErrors` the same way.

- A refusal that names a field shows under that field and moves focus to it. A field is named by
  `details.field` on any status (409 `SLUG_TAKEN`, 409 `CONFLICT` on `email`, 401
  `INVALID_CREDENTIALS` on `currentPassword`, 422 `VALUE_TOO_LONG` …; backend c2ec7b5, 41f2e66,
  774208c) or by each issue's `path` in a 422's `details[]`. A dotted path is a row of a list
  (`items.2.role`).
- A refusal that names no field, or a field the form does not show (`fields`; an EditorForm passes
  `fieldPaths(values)`), shows at the top of the form.
- The form keeps what was typed, whatever the answer (a 503 too).
- The words come from the answer, never from a limit copied into the admin:
  - a length or size issue (A-195, d4b5daa) reads its limit from the issue: "This is too long: at
    most {maximum} characters.", "This is too short: at least {minimum} characters.", "Choose at
    most {maximum}.", "Enter at most {maximum}." ("less than" / "more than" for an exclusive bound);
  - a date that does not exist: "Pick a date that exists." (a day in the query) / "Pick a date and
    time that exist." (L5);
  - a code the form has its own words for (`words`: `SLUG_TAKEN` in the record's words), else
    `VALUE_TOO_LONG` "This is too long." and `DUPLICATE_RESOURCE` "This value is already used by
    another record.", else the code's words (error-messages.ts), else the API's sentence;
  - the password policy lists what the password lacks (`{field, issues[]}`).
- A list sent in the request is read against the request: a refund line refused as `lines.N.qty`
  (b6a8017) shows on the line the N-th line sent names, with focus there (`refusedRow`).
- A screen that is not one form uses the same words through `splitRefusal(error, fields)`: what
  names one of its fields goes under that control (`FieldRefusal`, `refusedControl`, focus by
  `useRefusalFocus`), the rest at the top; when nothing lands on a field the refusal stays whole at
  the top, with its title and trace id. So do the order status choice, shipment lines, stock moves,
  bulk targets, category parents, relations, collection members, the variant matrix, folders, the
  import file, the search test and the reset-password confirmation. The block dialog's generated
  config editor lists its own checks at the top by the field's label path ("Items › 2 › Title"); the
  API's `config.<path>` refusals join that list in the same words, while its own boxes (show from
  and until, anchor, classes) show theirs underneath.

Limits: every input whose shared schema has a limit takes its `maxLength` from
`src/config/limits/<module>.ts`, generated from the shared schemas by `npm run limits:gen`
(scripts/field-limits.ts) and held equal to them by `src/config/limits/limits.test.ts`; never a
number typed by hand (backend 2a470a8). An EditorForm takes `limits` and its fields read their own;
a form outside it wraps its fields in `FormLimits`; a plain input reads the table. The form schemas
take their `max` from the same tables. Left as typed: list counts (`.max(50)` categories) and
format patterns (a six-digit pincode, a UTR), which are not a string's limit.

| Shape | Source | Mapping |
| --- | --- | --- |
| `[{location, path, code, message}]` | `validate()` middleware | `path` (dot notation) → form field; `location: query/params` → form-level |
| `[{path, code, message}]` | uncaught `ZodError` | same |
| `{field, issues[]}` | password policy | field + bullet list |
| `{field}` | single-field service checks | field |
| `{rejected, writable}` | content settings | form-level: "These settings can't be edited here" |
| `{repeated}`, `{productIds}` | relations, curated order | highlight the listed rows |
| anything else / `null` | — | form-level alert with the backend `message` |

## 6. Loading, empty, success

- First load → skeleton; background refetch → subtle spinner in the header, never a skeleton.
- Paging keeps the previous page visible (dimmed) until the new one arrives.
- Empty list → `EmptyState` with the permitted next action; empty search → "No results for …" + clear.
- Success → toast for mutations that leave the screen or affect other screens; inline "Saved"
  indicator for in-place edits; undo when a restore endpoint exists.

## 7. Session events

| Event | Trigger | Effect |
| --- | --- | --- |
| `signed-in` | login in any tab | other tabs refetch `/auth/me` |
| `session-updated` | refresh response with changed permissions | all tabs update the permission set |
| `signed-out` | logout, logout-all, refresh failure | all tabs clear caches and route to `/login` |
| Refresh lock | `navigator.locks.request('cw-adm-refresh')` | only one tab refreshes at a time |

## 8. Network and rate limits

- Offline (`navigator.onLine` false or `NETWORK_ERROR`): banner "You're offline"; forms keep their
  values; nothing is queued for later.
- Request budget: the global limiter (default 120 requests/min per IP) is shared by every admin
  behind one office IP; scoped limiters allow 10 per minute for uploads, imports, exports, bulk and
  destructive catalog actions. The client therefore batches, debounces and never loops single-item
  destructive calls (use `/catalog/bulk` or `/media/bulk-delete`).
- Cross-origin mode cannot read `RateLimit`/`Retry-After`/`Content-Disposition` headers (only
  `X-Request-Id` is exposed); same-origin mode can.
