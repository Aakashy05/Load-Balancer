#!/usr/bin/env node
import { loadConfig } from './config.js';
import { LoadBalancer } from './loadBalancer.js';

const configPath = process.argv[2] ?? process.env.CONFIG ?? 'config.json';

let config;
try {
  config = await loadConfig(configPath);
} catch (err) {
  console.error(`Failed to load config from ${configPath}: ${err.message}`);
  process.exit(1);
}

const lb = new LoadBalancer(config);
const { port } = await lb.listen();

console.log(`Load balancer listening on http://localhost:${port}`);
console.log(`  strategy: ${config.strategy}`);
for (const b of config.backends) console.log(`  backend:  ${b.url} (weight ${b.weight})`);
console.log(`  metrics:  http://localhost:${port}/metrics`);

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  await lb.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
