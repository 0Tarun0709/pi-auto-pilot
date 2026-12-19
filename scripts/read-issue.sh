#!/usr/bin/env bash
set -euo pipefail

[[ "$TARGET_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo 'Set AUTOFIX_TARGET_REPO to owner/repo' >&2; exit 1; }
[[ "$ISSUE" =~ ^[1-9][0-9]{0,9}$ ]] || { echo 'Enter a positive issue number' >&2; exit 1; }

read_token=${AUTOFIX_READ_TOKEN:-}
# A public runner repo must never be able to fetch a private target or upload its patch.
if [[ -n "$read_token" && ${RUNNER_REPO_VISIBILITY:-} != private ]]; then
  echo 'AUTOFIX_READ_TOKEN requires a private Auto Pilot repository' >&2
  exit 1
fi

api() {
  curl -q -fsS --max-time 20 --header @- "https://api.github.com/repos/$TARGET_REPO$1" \
    <<< "${read_token:+Authorization: Bearer $read_token}"
}

repo=$(api '') || { echo 'Cannot read target. Check AUTOFIX_TARGET_REPO and, for private targets, AUTOFIX_READ_TOKEN.' >&2; exit 1; }
visibility=$(jq -er 'select(.archived == false) | .visibility | select(. == "public" or . == "private")' <<< "$repo") || {
  echo 'Configure a non-archived public or private target' >&2
  exit 1
}
if [[ $visibility == private && -z "$read_token" ]]; then
  echo 'Private targets require AUTOFIX_READ_TOKEN' >&2
  exit 1
fi
branch=$(jq -er '.default_branch | strings' <<< "$repo")
git check-ref-format "refs/heads/$branch"
issue=$(api "/issues/$ISSUE") || { echo 'Cannot read issue. Check the issue number and Issues read permission.' >&2; exit 1; }
jq -er 'select(.state == "open" and .pull_request == null) | "Issue #\(.number): \(.title)\n\n\(.body // "")"' \
  <<< "$issue" > "$RUNNER_TEMP/issue.txt"
printf 'branch=%s\nvisibility=%s\n' "$branch" "$visibility" >> "$GITHUB_OUTPUT"
