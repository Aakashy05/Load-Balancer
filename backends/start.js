#!/usr/bin/env node
/**
 * Start simulated backends.
 *
 *   node backends/start.js [port:latencyMs[:concurrency]] ...
 *
 * With no arguments, starts the three backends that config.json points at:
 * 3001 and 3002 (1 ms) and 3003 (5 ms), each handling 8 requests at a time.
 */
import { createBackend } from './backend.js';

const DEFAULT_SPECS = ['3001:1:8', '3002:1:8', '3003:5:8'];

function parseSpec(spec) {
  const [port, latencyMs = '1', concurrency = 'Infinity'] = spec.split(':');
  const parsed = { port: Number(port), latencyMs: Number(latencyMs), concurrency: Number(concurrency) };
  if (!Number.isInteger(parsed.port) || parsed.port <= 0 || !(parsed.latencyMs >= 0) || !(parsed.concurrency > 0)) {
    throw new Error(`Bad backend spec "${spec}". Expected port:latencyMs[:concurrency]`);
  }
  return parsed;
}

const specs = (process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_SPECS).map(parseSpec);

const servers = specs.map((spec) => {
  const server = createBackend({ name: `backend-${spec.port}`, ...spec });
  server.on('error', (err) => {
    console.error(`Could not start backend on port ${spec.port}: ${err.message}`);
    process.exit(1);
  });
  server.listen(spec.port, () => {
    const limit = Number.isFinite(spec.concurrency) ? spec.concurrency : 'unlimited';
    console.log(`backend on http://localhost:${spec.port}  latency ${spec.latencyMs}ms  concurrency ${limit}`);
  });
  return server;
});

const stop = () => {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
