# express-accept-available

Express middleware that implements the proposed IETF `Accept-Available` response header. It automatically intercepts `406 Not Acceptable` content negotiation failures, emits a standard `application/problem+json` error body, and injects a machine-readable list of valid alternative options.

It uses [RFC 9651 Structured Field Values] for predictable, optimized downstream serialization and the `rfc9457` package to produce RFC 9457 Problem Details bodies.

## Features

- **Zero Configuration**: Dynamically monitors `res.format()` to discover available capabilities at runtime.
- **Cache-Safe**: Automatically manages your `Vary` headers matrix to prevent proxy/CDN poisoning.
- **Micro-Footprint**: Only activates on negotiation faults, skipping standard successful runtimes.

## Installation

```bash
npm install express-accept-available
```

## Usage

Register the middleware globally. Write your standard idiomatic Express routes without modifying your business logic:

```javascript
import express from 'express';
import { dynamicAcceptAvailable } from 'express-accept-available';

const app = express();

// Apply capability monitoring globally
app.use(dynamicAcceptAvailable());

app.get('/api/v1/reports/102', (req, res) => {
  res.format({
    // If negotiation fails, these keys are extracted dynamically
    'application/json': () => res.json({ id: 102, data: "Financial Report" }),
    'application/x-protobuf': () => res.send(Buffer.from([0x08, 0x66]))
  });
});

app.listen(3000);
```

### Customizing the 406 response body

The middleware defaults to a standard `application/problem+json` error body, but you can override that behavior by supplying an `onNotAcceptable` hook. This lets an application define its own error representation while still receiving the `Accept-Available` header metadata.

```javascript
app.use(dynamicAcceptAvailable({
  onNotAcceptable: (_req, res) => {
    res.status(406).type('application/vnd.example.error+json').send({
      error: 'not acceptable'
    });
  }
}));
```

## Protocol Response Example

When a client submits an unfulfillable media preference (`Accept: application/xml`), the middleware returns a standard problem details response with `Accept-Available` metadata:

```http
HTTP/1.1 406 Not Acceptable
Content-Type: application/problem+json
Vary: Accept, Accept-Language, Accept-Encoding
Accept-Available: application/json;type="media", application/x-protobuf;type="media", br;type="enc", gzip;type="enc"

{"type":"about:blank","title":"Not Acceptable","status":406,"detail":"No acceptable representation available."}
```

## License

MIT