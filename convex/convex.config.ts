import { defineApp } from "convex/server";
import { v } from "convex/values";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";

// Typed app env: functions read it with `env` from ./_generated/server, per the
// Convex guidelines. Optional: unset means no admins. Production must keep its
// ADMIN_EMAILS value; declaring it here does not change it.
const app = defineApp({
  env: {
    ADMIN_EMAILS: v.optional(v.string()),
    // Native Google sign-in (#112): comma-separated OAuth client ids whose ID
    // tokens are accepted. Unset means Google sign-in is off.
    GOOGLE_ID_TOKEN_AUDIENCES: v.optional(v.string()),
  },
});
app.use(rateLimiter);
export default app;
