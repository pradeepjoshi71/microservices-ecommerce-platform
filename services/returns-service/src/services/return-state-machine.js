/**
 * Return Request State Machine (R5)
 *
 * Valid transitions:
 *   REQUESTED  → APPROVED    (approve)
 *   REQUESTED  → REJECTED    (reject)
 *   APPROVED   → PROCESSING  (beginProcessing)
 *   PROCESSING → COMPLETED   (complete)
 *
 * All other transitions throw an error.
 */

export const RETURN_STATUS = {
  REQUESTED: "REQUESTED",
  APPROVED: "APPROVED",
  PROCESSING: "PROCESSING",
  COMPLETED: "COMPLETED",
  REJECTED: "REJECTED"
};

const TRANSITIONS = {
  approve: { from: RETURN_STATUS.REQUESTED, to: RETURN_STATUS.APPROVED },
  reject: { from: RETURN_STATUS.REQUESTED, to: RETURN_STATUS.REJECTED },
  beginProcessing: { from: RETURN_STATUS.APPROVED, to: RETURN_STATUS.PROCESSING },
  complete: { from: RETURN_STATUS.PROCESSING, to: RETURN_STATUS.COMPLETED }
};

/**
 * Validate and return the next status for a given action.
 *
 * @param {string} currentStatus - The current return_status value.
 * @param {string} action        - One of: approve | reject | beginProcessing | complete
 * @returns {string} The next status string.
 * @throws {Error} If the transition is not permitted.
 */
export function transition(currentStatus, action) {
  const rule = TRANSITIONS[action];

  if (!rule) {
    throw new Error(`Unknown return action: "${action}"`);
  }

  if (currentStatus !== rule.from) {
    throw new Error(
      `Invalid transition: cannot "${action}" a return that is in status "${currentStatus}". ` +
      `Expected status "${rule.from}".`
    );
  }

  return rule.to;
}

/**
 * Check whether a given status is terminal (no further transitions possible).
 */
export function isTerminal(status) {
  return status === RETURN_STATUS.COMPLETED || status === RETURN_STATUS.REJECTED;
}
