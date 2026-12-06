/**
 * Decide when a remembered company gateway session must re-login on admit.
 *
 * ValidateToken runs before the workspace opens. An expired answer clears the
 * local remember-me copy and returns the user to the welcome card. Transport
 * failures stay on `admit` so a temporary outage does not bounce a signed-in user.
 * In-session expiry is detected only when an API call is rejected (Host IPC),
 * not by a timer.
 */

import type { SoftGatewayTokenProbe } from './model-gateway.ts'

export type RememberedSessionAdmitDecision = 'admit' | 'relogin'

/**
 * Map a ValidateToken soft probe to the admit gate.
 * @param probe - result of {@link softValidateStoredGatewayToken}.
 */
export function decideRememberedSessionAdmit(probe: SoftGatewayTokenProbe): RememberedSessionAdmitDecision {
  return probe === 'expired' ? 'relogin' : 'admit'
}
