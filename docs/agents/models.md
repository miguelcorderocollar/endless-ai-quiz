# Coordination and model selection

How work on this repo is delegated, reviewed and merged. Read it before
assigning implementation or review work.

## The loop

1. A coordinator (Claude Opus, medium effort) picks `Ready` issues from the
   [roadmap](https://github.com/users/miguelcorderocollar/projects/8) and gives
   each one to an implementer in its own worktree. Independent issues run in
   parallel; issues that touch the same files run one after the other.
2. The implementer follows AGENTS.md → *Working the roadmap* and opens a PR
   with a **Validation** section. It never merges its own PR.
3. A reviewer in a fresh thread checks the PR against [review.md](review.md).
   Findings go back to the implementer's thread, which already has the branch.
   Re-checks of the same PR go to the same reviewer thread.
4. The coordinator runs `npm run verify` on the PR head (one run at a time, so
   the machine is not overloaded) and merges.
5. **UI and design PRs are not merged by the coordinator.** They go to the
   owner: the PR body carries the Vercel preview link and screenshots at 360px
   and 1280px (no video needed), and the coordinator opens the PR in the
   owner's browser. UI branches are named `ui/<issue>-<slug>`: only those get a
   Vercel preview (`docs/deployment.md` → Previews only for UI work). Logic, Convex, tests, tooling and docs are merged after
   review.

**Web first.** The web is the public surface, so the play loop and the design
are settled there and then ported to `apps/mobile`. The architecture invariants
still apply: the web is guest-only and never writes ranked state.

## Which model

Claude has roughly ten times the usage available, so **Claude is the default
for every role.** Codex (Sol) is used occasionally, mainly as a second-vendor
reviewer on risky PRs when it has usage left.

| Role           | Task level | Default                  | Occasional alternative |
| -------------- | ---------- | ------------------------ | ---------------------- |
| Coordination   | All        | Opus 5.5, medium         |                        |
| Implementation | Complex    | Opus 5.5, low or medium  | Sol 6.2, high          |
| Implementation | Standard   | Sonnet 5.5, high         | Sol 6.2, medium        |
| Implementation | Simple     | Sonnet 5.5, medium       | Haiku 5.5, high        |
| Review         | Critical   | Opus 5.5, medium         | Sol 6.2, medium        |
| Review         | Normal     | Sonnet 5.5, medium       | Sol 6.2, low           |
| Review         | Re-check   | Sonnet 5.5, medium       |                        |

- **Complex:** Convex writes that must stay transactional, auth, ranked state,
  migrations, anything touching the invariants in `docs/architecture.md`.
- **Standard:** one area: a screen, a shared-core module, a query and its view.
- **Simple:** copy, a single control, a test-only fix, docs.

Classify by the issue, not the epic, and use the lowest tier that fits. For
tiny diffs the coordinator may review inline instead of starting a reviewer.
When a reviewer is a different model from the implementer it finds more, so
prefer an Opus or Sol reviewer for a Sonnet-implemented complex PR.

## When a provider hits its usage limit

Keep the work in the same thread. Push or commit any work in progress, switch
the thread to the closest Claude option from the table, and tell it where it
left off and that the brief and the gate are unchanged.
