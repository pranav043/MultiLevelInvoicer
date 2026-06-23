import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanupTempDirs, createIsolatedTestApp } from './helpers/test-app.js';

let app;
let authApi;
let close;

const createUser = async ({ email = 'user@example.com', password = 'P@ssw0rd1' } = {}) => {
  const passwordHash = await bcrypt.hash(password, 8);
  return authApi.users.create({
    email,
    displayName: 'Test User',
    passwordHash,
    status: 'active',
  });
};

beforeEach(async () => {
  const bundle = await createIsolatedTestApp();
  app = bundle.app;
  authApi = bundle.modules.authentication;
  close = bundle.close;
});

afterEach(() => {
  close();
});

afterAll(() => {
  cleanupTempDirs();
});

describe('Authentication', () => {
  it('hashes and verifies passwords', async () => {
    const hash = await authApi.hashPassword('MyStrongPassword!');
    expect(hash).toBeDefined();
    expect(await authApi.verifyPassword('MyStrongPassword!', hash)).toBe(true);
    expect(await authApi.verifyPassword('WrongPassword', hash)).toBe(false);
  });

  it('normalizes email for login', async () => {
    await createUser({ email: 'MixedCase@Example.com' });

    const response = await request(app).post('/api/auth/login').send({
      email: 'MIXEDCASE@EXAMPLE.COM',
      password: 'P@ssw0rd1',
    });

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe('MixedCase@Example.com');
  });

  it('returns the same non-enumerating response for missing user and wrong password', async () => {
    await createUser({ email: 'known@example.com', password: 'RightPass1!' });

    const missingUser = await request(app).post('/api/auth/login').send({
      email: 'unknown@example.com',
      password: 'RightPass1!',
    });

    const wrongPassword = await request(app).post('/api/auth/login').send({
      email: 'known@example.com',
      password: 'WrongPass1!',
    });

    expect(missingUser.status).toBe(401);
    expect(wrongPassword.status).toBe(401);
    expect(missingUser.body.error).toBe('Invalid credentials');
    expect(wrongPassword.body.error).toBe('Invalid credentials');
    expect(missingUser.body.reason).toBe('AUTH_FAILED');
    expect(wrongPassword.body.reason).toBe('AUTH_FAILED');
  });

  it('sets secure cookie attributes for login session', async () => {
    await createUser();

    const response = await request(app).post('/api/auth/login').send({
      email: 'user@example.com',
      password: 'P@ssw0rd1',
    });

    expect(response.status).toBe(200);
    const setCookie = response.headers['set-cookie']?.[0] || '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).not.toContain('Secure');
  });

  it('sets Secure cookie flag in production mode', async () => {
    const bundle = await createIsolatedTestApp({ env: 'production' });
    const productionApp = bundle.app;
    const productionAuthApi = bundle.modules.authentication;

    const passwordHash = await bcrypt.hash('ProdPass1!', 8);
    productionAuthApi.users.create({
      email: 'prod@example.com',
      displayName: 'Prod User',
      passwordHash,
      status: 'active',
    });

    const response = await request(productionApp).post('/api/auth/login').send({
      email: 'prod@example.com',
      password: 'ProdPass1!',
    });

    const setCookie = response.headers['set-cookie']?.[0] || '';
    expect(setCookie).toContain('Secure');
    bundle.close();
  });

  it('authenticates protected route using server-backed session cookie', async () => {
    await createUser();

    const login = await request(app).post('/api/auth/login').send({
      email: 'user@example.com',
      password: 'P@ssw0rd1',
    });
    const cookie = login.headers['set-cookie']?.[0];

    const protectedResponse = await request(app).get('/api/auth/protected').set('Cookie', cookie);
    expect(protectedResponse.status).toBe(200);
    expect(protectedResponse.body.ok).toBe(true);
  });

  it('rejects expired sessions', async () => {
    const user = await createUser();
    const session = authApi.sessions.create({
      userId: user.id,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      credentialHash: '00'.repeat(32),
    });

    const response = await request(app)
      .get('/api/auth/protected')
      .set('Cookie', `sid=${session.id}.invalidtoken`);

    expect(response.status).toBe(401);
  });

  it('revokes session on logout and blocks reuse', async () => {
    await createUser();

    const login = await request(app).post('/api/auth/login').send({
      email: 'user@example.com',
      password: 'P@ssw0rd1',
    });
    const cookie = login.headers['set-cookie']?.[0];

    const logout = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(logout.status).toBe(200);

    const protectedAfterLogout = await request(app)
      .get('/api/auth/protected')
      .set('Cookie', cookie);
    expect(protectedAfterLogout.status).toBe(401);
  });

  it('fails authenticated access after user suspension', async () => {
    const user = await createUser();

    const login = await request(app).post('/api/auth/login').send({
      email: 'user@example.com',
      password: 'P@ssw0rd1',
    });
    const cookie = login.headers['set-cookie']?.[0];

    authApi.users.updateStatus(user.id, 'suspended');

    const response = await request(app).get('/api/auth/protected').set('Cookie', cookie);
    expect(response.status).toBe(401);
  });

  it('rate limits repeated failed login attempts', async () => {
    await createUser({ email: 'limited@example.com', password: 'Correct1!' });

    for (let i = 0; i < 5; i += 1) {
      const failed = await request(app).post('/api/auth/login').send({
        email: 'limited@example.com',
        password: 'WrongPass!',
      });
      expect(failed.status).toBe(401);
    }

    const blocked = await request(app).post('/api/auth/login').send({
      email: 'limited@example.com',
      password: 'WrongPass!',
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.reason).toBe('RATE_LIMITED');
  });
});
