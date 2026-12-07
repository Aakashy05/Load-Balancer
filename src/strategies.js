/**
 * Load-balancing strategies. Each has `pick(candidates)` which receives the backends
 * that are currently available (circuit not open) and returns one, or null if empty.
 */

const WRAP = 1_000_000_000;

/** Plain round-robin: every available backend in turn, ignoring weights. */
export class RoundRobin {
  name = 'round-robin';
  #next = 0;

  pick(candidates) {
    if (candidates.length === 0) return null;
    const backend = candidates[this.#next % candidates.length];
    this.#next = (this.#next + 1) % WRAP;
    return backend;
  }
}

/**
 * Smooth weighted round-robin (the algorithm nginx uses).
 * Over any window of sum(weights) picks each backend is chosen `weight` times,
 * and picks are interleaved instead of bunched: weights 5,1,1 give a a b a c a a.
 */
export class WeightedRoundRobin {
  name = 'weighted-round-robin';
  #current = new Map();

  pick(candidates) {
    if (candidates.length === 0) return null;
    let total = 0;
    let best = null;
    let bestWeight = -Infinity;
    for (const backend of candidates) {
      const current = (this.#current.get(backend) ?? 0) + backend.weight;
      this.#current.set(backend, current);
      total += backend.weight;
      if (current > bestWeight) {
        best = backend;
        bestWeight = current;
      }
    }
    this.#current.set(best, bestWeight - total);
    return best;
  }
}

/**
 * Weighted least-connections: picks the backend with the lowest
 * (activeConnections + 1) / weight, i.e. the one that would be least loaded relative
 * to its capacity after taking this request. Slow backends hold connections longer,
 * so they are naturally sent less traffic. Ties rotate so idle backends share load.
 */
export class LeastConnections {
  name = 'least-connections';
  #offset = 0;

  pick(candidates) {
    const n = candidates.length;
    if (n === 0) return null;
    const start = this.#offset % n;
    this.#offset = (this.#offset + 1) % WRAP;

    let best = null;
    let bestScore = Infinity;
    for (let k = 0; k < n; k++) {
      const backend = candidates[(start + k) % n];
      const score = (backend.activeConnections + 1) / backend.weight;
      if (score < bestScore) {
        best = backend;
        bestScore = score;
      }
    }
    return best;
  }
}

const STRATEGY_CLASSES = {
  'round-robin': RoundRobin,
  'weighted-round-robin': WeightedRoundRobin,
  'least-connections': LeastConnections,
};

export const STRATEGIES = Object.keys(STRATEGY_CLASSES);

export function createStrategy(name) {
  const Strategy = STRATEGY_CLASSES[name];
  if (!Strategy) {
    throw new Error(`Unknown strategy "${name}". Use one of: ${STRATEGIES.join(', ')}`);
  }
  return new Strategy();
}
