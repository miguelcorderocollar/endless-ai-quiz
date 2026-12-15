#!/usr/bin/env bash
# Vercel's ignore step (vercel.json `ignoreCommand`; see docs/deployment.md).
# Exit 0 SKIPS the build, any other exit BUILDS. Every failure mode builds.
# It lives here because vercel.json caps `ignoreCommand` at 256 characters,
# and an over-long command fails every deployment, production included.

# Previews only for UI work: a `ui/*` branch or a `[preview]` commit.
if [ "$VERCEL_ENV" = "preview" ]; then
  case "$VERCEL_GIT_COMMIT_REF" in
    ui/*) ;;
    *)
      case "$VERCEL_GIT_COMMIT_MESSAGE" in
        *"[preview]"*) ;;
        *) exit 0 ;;
      esac
      ;;
  esac
fi

# Skip pushes that only touch docs, data or Markdown, judged against the last
# successful deployment of this branch (HEAD^ on its first).
PREV="${VERCEL_GIT_PREVIOUS_SHA:-HEAD^}"
git cat-file -e "$PREV^{commit}" 2>/dev/null || exit 1
git diff --quiet "$PREV" HEAD -- . ':(exclude)docs' ':(exclude)data' ':(exclude)*.md'
