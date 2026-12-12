/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as answers from "../answers.js";
import type * as auth from "../auth.js";
import type * as http from "../http.js";
import type * as lib_deleteUser from "../lib/deleteUser.js";
import type * as lib_googleIdToken from "../lib/googleIdToken.js";
import type * as lib_history from "../lib/history.js";
import type * as lib_questionKeys from "../lib/questionKeys.js";
import type * as lib_questionStats from "../lib/questionStats.js";
import type * as lib_reads from "../lib/reads.js";
import type * as lib_rollups from "../lib/rollups.js";
import type * as lib_submit from "../lib/submit.js";
import type * as progress from "../progress.js";
import type * as questions from "../questions.js";
import type * as rateLimits from "../rateLimits.js";
import type * as rollupsBackfill from "../rollupsBackfill.js";
import type * as seed from "../seed.js";
import type * as stats from "../stats.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  answers: typeof answers;
  auth: typeof auth;
  http: typeof http;
  "lib/deleteUser": typeof lib_deleteUser;
  "lib/googleIdToken": typeof lib_googleIdToken;
  "lib/history": typeof lib_history;
  "lib/questionKeys": typeof lib_questionKeys;
  "lib/questionStats": typeof lib_questionStats;
  "lib/reads": typeof lib_reads;
  "lib/rollups": typeof lib_rollups;
  "lib/submit": typeof lib_submit;
  progress: typeof progress;
  questions: typeof questions;
  rateLimits: typeof rateLimits;
  rollupsBackfill: typeof rollupsBackfill;
  seed: typeof seed;
  stats: typeof stats;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
