// P4-13 AUD-032: the API sends a content-security-policy, and the OpenAPI document and Swagger UI are served only when asked for
// (server.ts asks outside production). Owner: Vaibhav.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestApp } from './support/fake-auth';

const DOC_PATHS = ['/openapi.json', '/docs/', '/api-docs/', '/swagger/'];

describe('P4-13 AUD-032 API docs and content-security-policy', () => {
  it('TEST-AUD-032-01 every response carries a content-security-policy', async () => {
    const res = await request(createTestApp()).get('/health');
    expect(res.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(res.headers['content-security-policy']).toMatch(/object-src 'none'/);
  });

  it('TEST-AUD-032-02 without apiDocs (production) the docs and the OpenAPI document are not served', async () => {
    const app = createTestApp();
    for (const p of DOC_PATHS) {
      const res = await request(app).get(p);
      expect(res.status, p).toBe(404);
    }
  });

  it('TEST-AUD-032-03 with apiDocs (development) they are served, under the same policy', async () => {
    const app = createTestApp({ apiDocs: true });
    const spec = await request(app).get('/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toMatch(/^3\./);
    const ui = await request(app).get('/docs/');
    expect(ui.status).toBe(200);
    expect(ui.text).toContain('swagger-ui');
    expect(ui.headers['content-security-policy']).toMatch(/default-src 'self'/);
  });
});
