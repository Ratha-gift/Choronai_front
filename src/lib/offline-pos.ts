/** The page that keeps working without a connection. */
export const POS_PATH = "/pos";

/**
 * Offline mode only supports selling in the POS, so other pages hand over to
 * it instead of showing empty back-office data.
 */
export function shouldOpenPos(
  pathname: string,
  offline: boolean,
  canSell: boolean,
) {
  return offline && canSell && pathname !== POS_PATH;
}
