# Reviewer checklist

For review agents and humans. Read the PR, its issue and this file. Report each
finding with file and line and say which acceptance criterion or rule it
breaks. Run the checks yourself; don't assume the author did.

1. **Acceptance criteria.** Every criterion in the issue has matching evidence
   in the PR's **Validation** section that actually proves it. Nothing was
   weakened or dropped to make a check pass. Unproven criteria mean
   `Refs #n`, not `Closes #n`.
2. **Invariants** (`docs/architecture.md`): guests make zero Convex calls, the
   web never writes ranked state, nothing scans answer history during play, the
   server re-grades every pick, feedback is local and instant, quiz rules live
   once in `src/lib/quiz` and both apps import them.
3. **Tests mean something.** They fail without the change, assert behaviour
   (including empty, boundary and offline cases) and are not skipped or
   over-mocked. Bug fixes carry a regression test. E2E specs never depend on
   dev or prod Convex (see AGENTS.md → *Before you commit*).
4. **Convex.** Changes under `convex/` follow
   `convex/_generated/ai/guidelines.md`: validated args, bounded reads, indexes
   instead of filters, no unbounded `collect()` on hot paths.
5. **UI.** Checked at 360px and 1280px, light and dark; touch targets at least
   44px; loading, empty and error states; keyboard focus; reduced motion. UI
   PRs carry screenshots and the preview link and go to the owner, not to
   merge.
6. **No secrets.** No `.env*`, keys, tokens or deploy keys in code, docs,
   fixtures, screenshots or PR text.
7. **Docs.** Behaviour changes update the docs they contradict
   (`docs/architecture.md`, `docs/native-parity.md`, `docs/deployment.md`,
   AGENTS.md).
8. **Scope.** One issue, one branch, one PR. Follow-ups are filed as issues,
   not smuggled in. `npm run verify` is green.
