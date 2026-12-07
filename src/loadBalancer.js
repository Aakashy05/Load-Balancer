import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { Backend } from './backend.js';
import { CircuitState } from './circuitBreaker.js';
import { normalizeConfig } from './config.js';
import { proxyRequest } from './proxy.js';
import { createStrategy } from './strategies.js';

/**
 * HTTP reverse proxy that spreads requests over a pool of backends.
 *
 * Reserved paths, answered by the load balancer itself:
 *   GET /metrics  per-backend stats and latency percentiles (JSON)
 *   GET /health   200 if at least one backend's circuit is not open, else 503
 * Every other request is proxied.
 */
export class LoadBalancer {
  constructor(rawConfig) {
    this.config = normalizeConfig(rawConfig);
    this.strategy = createStrategy(this.config.strategy);
    this.backends = this.config.backends.map(
      (b) => new Backend(b, { circuitBreaker: this.config.circuitBreaker }),
    );
    this.agent = new http.Agent({
      keepAlive: true,
      maxSockets: this.config.maxSocketsPerBackend,
    });
    this.startedAt = Date.now();
    this.totals = { requests: 0, failed: 0, rejected: 0 };
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch((err) => {
        console.error('Unexpected error handling request:', err);
        if (!res.headersSent) res.writeHead(500).end('Internal Server Error\n');
        else res.destroy();
      });
    });
  }

  async handle(req, res) {
    const path = req.url.split('?')[0];
    if (req.method === 'GET' && path === '/metrics') {
      return sendJson(res, 200, this.metrics());
    }
    if (req.method === 'GET' && path === '/health') {
      const healthy = this.backends.filter((b) => b.breaker.state !== CircuitState.OPEN).length;
      return sendJson(res, healthy > 0 ? 200 : 503, {
        status: healthy > 0 ? 'ok' : 'unavailable',
        healthyBackends: healthy,
        totalBackends: this.backends.length,
      });
    }

    this.totals.requests++;
    const backend = this.strategy.pick(this.backends.filter((b) => b.isAvailable()));
    if (!backend) {
      this.totals.rejected++;
      req.resume(); // discard any request body
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '1' });
      res.end('Service Unavailable: no healthy backends\n');
      return;
    }

    backend.activeConnections++;
    const trial = backend.breaker.onRequest();
    const start = performance.now();
    let result;
    try {
      result = await proxyRequest(req, res, backend, {
        agent: this.agent,
        timeoutMs: this.config.requestTimeoutMs,
      });
    } finally {
      backend.activeConnections--;
    }
    const latencyMs = performance.now() - start;

    if (result.aborted) backend.breaker.onRelease(trial);
    else if (result.failed) backend.breaker.onFailure(trial);
    else backend.breaker.onSuccess(trial);

    backend.record({ ...result, latencyMs });
    if (result.failed) this.totals.failed++;
  }

  metrics() {
    return {
      strategy: this.strategy.name,
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      requests: {
        ...this.totals,
        inFlight: this.backends.reduce((sum, b) => sum + b.activeConnections, 0),
      },
      backends: this.backends.map((b) => b.toJSON()),
    };
  }

  /** Start listening. Resolves with the bound address ({ port, address, family }). */
  listen(port = this.config.port, host = this.config.host) {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        this.server.off('error', reject);
        resolve(this.server.address());
      });
    });
  }

  close() {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
      this.agent.destroy();
    });
  }
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}
