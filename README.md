# Load Balancer

An HTTP reverse proxy / load balancer written in plain Node.js, using only the built-in
`http` module and no external dependencies.

- **Strategies:** least-connections (weighted), smooth weighted round-robin, plain round-robin
- **Circuit breaker** per backend: failing backends are taken out of rotation and
  retried after a cool-down
- **`/metrics`** endpoint with per-backend request counts, failures, circuit state and
  latency percentiles (p50 / p95 / p99)
- **`/health`** endpoint
- Simulated backend servers to run it against

## Requirements

- [Node.js](https://nodejs.org/) 20 or newer

There is nothing to install: the project has no dependencies, so `npm install` is not needed.

## Run it

You need two terminals, both opened in the project folder.

**Terminal 1: start some backends.** These are simulated servers that answer every
request after a fixed delay:

```powershell
npm run backends
```

This starts three backends, matching `config.json`:

```
backend on http://localhost:3001  latency 1ms  concurrency 8
backend on http://localhost:3002  latency 1ms  concurrency 8
backend on http://localhost:3003  latency 5ms  concurrency 8
```

**Terminal 2: start the load balancer.**

```powershell
npm start
```

```
Load balancer listening on http://localhost:8000
  strategy: least-connections
  backend:  http://localhost:3001 (weight 1)
  backend:  http://localhost:3002 (weight 1)
  backend:  http://localhost:3003 (weight 1)
  metrics:  http://localhost:8000/metrics
```

Press `Ctrl+C` in each terminal to stop.

## Try it

Send requests through the load balancer. Each response has an `x-backend` header naming
the backend that served it:

```powershell
curl.exe -i http://localhost:8000/hello
```

Open these in a browser:

- <http://localhost:8000/metrics>: per-backend stats
- <http://localhost:8000/health>: `200` while at least one backend is usable, otherwise `503`

**See the circuit breaker work:** stop the backends in Terminal 1 (`Ctrl+C`) and keep
sending requests. Each dead backend returns `502 Bad Gateway` until it has failed 5
times in a row. Then its circuit opens and it is skipped, and when every backend is out
the balancer answers `503 Service Unavailable`. Start the backends again: after the
10-second cool-down, one trial request is let through, and if it succeeds the backend is
back in rotation. You can watch the `circuit.state` field change in `/metrics`.

### Example `/metrics` output

```json
{
  "strategy": "least-connections",
  "uptimeSeconds": 42,
  "requests": { "requests": 25, "failed": 5, "rejected": 0, "inFlight": 0 },
  "backends": [
    {
      "url": "http://localhost:3001",
      "weight": 1,
      "activeConnections": 0,
      "circuit": { "state": "closed", "consecutiveFailures": 0, "timesOpened": 0 },
      "requests": 9,
      "failures": 0,
      "aborted": 0,
      "statusCodes": { "2xx": 9 },
      "latencyMs": { "samples": 9, "mean": 3.9, "max": 5.5, "p50": 3.8, "p95": 5.5, "p99": 5.5 }
    }
  ]
}
```

Latency percentiles cover the most recent 2048 requests per backend.

## Configuration

The load balancer reads `config.json` by default. To use another file, pass its path:
`node src/index.js my-config.json`.

```json
{
  "port": 8000,
  "strategy": "least-connections",
  "requestTimeoutMs": 10000,
  "maxSocketsPerBackend": 256,
  "circuitBreaker": {
    "failureThreshold": 5,
    "cooldownMs": 10000,
    "halfOpenMaxRequests": 1
  },
  "backends": [
    { "url": "http://localhost:3001", "weight": 1 },
    { "url": "http://localhost:3002", "weight": 1 },
    { "url": "http://localhost:3003", "weight": 1 }
  ]
}
```

| Setting | Meaning |
| --- | --- |
| `port` | Port the load balancer listens on (default `8000`) |
| `host` | Optional interface to bind; by default it listens on all interfaces (IPv4 and IPv6) |
| `strategy` | `least-connections`, `weighted-round-robin` or `round-robin` |
| `requestTimeoutMs` | If a backend sends nothing for this long, the client gets `504 Gateway Timeout` |
| `maxSocketsPerBackend` | Maximum open connections to each backend (connections are kept alive and reused) |
| `circuitBreaker.failureThreshold` | Consecutive failures that open a backend's circuit |
| `circuitBreaker.cooldownMs` | How long an open circuit stays open before a trial request |
| `circuitBreaker.halfOpenMaxRequests` | How many trial requests may run at once after the cool-down |
| `backends[].url` | Backend address: `http://host:port`, with no path |
| `backends[].weight` | Relative capacity, used by the weighted strategies (default `1`) |

A failure is a connection error, a timeout, a response cut off mid-way, or a `5xx`
status. `4xx` responses are passed through and do not count as failures.

You can override the port and strategy with environment variables without editing the
file:

```powershell
$env:PORT = "9000"; $env:STRATEGY = "round-robin"; npm start
```

### Pointing it at your own servers

Replace the `backends` list with your servers' addresses, e.g.
`{ "url": "http://localhost:5000" }`. Every request path is forwarded unchanged, except
`GET /metrics` and `GET /health`, which the load balancer answers itself.

### Custom simulated backends

`npm run backends` accepts `port:latencyMs[:concurrency]` arguments:

```powershell
npm run backends -- 3001:2 3002:2:4 3003:20:4
```

`concurrency` is how many requests a backend works on at once; extra requests wait in a
queue. The default is unlimited.

## Strategies

| Strategy | How it picks a backend |
| --- | --- |
| `round-robin` | Each available backend in turn; ignores weights |
| `weighted-round-robin` | Smooth weighted round-robin (the nginx algorithm). Weights `5,1,1` give `a a b a c a a`: proportional and interleaved |
| `least-connections` | The backend with the lowest `(activeConnections + 1) / weight`. Slow backends hold connections longer, so they automatically get less traffic |

Backends whose circuit is open are skipped by every strategy.

## Project structure

```
config.json             Default configuration
src/
  index.js              Entry point: loads config, starts the server, handles Ctrl+C
  loadBalancer.js       HTTP server, backend selection, /metrics and /health
  proxy.js              Forwards a request to a backend and streams the response back
  strategies.js         round-robin, weighted round-robin, least-connections
  circuitBreaker.js     Closed / open / half-open state machine per backend
  backend.js            Per-backend state: connections, circuit breaker, stats
  metrics.js            Sliding-window latency percentiles
  config.js             Config defaults and validation
backends/
  backend.js            Simulated backend (fixed latency, limited concurrency)
  start.js              Starts simulated backends (npm run backends)
```

## Limitations

- HTTP only: no HTTPS to clients or backends, and no WebSocket or `Upgrade` proxying.
- Backend health is learned only from real traffic, through the circuit breaker; there
  are no active background health checks.
- Failed requests are not retried on another backend.
- Stats are kept in memory and reset when the process restarts.
