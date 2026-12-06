// The one `process.env` read left in convex/ (#179). Auth config is evaluated
// by the deploy, not inside a function, so it reads the platform-provided
// CONVEX_SITE_URL directly as Convex documents it. It is never declared in
// convex.config.ts: guidelines (Typescript section) say redeclaring the
// platform vars fails the deploy. App-declared vars are read through `env`
// from ./_generated/server (see access.ts).
const authConfig = {
  providers: [
    {
      domain: process.env.CONVEX_SITE_URL,
      applicationID: "convex",
    },
  ],
};

export default authConfig;
