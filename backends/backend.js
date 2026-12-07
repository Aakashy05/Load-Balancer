import http from 'node:http';

/**
 * A simulated backend server to run the load balancer against.
 *
 * Each request takes about `latencyMs`, and at most `concurrency` requests are worked on
 * at once; the rest wait in a queue, like a server with a fixed number of workers.
 *
 * Responses are JSON echoing what the backend received. `GET /status/<code>` answers
 * with that status code instead of 200, e.g. /status/500 to simulate an error.
 */
export function createBackend({ name = 'backend', latencyMs = 1, concurrency = Infinity } = {}) {
  let active = 0;
  const queue = [];

  function runNext() {
    while (active < concurrency && queue.length > 0) queue.shift()();
  }

  return http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      queue.push(() => {
        active++;
        setTimeout(() => {
          active--;
          const match = /^\/status\/(\d{3})\b/.exec(req.url);
          const status = match ? Number(match[1]) : 200;
          const body = JSON.stringify({
            backend: name,
            method: req.method,
            url: req.url,
            headers: req.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
          res.writeHead(status, {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
            'x-backend': name,
          });
          res.end(body);
          runNext();
        }, latencyMs);
      });
      runNext();
    });
  });
}
