import { test as base, expect, type BrowserContext, type Page, type Route } from '@playwright/test';

import { PERMISSION_CODES } from '../src/contracts/shared/enums';
import {
  adminLoginSchema,
  changePasswordSchema,
  refreshSchema,
} from '../src/contracts/shared/schemas/auth';
import type { EndpointDef } from '../src/lib/api/endpoint';

import { registerWorld } from './fixtures';
import { fakeMediaSvg } from './fixtures/kit';

/**
 * A fake ClearWood API for browser tests, faithful to the admin auth contract (backend b5861fd):
 * httpOnly cw_adm_at / cw_adm_rt on /api/v1/admin, readable cw_adm_csrf on /, double-submit CSRF,
 * rotating refresh tokens with reuse detection, and the { success, data, meta } envelope.
 *
 * Every screen's reads are served from a fixture world (e2e/fixtures, typed by the shared DTOs and
 * bound to the admin's own endpoint registry, so method, path and permission are the ones
 * `coverage:check` verifies against the backend). A spec can override any route with `on()`, and
 * choose per test how data reads answer: as the fixtures say, empty, failing, or never (loading).
 */

export interface FakeAccount {
  email: string;
  password: string;
  name: string;
  roleCode: string;
  roleName: string;
  permissions: string[];
  mustChangePassword: boolean;
}

/** What a per-spec route answers: data in the usual envelope, or an error body. */
export interface FakeReply {
  status?: number;
  data?: unknown;
  meta?: unknown;
  error?: { code: string; message: string; details?: unknown };
}
type FakeHandler = (call: { url: URL; body: unknown }) => FakeReply;

/** How data reads answer in a test: as the fixtures say, as empty lists, or failing with a 500. */
export type ReadVariant = 'populated' | 'empty' | 'error';

/** One call to a route served from the fixture world. */
export interface ServeCall {
  url: URL;
  /** Path parameters by their registry name (`{id}`, `{orderNumber}`), decoded. */
  params: Record<string, string>;
  body: unknown;
  /** `empty` asks list reads for no rows; detail reads ignore it. */
  variant: ReadVariant;
  account: FakeAccount;
}
export type ServeHandler = (call: ServeCall) => FakeReply;

interface Served {
  def: EndpointDef;
  pattern: RegExp;
  names: string[];
  params: number;
  handler: ServeHandler;
}

function bodyOf(request: ReturnType<Route['request']>): unknown {
  try {
    return request.postDataJSON() as unknown;
  } catch {
    return null;
  }
}

const ALL_PERMISSIONS_SAMPLE = [
  'system.user.read',
  'system.role.read',
  'system.audit.read',
  'catalog.product.read',
];

export function makeAccount(overrides: Partial<FakeAccount> = {}): FakeAccount {
  return {
    email: 'priya@clearwood.test',
    password: 'Sheesham-Teak-2026',
    name: 'Priya Sharma',
    roleCode: 'SUPER_ADMIN',
    roleName: 'Super Admin',
    permissions: ALL_PERMISSIONS_SAMPLE,
    mustChangePassword: false,
    ...overrides,
  };
}

/** Holds every permission the backend seeds: the account screen-wide checks sign in as. */
export function superAdmin(overrides: Partial<FakeAccount> = {}): FakeAccount {
  return makeAccount({ permissions: [...PERMISSION_CODES], ...overrides });
}

/** Reads everything and changes nothing: the "role without the write permission" state. */
export function readOnlyAdmin(overrides: Partial<FakeAccount> = {}): FakeAccount {
  return makeAccount({
    email: 'meera.iyer@clearwood.test',
    name: 'Meera Iyer',
    roleCode: 'AUDITOR',
    roleName: 'Auditor',
    permissions: PERMISSION_CODES.filter((code) => code.endsWith('.read')),
    ...overrides,
  });
}

function compile(def: EndpointDef): Pick<Served, 'pattern' | 'names' | 'params'> {
  const names: string[] = [];
  const source = `${def.base === 'root' ? '' : '/api/v1'}${def.path}`
    .split(/(\{[A-Za-z0-9_]+\})/)
    .map((part) => {
      const name = /^\{([A-Za-z0-9_]+)\}$/.exec(part)?.[1];
      if (name) {
        names.push(name);
        return '([^/]+)';
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return { pattern: new RegExp(`^${source}$`), names, params: names.length };
}

export class FakeApi {
  accounts: FakeAccount[] = [makeAccount()];
  private signedIn: FakeAccount | null = null;
  private accessValid = false;
  private refreshToken = '';
  private usedRefreshTokens = new Set<string>();
  refreshFails = false;
  calls: {
    method: string;
    path: string;
    csrf: string | null;
    body: unknown;
    idempotencyKey: string | null;
  }[] = [];
  private readonly handlers: {
    method: string;
    path: RegExp;
    permission: string;
    handler: FakeHandler;
  }[] = [];
  private readonly served: Served[] = [];
  private readonly variantRules: { match: RegExp | null; variant: ReadVariant }[] = [];
  private readonly holdRules: RegExp[] = [];

  constructor(
    private readonly context: BrowserContext,
    private readonly origin: string,
  ) {}

  async install(): Promise<void> {
    await this.context.route(/\/(api\/v1\/.*|health|ready)(\?.*)?$/, (route) => this.handle(route));
    await this.context.route(/\/fake-media\//, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        headers: { 'cache-control': 'public, max-age=3600' },
        body: fakeMediaSvg(new URL(route.request().url())),
      }),
    );
  }

  /**
   * A route one spec needs, answered like the API guards it: a signed-in admin holding `permission`,
   * and the CSRF pair on every write. It wins over the fixture world's answer for the same path.
   */
  on(method: string, path: RegExp, permission: string, handler: FakeHandler): void {
    this.handlers.push({ method, path, permission, handler });
  }

  /**
   * The fixture world's answer for one registry endpoint. Method, path and the permissions checked
   * are the registry's (src/lib/api/endpoints.ts), so the fake guards a route exactly as the admin
   * expects the API to.
   */
  serve(def: EndpointDef, handler: ServeHandler): void {
    this.served.push({ def, handler, ...compile(def) });
  }

  /**
   * How data reads answer from now on, for every served read or only those whose path matches:
   * `empty` lists, an `error` (500 INTERNAL_SERVER_ERROR), or the fixtures (`populated`).
   */
  setVariant(variant: ReadVariant, match?: RegExp): void {
    this.variantRules.unshift({ match: match ?? null, variant });
  }

  /** Data reads (all, or those matching) that never answer: the loading state, held open. */
  holdReads(match: RegExp = /./): void {
    this.holdRules.push(match);
  }

  /** Answers data reads again after `holdReads` (reads already held stay unanswered). */
  releaseReads(): void {
    this.holdRules.length = 0;
  }

  /** Every registry read the fixture world serves (C3 compares each with the real API). */
  servedReads(): EndpointDef[] {
    return this.served.filter((served) => served.def.method === 'GET').map((served) => served.def);
  }

  /**
   * The fixture world's answer to one read, asked in-process (C3): no browser, no guard; the
   * account holds every permission. Null when the fake serves no such read.
   */
  read(pathWithQuery: string): FakeReply | null {
    const url = new URL(pathWithQuery, this.origin || 'http://fake.local');
    const served = this.bestServed('GET', url.pathname);
    if (!served) return null;
    const match = served.pattern.exec(url.pathname);
    const params = Object.fromEntries(
      served.names.map((name, index) => [name, decodeURIComponent(match?.[index + 1] ?? '')]),
    );
    return served.handler({ url, params, body: null, variant: 'populated', account: superAdmin() });
  }

  private variantFor(path: string): ReadVariant {
    return (
      this.variantRules.find((rule) => !rule.match || rule.match.test(path))?.variant ?? 'populated'
    );
  }

  private bestServed(method: string, path: string): Served | undefined {
    // A literal path beats a template that would also match it (`/media/config` over `/media/{id}`).
    return this.served
      .filter((served) => served.def.method === method && served.pattern.test(path))
      .sort((a, b) => a.params - b.params)[0];
  }

  callsTo(method: string, path: string) {
    return this.calls.filter((call) => call.method === method && call.path === path);
  }

  expireAccess(): void {
    this.accessValid = false;
  }

  count(path: string): number {
    return this.calls.filter((call) => call.path === path).length;
  }

  private me(account: FakeAccount) {
    return {
      user: {
        id: 'adm_1',
        email: account.email,
        name: account.name,
        phone: null,
        status: 'ACTIVE',
        avatarMediaId: null,
        mustChangePassword: account.mustChangePassword,
        // The fixture world's clock (fixtures/kit NOW): signed in 1 h 12 min before, like the sessions list.
        lastLoginAt: '2026-12-07T03:48:00.000Z',
        createdAt: '2026-09-01T04:30:00.000Z',
        roles: [{ id: 'role_1', code: account.roleCode, name: account.roleName }],
      },
      roles: [account.roleCode],
      permissions: account.permissions,
      mustChangePassword: account.mustChangePassword,
    };
  }

  private async issueCookies(): Promise<void> {
    this.refreshToken = `rt-${Math.random().toString(36).slice(2)}`;
    this.accessValid = true;
    const url = this.origin;
    await this.context.addCookies([
      {
        name: 'cw_adm_at',
        value: `at-${Date.now()}`,
        url: `${url}/api/v1/admin`,
        httpOnly: true,
        sameSite: 'Lax',
      },
      {
        name: 'cw_adm_rt',
        value: this.refreshToken,
        url: `${url}/api/v1/admin`,
        httpOnly: true,
        sameSite: 'Lax',
      },
      { name: 'cw_adm_csrf', value: 'csrf-e2e-token', url: `${url}/`, sameSite: 'Lax' },
    ]);
  }

  private async clearSession(): Promise<void> {
    this.signedIn = null;
    this.accessValid = false;
    await this.context.clearCookies();
  }

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  private ok(route: Route, data: unknown, status = 200) {
    return this.json(route, status, { success: true, data, meta: null });
  }

  private fail(
    route: Route,
    status: number,
    code: string,
    message: string,
    details: unknown = null,
  ) {
    return this.json(route, status, {
      success: false,
      error: { code, message, details, traceId: `trace-${Date.now()}` },
    });
  }

  /**
   * Credential bodies are strict since backend c3e6775: a key the shared schema does not declare is
   * a 422 VALIDATION_ERROR, listed the way the API's validation middleware lists it.
   */
  private refuseUnknownKeys(route: Route, schema: { shape: object }, body: unknown) {
    const keys = body && typeof body === 'object' ? Object.keys(body) : [];
    const unknown = keys.filter((key) => !Object.hasOwn(schema.shape, key));
    if (unknown.length === 0) return null;
    return this.fail(route, 422, 'VALIDATION_ERROR', 'Request validation failed', [
      {
        location: 'body',
        path: '',
        code: 'unrecognized_keys',
        message: `Unrecognized key(s) in object: ${unknown.map((key) => `'${key}'`).join(', ')}`,
      },
    ]);
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const headers = await request.allHeaders();
    const cookies = headers.cookie ?? '';
    const csrfHeader = headers['x-csrf-token'] ?? null;
    this.calls.push({
      method: request.method(),
      path,
      csrf: csrfHeader,
      body: bodyOf(request),
      idempotencyKey: headers['idempotency-key'] ?? null,
    });
    const csrfOk =
      csrfHeader === 'csrf-e2e-token' && cookies.includes('cw_adm_csrf=csrf-e2e-token');
    const key = `${request.method()} ${path}`;

    switch (key) {
      case 'POST /api/v1/admin/auth/login': {
        const body = request.postDataJSON() as { email: string; password: string };
        const refused = this.refuseUnknownKeys(route, adminLoginSchema, body);
        if (refused) return refused;
        const account = this.accounts.find(
          (a) => a.email === body.email && a.password === body.password,
        );
        if (!account)
          return this.fail(route, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
        this.signedIn = account;
        await this.issueCookies();
        return this.ok(route, {
          ...this.me(account),
          tokens: { accessToken: 'never-stored', expiresIn: 900, tokenType: 'Bearer' },
        });
      }
      case 'POST /api/v1/admin/auth/refresh': {
        const refused = this.refuseUnknownKeys(route, refreshSchema, request.postDataJSON());
        if (refused) return refused;
        const presented = /cw_adm_rt=([^;]+)/.exec(cookies)?.[1];
        if (!presented || !this.signedIn || this.refreshFails) {
          await this.clearSession();
          return this.fail(route, 401, 'NOT_AUTHENTICATED', 'No refresh token supplied');
        }
        if (this.usedRefreshTokens.has(presented) || presented !== this.refreshToken) {
          await this.clearSession();
          return this.fail(route, 401, 'TOKEN_REUSE', 'Refresh token reuse detected');
        }
        this.usedRefreshTokens.add(presented);
        await this.issueCookies();
        return this.ok(route, {
          ...this.me(this.signedIn),
          tokens: { accessToken: 'never-stored', expiresIn: 900, tokenType: 'Bearer' },
        });
      }
      case 'POST /api/v1/admin/auth/logout':
        if (this.signedIn && !csrfOk)
          return this.fail(route, 403, 'CSRF_TOKEN_INVALID', 'Missing or invalid CSRF token');
        await this.clearSession();
        return this.ok(route, { loggedOut: true });
      case 'POST /api/v1/admin/auth/logout-all':
        if (!this.signedIn)
          return this.fail(route, 401, 'NOT_AUTHENTICATED', 'Authentication required');
        if (!csrfOk)
          return this.fail(route, 403, 'CSRF_TOKEN_INVALID', 'Missing or invalid CSRF token');
        await this.clearSession();
        // ab9ebcb: the sessions ended, once each (the fixture's six live sessions).
        return this.ok(route, { sessionsRevoked: 6 });
      case 'GET /api/v1/admin/auth/me':
        if (!this.signedIn || !cookies.includes('cw_adm_at='))
          return this.fail(route, 401, 'NOT_AUTHENTICATED', 'Authentication required');
        if (!this.accessValid)
          return this.fail(route, 401, 'TOKEN_EXPIRED', 'Your session has expired');
        return this.ok(route, this.me(this.signedIn));
      case 'POST /api/v1/admin/auth/change-password': {
        if (!this.signedIn)
          return this.fail(route, 401, 'NOT_AUTHENTICATED', 'Authentication required');
        if (!csrfOk)
          return this.fail(route, 403, 'CSRF_TOKEN_INVALID', 'Missing or invalid CSRF token');
        const body = request.postDataJSON() as { currentPassword: string; newPassword: string };
        const refused = this.refuseUnknownKeys(route, changePasswordSchema, body);
        if (refused) return refused;
        if (body.currentPassword !== this.signedIn.password) {
          return this.fail(
            route,
            401,
            'INVALID_CREDENTIALS',
            'Your current password is incorrect',
            {
              field: 'currentPassword',
            },
          );
        }
        this.signedIn.password = body.newPassword;
        this.signedIn.mustChangePassword = false;
        return this.ok(route, { changed: true });
      }
      case 'GET /api/v1/version':
        return this.ok(route, {
          name: 'ClearWood Furnitures',
          version: '0.1.0',
          env: 'development',
          drivers: {
            db: 'mysql',
            cache: 'redis',
            storage: 'local',
            mail: 'log',
            payment: 'mock',
            shipping: 'manual',
            otp: 'log',
            search: 'sql',
          },
        });
      case 'GET /health':
        return this.ok(route, { status: 'ok', uptime: 5400, timestamp: new Date().toISOString() });
      case 'GET /ready':
        return this.ok(route, {
          status: 'ready',
          timestamp: new Date().toISOString(),
          dependencies: {
            database: { status: 'up', driver: 'mysql', latencyMs: 3 },
            cache: { status: 'up', driver: 'redis', latencyMs: 1 },
          },
        });
      default: {
        const match = this.handlers.find((h) => h.method === request.method() && h.path.test(path));
        if (!match) {
          const served = this.bestServed(request.method(), path);
          if (served) return this.answerServed(route, served, { url, path, cookies, csrfOk });
          return this.fail(route, 404, 'NOT_FOUND', `No fake for ${key}`);
        }
        if (!this.signedIn || !this.accessValid || !cookies.includes('cw_adm_at='))
          return this.fail(route, 401, 'NOT_AUTHENTICATED', 'Authentication required');
        if (!this.signedIn.permissions.includes(match.permission))
          return this.fail(route, 403, 'FORBIDDEN', 'You do not have access to this resource');
        if (request.method() !== 'GET' && !csrfOk)
          return this.fail(route, 403, 'CSRF_TOKEN_INVALID', 'Missing or invalid CSRF token');
        const reply = match.handler({ url, body: bodyOf(request) });
        return this.reply(route, reply);
      }
    }
  }

  private reply(route: Route, reply: FakeReply) {
    if (reply.error) {
      const { code, message, details = null } = reply.error;
      return this.fail(route, reply.status ?? 400, code, message, details);
    }
    return this.json(route, reply.status ?? 200, {
      success: true,
      data: reply.data,
      meta: reply.meta ?? null,
    });
  }

  private async answerServed(
    route: Route,
    served: Served,
    request: { url: URL; path: string; cookies: string; csrfOk: boolean },
  ): Promise<void> {
    const { def } = served;
    const account = this.signedIn;
    if (def.access.kind !== 'public') {
      if (!account || !this.accessValid || !request.cookies.includes('cw_adm_at='))
        return this.fail(route, 401, 'NOT_AUTHENTICATED', 'Authentication required');
      const held = new Set(account.permissions);
      const required =
        def.access.kind === 'permission'
          ? def.access.all
          : def.access.kind === 'any-permission'
            ? def.access.any
            : [];
      const allowed =
        def.access.kind === 'permission'
          ? required.every((code) => held.has(code))
          : def.access.kind === 'any-permission'
            ? required.some((code) => held.has(code))
            : true;
      if (!allowed)
        return this.fail(route, 403, 'FORBIDDEN', 'You do not have access to this resource', {
          required,
        });
    }
    if (def.csrf && !request.csrfOk)
      return this.fail(route, 403, 'CSRF_TOKEN_INVALID', 'Missing or invalid CSRF token');
    const variant = def.method === 'GET' ? this.variantFor(request.path) : 'populated';
    if (def.method === 'GET') {
      // Never answered: the screen stays in its loading state until the test ends.
      if (this.holdRules.some((rule) => rule.test(request.path))) return new Promise(() => {});
      if (variant === 'error')
        return this.fail(route, 500, 'INTERNAL_SERVER_ERROR', 'Something went wrong');
    }
    const match = served.pattern.exec(request.path);
    const params = Object.fromEntries(
      served.names.map((name, index) => [name, decodeURIComponent(match?.[index + 1] ?? '')]),
    );
    const reply = served.handler({
      url: request.url,
      params,
      body: bodyOf(route.request()),
      variant,
      account: account ?? makeAccount(),
    });
    return this.reply(route, reply);
  }
}

export const test = base.extend<{ api: FakeApi }>({
  // auto: every test gets the fake, so no request can ever leave the browser for a real API.
  api: [
    async ({ context, baseURL }, use) => {
      const api = new FakeApi(context, baseURL!);
      registerWorld(api);
      await api.install();
      await use(api);
    },
    { auto: true },
  ],
});

export { expect };

export async function signIn(
  page: Page,
  email = 'priya@clearwood.test',
  password = 'Sheesham-Teak-2026',
) {
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/**
 * Before an axe audit: a dialog or toast still fading in is half-transparent, and axe would measure
 * its mid-animation contrast. Waits until no finite animation runs (a spinner's never ends) and
 * every visible toast is opaque.
 */
export async function settle(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      document
        .getAnimations()
        .every(
          (animation) =>
            animation.playState !== 'running' ||
            animation.effect?.getComputedTiming().endTime === Infinity,
        ) &&
      [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')]
        .filter((toast) => toast.dataset.visible !== 'false')
        .every((toast) => getComputedStyle(toast).opacity === '1'),
  );
}
