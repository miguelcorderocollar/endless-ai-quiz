/** The dev Convex deployment (docs/deployment.md). The production host is `moonlit-blackbird-812`. */
export const DEV_DEPLOYMENT_NAME = "careful-salmon-552";

/**
 * True for a URL on the dev deployment. Matches the deployment name, not
 * `.convex.cloud`: production is on `.convex.cloud` too, so a suffix test would
 * flag every production release as pointing at dev.
 */
export function isDevDeploymentUrl(url: string): boolean {
  return url.includes(DEV_DEPLOYMENT_NAME);
}
