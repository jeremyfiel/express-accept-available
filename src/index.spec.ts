import { describe, it, expect } from 'vitest';
import express, { Response, Request } from 'express';
import request from 'supertest';
import { buildAcceptAvailableHeader, dynamicAcceptAvailable } from './index.js'; // Paths map to your local TS source

// Helper factory to initialize an isolated test instance for each case
const createTestApp = (options = {}) => {
  const app = express();
  app.use(dynamicAcceptAvailable(options));
  
  app.get('/test-route', (req, res) => {
    res.format({
      'application/json': () => res.json({ status: 'ok' }),
      'application/x-protobuf': () => res.send(Buffer.from([0x08, 0x66]))
    });
  });
  
  return app;
};

describe('Accept-Available Middleware E2E Tests', () => {
  it('should pass transparently when client requests a supported format', async () => {
    const app = createTestApp();
    
    const response = await request(app)
      .get('/test-route')
      .set('Accept', 'application/json');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.headers['accept-available']).toBeUndefined(); // Should not bleed into 200s
  });

  it('should return application/problem+json for unsupported mediatype requests when no acceptable representation exists', async () => {
    const app = createTestApp();
    
    const response = await request(app)
      .get('/test-route')
      .set('Accept', 'application/xml');

    expect(response.status).toBe(406);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.body).toEqual({
      type: 'about:blank#not-acceptable',
      title: 'Not Acceptable',
      status: 406,
      detail: 'No acceptable representation available.'
    });
  });

  it('should allow a custom not-acceptable handler to define the response body', async () => {
    const app = express();
    app.use(dynamicAcceptAvailable({
      onNotAcceptable: (_req, res) => {
        res.status(406).type('application/vnd.example.error+json').send({ error: 'custom' });
      }
    }));

    app.get('/test-route', (req, res) => {
      res.format({
        'application/json': () => res.json({ status: 'ok' }),
        'application/x-protobuf': () => res.send(Buffer.from([0x08, 0x66]))
      });
    });

    const response = await request(app)
      .get('/test-route')
      .set('Accept', 'application/xml');

    expect(response.status).toBe(406);
    expect(response.headers['content-type']).toContain('application/vnd.example.error+json');
    expect(response.body).toEqual({ error: 'custom' });
  });

  it('should return exact structured field values in the Accept-Available header on 406', async () => {
    const app = createTestApp();
    
    const response = await request(app)
      .get('/test-route')
      .set('Accept', 'application/xml')
      .set('Accept-Encoding', 'gzip, br'); // Inform system of mock encoding limits

    expect(response.headers['accept-available']).toBeDefined();
    
    const headerValue = response.headers['accept-available'] as string;
    
    // Assert structural formatting tokens are present inline
    expect(headerValue).toContain('application/json;type="media"');
    expect(headerValue).toContain('application/x-protobuf;type="media"');
    expect(headerValue).toContain('gzip;type="enc"');
    expect(headerValue).toContain('br;type="enc"');
  });

  it('should include supported language options when Accept-Language negotiation fails', async () => {
    const app = createTestApp({ supportedLanguages: ['en', 'es'] });

    const response = await request(app)
      .get('/test-route')
      .set('Accept', 'application/json')
      .set('Accept-Language', 'ja');

    expect(response.status).toBe(406);
    expect(response.headers['accept-available']).toBeDefined();
    expect(response.headers['vary']).toBe('Accept, Accept-Language, Accept-Encoding');

    const headerValue = response.headers['accept-available'] as string;
    expect(headerValue).toContain('application/json;type="media"');
    expect(headerValue).toContain('application/x-protobuf;type="media"');
    expect(headerValue).toContain('"en";type="lang"');
    expect(headerValue).toContain('"es";type="lang"');
  });

  it('should include supported charset options when Accept-Charset negotiation fails', async () => {
    const app = createTestApp({ supportedCharsets: ['utf-8', 'iso-8859-1'] });

    const response = await request(app)
      .get('/test-route')
      .set('Accept', 'application/json')
      .set('Accept-Charset', 'utf-16');

    expect(response.status).toBe(406);
    expect(response.headers['accept-available']).toBeDefined();
    expect(response.headers['vary']).toBe('Accept, Accept-Language, Accept-Encoding, Accept-Charset');

    const headerValue = response.headers['accept-available'] as string;
    expect(headerValue).toContain('application/json;type="media"');
    expect(headerValue).toContain('application/x-protobuf;type="media"');
    expect(headerValue).toContain('utf-8;type="charset"');
    expect(headerValue).toContain('iso-8859-1;type="charset"');
  });

  it('should include both language and charset options when Accept-Language and Accept-Charset negotiation fail together', async () => {
    const app = createTestApp({
      supportedLanguages: ['en', 'es'],
      supportedCharsets: ['utf-8', 'iso-8859-1']
    });

    const response = await request(app)
      .get('/test-route')
      .set('Accept', 'application/json')
      .set('Accept-Language', 'ja')
      .set('Accept-Charset', 'utf-16');

    expect(response.status).toBe(406);
    expect(response.headers['accept-available']).toBeDefined();
    expect(response.headers['vary']).toBe('Accept, Accept-Language, Accept-Encoding, Accept-Charset');

    const headerValue = response.headers['accept-available'] as string;
    expect(headerValue).toContain('application/json;type="media"');
    expect(headerValue).toContain('application/x-protobuf;type="media"');
    expect(headerValue).toContain('"en";type="lang"');
    expect(headerValue).toContain('"es";type="lang"');
    expect(headerValue).toContain('utf-8;type="charset"');
    expect(headerValue).toContain('iso-8859-1;type="charset"');
  });

  it('should build a quoted Accept-Available string for known media types and encodings', () => {
    const requestStub = {
      acceptsEncodings: (encoding: string) => (encoding === 'gzip' || encoding === 'br' ? encoding : false)
    } as unknown as Request;

    const header = buildAcceptAvailableHeader(requestStub, ['application/json', 'application/x-protobuf']);

    expect(header).toBe(
      'application/json;type="media", application/x-protobuf;type="media", gzip;type="enc", br;type="enc"'
    );
  });

  it('should preserve cache safety parameters by applying the full Vary matrix', async () => {
    const app = createTestApp();
    
    const response = await request(app)
      .get('/test-route')
      .set('Accept', 'text/html');

    expect(response.headers['vary']).toBe('Accept, Accept-Language, Accept-Encoding');
  });
});