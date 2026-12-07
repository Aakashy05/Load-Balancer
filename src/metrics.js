/**
 * Nearest-rank percentile of an ascending-sorted array.
 * Returns null for an empty array.
 */
export function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index];
}

const round = (n) => Math.round(n * 1000) / 1000;

/**
 * Sliding window of the most recent `size` latency samples (ms).
 * Percentiles are computed over the window, so they reflect recent behaviour.
 */
export class LatencyWindow {
  constructor(size = 2048) {
    this.size = size;
    this.samples = new Float64Array(size);
    this.count = 0;
    this.next = 0;
    this.sum = 0;
  }

  record(ms) {
    if (this.count === this.size) {
      this.sum -= this.samples[this.next];
    } else {
      this.count++;
    }
    this.samples[this.next] = ms;
    this.sum += ms;
    this.next = (this.next + 1) % this.size;
  }

  snapshot(percentiles = [50, 95, 99]) {
    const result = { samples: this.count, mean: null, max: null };
    for (const p of percentiles) result[`p${p}`] = null;
    if (this.count === 0) return result;

    // Float64Array#sort sorts numerically.
    const sorted = this.samples.slice(0, this.count).sort();
    result.mean = round(this.sum / this.count);
    result.max = round(sorted[sorted.length - 1]);
    for (const p of percentiles) result[`p${p}`] = round(percentile(sorted, p));
    return result;
  }
}
