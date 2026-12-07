# Load Balancer

A reverse proxy / load balancer built with Node.js and the built-in `http` module.

> Work in progress.

## Planned features

- **Reverse proxy** that forwards HTTP requests to a pool of backend servers
- **Load-balancing strategies**
  - Least connections
  - Weighted round-robin
- **Circuit breaker** per backend, so failing backends are taken out of rotation
  and retried after a cool-down
- **`/metrics` endpoint** with per-backend request counts and latency
  percentiles (p50 / p95 / p99)
- **Benchmark** comparing least-connections against plain round-robin when
  backends have skewed latency (1–5 ms), measuring p99 latency

## Tech

- Node.js (`http` module, no proxy libraries)
