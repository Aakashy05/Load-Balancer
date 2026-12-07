export const CircuitState = Object.freeze({
  CLOSED: 'closed',
  OPEN: 'open',
  HALF_OPEN: 'half-open',
});

/**
 * Per-backend circuit breaker.
 *
 *   CLOSED    Requests flow normally; consecutive failures are counted.
 *   OPEN      After `failureThreshold` consecutive failures the backend is skipped
 *             for `cooldownMs`.
 *   HALF_OPEN After the cooldown, up to `halfOpenMaxRequests` trial requests are let
 *             through. A trial success closes the circuit; a trial failure re-opens it.
 *
 * Usage per request:
 *   if (breaker.canRequest()) {
 *     const trial = breaker.onRequest();
 *     ...send...
 *     breaker.onSuccess(trial) | breaker.onFailure(trial) | breaker.onRelease(trial)
 *   }
 *
 * `trial` marks whether the request was a half-open probe, so results of requests
 * that started before the circuit changed state are not mistaken for probe results.
 */
export class CircuitBreaker {
  constructor({
    failureThreshold = 5,
    cooldownMs = 10_000,
    halfOpenMaxRequests = 1,
    now = Date.now,
  } = {}) {
    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.halfOpenMaxRequests = halfOpenMaxRequests;
    this.now = now;

    this.state = CircuitState.CLOSED;
    this.consecutiveFailures = 0;
    this.openedAt = 0;
    this.halfOpenInFlight = 0;
    this.timesOpened = 0;
  }

  /** True if a request may be sent to the backend right now. */
  canRequest() {
    if (this.state === CircuitState.OPEN) {
      if (this.now() - this.openedAt < this.cooldownMs) return false;
      this.state = CircuitState.HALF_OPEN;
      this.halfOpenInFlight = 0;
    }
    if (this.state === CircuitState.HALF_OPEN) {
      return this.halfOpenInFlight < this.halfOpenMaxRequests;
    }
    return true;
  }

  /** Call when a request is sent. Returns true if it is a half-open trial. */
  onRequest() {
    if (this.state !== CircuitState.HALF_OPEN) return false;
    this.halfOpenInFlight++;
    return true;
  }

  onSuccess(trial = false) {
    if (trial) {
      this.#endTrial();
      if (this.state === CircuitState.HALF_OPEN) this.#close();
      return;
    }
    if (this.state === CircuitState.CLOSED) this.consecutiveFailures = 0;
  }

  onFailure(trial = false) {
    if (trial) {
      this.#endTrial();
      if (this.state === CircuitState.HALF_OPEN) this.#open();
      return;
    }
    // A late result from a request sent before the circuit opened changes nothing.
    if (this.state !== CircuitState.CLOSED) return;
    this.consecutiveFailures++;
    if (this.consecutiveFailures >= this.failureThreshold) this.#open();
  }

  /** The request ended without a verdict (e.g. the client disconnected). */
  onRelease(trial = false) {
    if (trial) this.#endTrial();
  }

  toJSON() {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      timesOpened: this.timesOpened,
    };
  }

  #endTrial() {
    this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
  }

  #open() {
    this.state = CircuitState.OPEN;
    this.openedAt = this.now();
    this.consecutiveFailures = 0;
    this.halfOpenInFlight = 0;
    this.timesOpened++;
  }

  #close() {
    this.state = CircuitState.CLOSED;
    this.consecutiveFailures = 0;
    this.halfOpenInFlight = 0;
  }
}
