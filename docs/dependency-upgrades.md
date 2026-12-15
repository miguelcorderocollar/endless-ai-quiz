# Dependency maintenance

Issue #60 patches the web runtime advisories and updates the existing dependency
lines. Dependabot checks the root and `apps/mobile` manifests every Monday at
09:00 Europe/Madrid. Minor and patch updates share a group; majors arrive as
separate PRs so their migration requirements can be reviewed. Security updates
have their own group and are not delayed to the weekly version-update schedule.
Nothing auto-merges. The `npm audit --omit=dev` CI gate belongs to #61.

## Upgrade review

- [Next.js 16.4 release notes](https://github.com/vercel/next.js/releases/tag/v16.4.0)
  and [16.4.5 security release](https://github.com/vercel/next.js/releases/tag/v16.4.5):
  upgrade `next` and `eslint-config-next` together. No application config or
  routing changes are needed here. Verify the production build and offline PWA
  suite after upgrading.
- [Auth.js 0.41.3](https://github.com/nextauthjs/next-auth/releases/tag/%40auth%2Fcore%400.41.3)
  fixes malformed Bearer handling, provider-bound OAuth cookies, and email
  normalization. [Convex Auth 0.0.96](https://github.com/get-convex/convex-auth/blob/main/CHANGELOG.md)
  validates token/verifier ID tables and redacts debug logs. Neither release
  lists a schema migration. The local auth regression test exercises the app's
  password provider, account creation, sign-in, refresh, and rejected passwords.
  Schema and public function arguments stay unchanged for installed clients.
- Convex 1.49 requires Node 22 or newer. Use that runtime for local checks and
  deployment builds. No Convex CLI deployment command is needed for this PR.
- Mobile shares the patched auth, Convex, and Zod versions. Its React version
  remains on the Expo SDK's line; upgrading React independently would bypass
  Expo's compatibility checks.

## December 2026 upgrade pass

One branch, one commit per upgrade (`deps/upgrade-all-2026-12`), so a failing one
can be dropped. Vitest 5 and ESLint 10 landed earlier; what moved here:

- **Routine groups and Actions.** convex 1.51.2, next / eslint-config-next
  16.5.1, vitest 5.1.2, eslint 10.16, convex-test 0.0.76 and the rest of #205;
  #145 for the app; `actions/checkout`, `setup-node`, `upload-artifact` v7 (#138).
- **TypeScript 7 at the root, side by side with TypeScript 6.** typescript-eslint
  has no TS 7 API (`typescript-eslint does not support TS 7.0`), and Next's build
  loads `typescript` programmatically. So the root follows
  [Microsoft's side-by-side setup](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/):
  `typescript` is `npm:@typescript/typescript6` (the TS 6 API for typescript-eslint
  and Next), and `@typescript/native` is `typescript@7.0.2`, whose `tsc` runs
  `npm run typecheck`. The Convex CLI does not load the API: it runs the first
  `tsc` binary it finds, which is `@typescript/native`'s, so `convex deploy`
  typechecks with TS 7. **Keep `@typescript/native` installed.** The compat
  package ships only `bin/tsc6`, so without it the CLI prints "No `tsc` binary
  found, so skipping typecheck" and a production deploy goes out unchecked. Drop the alias when typescript-eslint supports TS
  7.1+ (typescript-eslint#10940). TS 6 no longer loads every `@types/*` package
  by itself, so `convex/tsconfig.json` names `"types": ["node"]`; without it
  `convex deploy`'s own typecheck fails on `process` and `Buffer`. `apps/mobile`
  already used TS 7 (no typescript-eslint there).
- **`@convex-dev/auth` 0.0.100, not 2.x.** See below.
- **Convex 1.51 edits `AGENTS.md`.** `npx convex dev` (also `init`, `codegen`)
  now writes a section to `AGENTS.md` and creates `CLAUDE.md`. Do not commit
  either: `git checkout AGENTS.md && rm CLAUDE.md`, or run
  `npx convex ai-files disable` once on your machine.

### Convex Auth 2.x: not adopted (#142, #139)

`@convex-dev/auth` 2.0/2.1 is a different library, not a new version of the
0.0.x one. Checked against the 2.1.0 tarball:

- No `convexAuth`, `createAccount`, `retrieveAccount`, `authTables`,
  `providers/Password` or `providers/ConvexCredentials`. Auth state moves into
  Convex components (`app.use(auth)`, `app.use(authPassword)`,
  `app.use(authUsername)` in `convex.config.ts`) with their own tables.
- The deployment issues the JWTs: `auth.config.ts` lists `convexAuthProvider()`,
  `JWT_PRIVATE_KEY` / `JWKS` go away, and sessions are stateful (the JWT `sub`
  is the session id). Every existing session and refresh token is invalid, so
  old APKs would be signed out and would have to sign in again with a client
  that speaks the new protocol.
- No migration tooling: the v1-to-v2 guide says "Migration tooling will be
  available soon." The 2.1.0 password component can verify scrypt hashes "for
  migrating from legacy convex-auth", but nothing copies `authAccounts` rows or
  maps the existing `users` ids. The Google ID-token path (#112) is a
  `ConvexCredentials` provider and has no 2.x equivalent: the Google component
  is the web OAuth flow.
- Convex says v1 "will receive security updates", which 0.0.97 to 0.0.100 are.

A migration would have to be written as its own issue. Outline, all of it
additive until the last step:

1. Stand up 2.x on a **separate dev deployment** (not `careful-salmon-552`) and
   decide whether `users` keeps its ids (the app's tables reference `users`).
2. Write a one-off `internalMutation` that copies password `authAccounts` rows
   (`providerAccountId`, scrypt `secret`) into the password component, keyed to
   the existing `users` id, and verify a real sign-in with an imported hash.
3. Rebuild the Google ID-token verifier (`convex/lib/googleIdToken.ts`, kept)
   on top of the 2.x session API, with the same "no link by email" rule.
4. Ship a new APK first that understands both token schemes, wait for the old
   APK population to age out (or accept signing everyone out once), and only
   then switch `auth.config.ts` and clear `authSessions` / `authRefreshTokens`.
5. Rehearse the whole sequence against a restored copy of production data
   (`docs/backups.md`) before touching `moonlit-blackbird-812`.

Until then, stay on 0.0.x and take each 0.0.x release (they carry advisories).

The mobile audit also retains high findings in Expo Router's query-string /
decode-uri-component chain and Expo's nested Zod. Handle those with a supported
Expo SDK/router upgrade and device checks, rather than cross-major overrides or
the audit tool's suggested Expo downgrade. The directly used Zod and compatible
source-map-js/node-forge patches are updated here. A root production audit does
not cover the independent mobile lockfile.
