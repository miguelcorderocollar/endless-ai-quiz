import type { FunctionReturnType } from "convex/server";

import type { api } from "@convex/_generated/api";

/**
 * What the server returns, for the values the app keeps (#183). Each is derived
 * from the generated `api`, so a change to a `returns` validator in `convex/`
 * is a type error here and in whatever stores the value, instead of a shape the
 * app finds out about at runtime. Do not re-declare these by hand.
 */
export type ProfileSeries = FunctionReturnType<typeof api.progress.profile>;
export type HistoryPoint = ProfileSeries["history"][number];
export type Population = FunctionReturnType<typeof api.stats.distribution>;
/** The signed-in identity; `users:me` is null for a guest, which callers handle. */
export type Profile = NonNullable<FunctionReturnType<typeof api.users.me>>;
