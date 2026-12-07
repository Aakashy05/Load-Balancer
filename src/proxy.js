import http from 'node:http';

// Headers that apply to a single connection and must not be forwarded (RFC 9110 §7.6.1).
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

export function filterHeaders(headers) {
  const listed = String(headers.connection ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    if (HOP_BY_HOP.has(name) || listed.includes(name)) continue;
    out[name] = value;
  }
  return out;
}

export class UpstreamTimeoutError extends Error {
  constructor(ms) {
    super(`Upstream did not respond within ${ms}ms`);
    this.name = 'UpstreamTimeoutError';
  }
}

/**
 * Forward one client request to `backend` and stream the response back.
 *
 * Never rejects. Resolves with { status, failed, aborted, error }:
 *   failed   the backend was unreachable, timed out, broke mid-response, or answered 5xx
 *   aborted  the client disconnected first; says nothing about the backend's health
 *   error    set for connection-level problems (no complete response from the backend)
 */
export function proxyRequest(req, res, backend, { agent, timeoutMs }) {
  return new Promise((resolve) => {
    let settled = false;
    let clientGone = false;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      resolve({ status: null, failed: false, aborted: false, error: null, ...result });
    };

    const headers = filterHeaders(req.headers);
    const clientIp = req.socket.remoteAddress ?? '';
    headers['x-forwarded-for'] = headers['x-forwarded-for']
      ? `${headers['x-forwarded-for']}, ${clientIp}`
      : clientIp;
    if (req.headers.host && !headers['x-forwarded-host']) {
      headers['x-forwarded-host'] = req.headers.host;
    }
    headers['x-forwarded-proto'] ??= 'http';
    headers.host = backend.url.host;

    const upstream = http.request({
      hostname: backend.url.hostname,
      port: backend.url.port,
      method: req.method,
      path: req.url,
      headers,
      agent,
    });

    upstream.setTimeout(timeoutMs, () => upstream.destroy(new UpstreamTimeoutError(timeoutMs)));

    upstream.on('response', (upRes) => {
      const status = upRes.statusCode;
      const responseHeaders = filterHeaders(upRes.headers);
      if (upRes.statusMessage) res.writeHead(status, upRes.statusMessage, responseHeaders);
      else res.writeHead(status, responseHeaders);
      upRes.pipe(res);

      upRes.on('end', () => settle({ status, failed: status >= 500 }));
      upRes.on('error', (error) => {
        if (clientGone) return settle({ aborted: true });
        // Headers are already sent, so the only honest signal left is to cut the connection.
        res.destroy(error);
        settle({ status, failed: true, error });
      });
    });

    upstream.on('error', (error) => {
      if (clientGone) return settle({ aborted: true });
      if (res.headersSent) {
        res.destroy(error);
        return settle({ status: res.statusCode, failed: true, error });
      }
      const timedOut = error instanceof UpstreamTimeoutError;
      const status = timedOut ? 504 : 502;
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(timedOut ? 'Gateway Timeout\n' : 'Bad Gateway\n');
      settle({ status, failed: true, error });
    });

    // The client went away before we finished: stop the upstream request too.
    res.on('close', () => {
      if (res.writableFinished) return;
      clientGone = true;
      upstream.destroy();
      settle({ aborted: true });
    });

    req.on('error', () => upstream.destroy());
    req.pipe(upstream);
  });
}
