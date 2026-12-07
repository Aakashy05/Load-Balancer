import { readFile } from 'node:fs/promises';
import { STRATEGIES } from './strategies.js';

export const DEFAULTS = Object.freeze({
  port: 8000,
  host: undefined, // all interfaces, IPv4 and IPv6
  strategy: 'least-connections',
  requestTimeoutMs: 10_000,
  maxSocketsPerBackend: 256,
  circuitBreaker: {
    failureThreshold: 5,
    cooldownMs: 10_000,
    halfOpenMaxRequests: 1,
  },
  backends: [],
});

const isPositive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const isPositiveInt = (n) => Number.isInteger(n) && n > 0;

/** Merge a raw config object with defaults and validate it. Throws on invalid input. */
export function normalizeConfig(raw = {}) {
  const config = {
    ...DEFAULTS,
    ...raw,
    circuitBreaker: { ...DEFAULTS.circuitBreaker, ...(raw.circuitBreaker ?? {}) },
  };

  const errors = [];

  if (!Number.isInteger(config.port) || config.port < 0 || config.port > 65535) {
    errors.push('port must be an integer between 0 and 65535');
  }
  if (!STRATEGIES.includes(config.strategy)) {
    errors.push(`strategy must be one of: ${STRATEGIES.join(', ')}`);
  }
  if (!isPositive(config.requestTimeoutMs)) errors.push('requestTimeoutMs must be > 0');
  if (!isPositiveInt(config.maxSocketsPerBackend)) {
    errors.push('maxSocketsPerBackend must be a positive integer');
  }

  const cb = config.circuitBreaker;
  if (!isPositiveInt(cb.failureThreshold)) {
    errors.push('circuitBreaker.failureThreshold must be a positive integer');
  }
  if (!(typeof cb.cooldownMs === 'number' && cb.cooldownMs >= 0)) {
    errors.push('circuitBreaker.cooldownMs must be >= 0');
  }
  if (!isPositiveInt(cb.halfOpenMaxRequests)) {
    errors.push('circuitBreaker.halfOpenMaxRequests must be a positive integer');
  }

  if (!Array.isArray(config.backends) || config.backends.length === 0) {
    errors.push('backends must be a non-empty array');
  } else {
    config.backends = config.backends.map((b, i) => {
      const backend = typeof b === 'string' ? { url: b } : { ...b };
      backend.weight ??= 1;
      let url;
      try {
        url = new URL(backend.url);
      } catch {
        errors.push(`backends[${i}].url is not a valid URL: ${backend.url}`);
        return backend;
      }
      if (url.protocol !== 'http:') errors.push(`backends[${i}].url must use http://`);
      if (url.pathname !== '/' || url.search) {
        errors.push(`backends[${i}].url must not have a path or query (got ${backend.url})`);
      }
      if (!isPositive(backend.weight)) errors.push(`backends[${i}].weight must be > 0`);
      return backend;
    });
  }

  if (errors.length) throw new Error(`Invalid config:\n  - ${errors.join('\n  - ')}`);
  return config;
}

/** Read a JSON config file, apply PORT / STRATEGY env overrides, and validate. */
export async function loadConfig(path, env = process.env) {
  const raw = JSON.parse(await readFile(path, 'utf8'));
  if (env.PORT !== undefined) raw.port = Number(env.PORT);
  if (env.STRATEGY) raw.strategy = env.STRATEGY;
  return normalizeConfig(raw);
}
