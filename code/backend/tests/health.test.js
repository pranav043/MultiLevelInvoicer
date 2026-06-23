import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { cleanupTempDirs, createIsolatedTestApp } from './helpers/test-app.js';

let app;
let close;

beforeAll(async () => {
  const bundle = await createIsolatedTestApp();
  app = bundle.app;
  close = bundle.close;
});

afterAll(() => {
  close();
  cleanupTempDirs();
});

describe('Health Check', () => {
  it('should return 200 OK', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.timestamp).toBeDefined();
  });

  it('should include correlation ID', async () => {
    const response = await request(app).get('/api/health');
    expect(response.get('x-correlation-id')).toBeDefined();
  });
});

describe('404 Handler', () => {
  it('should return 404 for unknown routes', async () => {
    const response = await request(app).get('/api/unknown');
    expect(response.status).toBe(404);
    expect(response.body.error).toBe('Not Found');
  });
});

describe('Correlation ID', () => {
  it('should propagate correlation ID from request', async () => {
    const customId = '550e8400-e29b-41d4-a716-446655440000';
    const response = await request(app).get('/api/health').set('x-correlation-id', customId);
    expect(response.get('x-correlation-id')).toBe(customId);
  });
});
