/**
 * Circuit Breaker + Retry — Shared Resilience Utilities
 *
 * Usage:
 *   const breaker = createCircuitBreaker({ name: 'payment-api', failureThreshold: 5, recoveryMs: 30000 });
 *   const result = await breaker.execute(() => fetch('https://payment.api/charge'));
 *
 * States:
 *   CLOSED    → Normal operation. Failures counted.
 *   OPEN      → Rejects all calls immediately (throws CircuitOpenError). Timer starts.
 *   HALF_OPEN → One probe call allowed. Success → CLOSED; Failure → OPEN.
 */

export const CircuitState = Object.freeze({
  CLOSED: "CLOSED",
  OPEN: "OPEN",
  HALF_OPEN: "HALF_OPEN"
});

export class CircuitOpenError extends Error {
  constructor(name) {
    super(`Circuit breaker '${name}' is OPEN — downstream is unavailable`);
    this.name = "CircuitOpenError";
    this.code = "CIRCUIT_OPEN";
  }
}

/**
 * Creates a circuit breaker instance.
 *
 * @param {{ name: string, failureThreshold?: number, recoveryMs?: number }} options
 * @returns {{ execute: function, getState: function, reset: function }}
 */
export function createCircuitBreaker({
  name = "unnamed",
  failureThreshold = 5,
  recoveryMs = 30_000
} = {}) {
  let state = CircuitState.CLOSED;
  let failureCount = 0;
  let openedAt = null;
  let halfOpenInFlight = false;

  function trip() {
    state = CircuitState.OPEN;
    openedAt = Date.now();
    halfOpenInFlight = false;
  }

  function reset() {
    state = CircuitState.CLOSED;
    failureCount = 0;
    openedAt = null;
    halfOpenInFlight = false;
  }

  function maybeTransitionToHalfOpen() {
    if (state === CircuitState.OPEN && openedAt !== null) {
      if (Date.now() - openedAt >= recoveryMs) {
        state = CircuitState.HALF_OPEN;
        halfOpenInFlight = false;
      }
    }
  }

  return {
    getState() {
      maybeTransitionToHalfOpen();
      return state;
    },

    reset,

    /**
     * Executes `fn` through the circuit breaker.
     * @param {() => Promise<any>} fn
     * @returns {Promise<any>}
     */
    async execute(fn) {
      maybeTransitionToHalfOpen();

      if (state === CircuitState.OPEN) {
        throw new CircuitOpenError(name);
      }

      if (state === CircuitState.HALF_OPEN) {
        if (halfOpenInFlight) {
          // Another probe is already in-flight — reject to avoid thundering herd
          throw new CircuitOpenError(name);
        }
        halfOpenInFlight = true;
      }

      try {
        const result = await fn();

        // Success → reset failure count; if HALF_OPEN → close the circuit
        failureCount = 0;
        if (state === CircuitState.HALF_OPEN) {
          reset();
        }

        return result;
      } catch (error) {
        // Don't count circuit-open errors as failures
        if (error instanceof CircuitOpenError) throw error;

        failureCount += 1;

        if (state === CircuitState.HALF_OPEN) {
          // Probe failed → stay / reopen
          trip();
        } else if (failureCount >= failureThreshold) {
          trip();
        }

        throw error;
      }
    }
  };
}
