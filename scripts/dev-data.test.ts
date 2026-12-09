import { spawn } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

interface Seen {
  method: string;
  url: string;
  origin: string | undefined;
}

/** A stand-in API on a random local port: it answers what dev-data.mjs asks and records headers. */
function standIn(seen: Seen[]): http.Server {
  return http.createServer((request, response) => {
    seen.push({ method: request.method!, url: request.url!, origin: request.headers.origin });
    const answer = (status: number, data: unknown, cookies: string[] = []) => {
      response.writeHead(status, {
        'content-type': 'application/json',
        ...(cookies.length ? { 'set-cookie': cookies } : {}),
      });
      response.end(JSON.stringify({ success: status < 400, data }));
    };
    const url = request.url ?? '';
    if (url === '/api/v1/admin/auth/login') {
      return answer(200, {}, ['cw_adm_at=at; Path=/', 'cw_adm_csrf=csrf; Path=/']);
    }
    if (url.startsWith('/api/v1/admin/users?') || url.startsWith('/api/v1/admin/enquiries?')) {
      return answer(200, []);
    }
    if (url === '/api/v1/admin/users' || url === '/api/v1/enquiries') return answer(201, {});
    if (url === '/api/v1/admin/auth/logout') return answer(200, {});
    return answer(404, null);
  });
}

/**
 * A8: local-stack/dev-data.mjs signs in to the admin realm with the admin's origin, and submits the
 * public enquiry form as the storefront does, with no Origin: once the API keeps an origin list per
 * realm (backend Part D, A-021) the admin's origin is refused on public routes, while a call
 * without one passes before and after. Nothing here reaches the local stack.
 */
describe('local-stack/dev-data.mjs', () => {
  it('sends the admin origin on admin calls and no Origin on the public enquiry form', async () => {
    const seen: Seen[] = [];
    const server = standIn(seen);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const exit = await new Promise<number>((resolve, reject) => {
        const child = spawn(process.execPath, [path.resolve('local-stack', 'dev-data.mjs')], {
          env: {
            ...process.env,
            CLEARWOOD_API_ORIGIN: `http://127.0.0.1:${port}`,
            CLEARWOOD_ADMIN_ORIGIN: 'http://admin.test',
            DEV_SUPERADMIN_EMAIL: 'super@clearwood.test',
            DEV_SUPERADMIN_PASSWORD: 'not-a-real-password',
            DEV_ADMIN_PASSWORD: 'not-a-real-password-either',
          },
          stdio: 'ignore',
        });
        child.on('error', reject);
        child.on('exit', (code) => resolve(code ?? 1));
      });
      expect(exit).toBe(0);
    } finally {
      server.close();
    }

    const publicCalls = seen.filter((call) => !call.url.startsWith('/api/v1/admin/'));
    expect(publicCalls.map((call) => `${call.method} ${call.url}`)).toEqual(
      Array(6).fill('POST /api/v1/enquiries'),
    );
    expect(publicCalls.map((call) => call.origin)).toEqual(Array(6).fill(undefined));
    const adminCalls = seen.filter((call) => call.url.startsWith('/api/v1/admin/'));
    expect(adminCalls.length).toBeGreaterThanOrEqual(4);
    expect(new Set(adminCalls.map((call) => call.origin))).toEqual(new Set(['http://admin.test']));
  });
});
