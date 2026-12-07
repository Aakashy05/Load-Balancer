import { CircuitBreaker } from './circuitBreaker.js';
import { LatencyWindow } from './metrics.js';

/** One upstream server plus its live state: connections, circuit breaker and stats. */
export class Backend {
  constructor({ url, weight = 1 }, { circuitBreaker = {}, latencyWindowSize = 2048 } = {}) {
    this.url = new URL(url);
    this.name = this.url.origin;
    this.weight = weight;
    this.activeConnections = 0;
    this.breaker = new CircuitBreaker(circuitBreaker);

    this.requests = 0;
    this.failures = 0;
    this.aborted = 0;
    this.statusCodes = {};
    this.latency = new LatencyWindow(latencyWindowSize);
  }

  isAvailable() {
    return this.breaker.canRequest();
  }

  /** Record the outcome of one proxied request. */
  record({ status, failed, aborted, error, latencyMs }) {
    this.requests++;
    if (aborted) {
      this.aborted++;
      return;
    }
    if (failed) this.failures++;
    if (status) {
      const bucket = `${Math.floor(status / 100)}xx`;
      this.statusCodes[bucket] = (this.statusCodes[bucket] ?? 0) + 1;
    }
    // Only responses the backend actually produced count towards its latency;
    // connection errors and timeouts would distort the percentiles.
    if (!error) this.latency.record(latencyMs);
  }

  toJSON() {
    return {
      url: this.name,
      weight: this.weight,
      activeConnections: this.activeConnections,
      circuit: this.breaker.toJSON(),
      requests: this.requests,
      failures: this.failures,
      aborted: this.aborted,
      statusCodes: this.statusCodes,
      latencyMs: this.latency.snapshot(),
    };
  }
}
