/**
 * The Convex deployments this repo knows by name (`AGENTS.md` → Deployment).
 * One place, so a script that must not touch production can tell what is one.
 */
export const DEV_DEPLOYMENT = "careful-salmon-552";
export const PROD_DEPLOYMENT = "moonlit-blackbird-812";

export const DEV_URL = `https://${DEV_DEPLOYMENT}.convex.cloud`;
export const PROD_URL = `https://${PROD_DEPLOYMENT}.convex.cloud`;

/**
 * Whether a Convex URL (cloud or site, with or without a scheme) names the
 * production deployment. Deliberately a substring match: it errs towards
 * refusing, which is the safe side for a guard.
 */
export const isProdUrl = (url: string): boolean => url.toLowerCase().includes(PROD_DEPLOYMENT);
