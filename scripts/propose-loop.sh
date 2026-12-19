#!/usr/bin/env bash
set -euo pipefail

base=$1
work=$2
log() {
  printf '%s\n' "$1"
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then printf -- '- %s\n' "$1" >> "$GITHUB_STEP_SUMMARY"; fi
}

group_open=false
close_group() {
  if [[ $group_open == true ]]; then printf '::endgroup::\n'; group_open=false; fi
}
trap 'status=$?; close_group; log "Autofix loop finished (exit $status, ${SECONDS}s)."' EXIT
if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then printf '### Autofix attempt timeline\n\n' >> "$GITHUB_STEP_SUMMARY"; fi

[[ "$VERIFY_COMMAND" =~ [^[:space:]] ]] || { echo 'Set AUTOFIX_VERIFY_COMMAND'; exit 1; }
case "$MODEL" in
  anthropic/*) key=ANTHROPIC_API_KEY ;;
  openai/*) key=OPENAI_API_KEY ;;
  openai-codex/*) key=OPENAI_CODEX_ACCESS_TOKEN ;;
  */*) echo 'Use an openai, openai-codex, or anthropic model'; exit 1 ;;
  *) key=OPENAI_API_KEY ;; # Legacy bare OpenAI model IDs.
esac
[[ -n "${!key:-}" ]] || { echo "Set the $key secret"; exit 1; }

scripts=$(cd -- "$(dirname -- "$0")" && pwd)
patch=$work/proposal.patch
feedback=$work/feedback.txt
blockers=$work/review-blockers.txt
: > "$feedback"
: > "$blockers"
container=(docker run --rm --log-driver none --read-only --pids-limit 256 --memory 3g
  --cap-drop ALL --security-opt no-new-privileges --user "$(id -u):$(id -g)"
  --tmpfs /tmp:exec,mode=1777 --env HOME=/tmp)
model_args=(--repo /target --issue /issue.txt --model "$MODEL")
issue_mount=(--mount "type=bind,src=$work/issue.txt,dst=/issue.txt,readonly")

# Only fixed SDK event labels reach Actions, even if stderr contains other text.
run_model() {
  local output=$1
  shift
  "${container[@]}" --env AUTOFIX_TRACE=1 "$@" 2>&1 >"$output" | awk '
    /^AUTOFIX_TRACE (Model configured|Session started|Model turn started|Session finished|Tool (read|bash|edit|write|ls|find|grep) (started|finished|failed)|Failed: (input|credentials|model-setup|session-setup|model-run|review-report|session-cleanup))$/ {
      if (++count <= 200) { sub(/^AUTOFIX_TRACE /, ""); print "  Pi: " $0; fflush() }
      if (count == 201) { print "  Pi: further events omitted (200 event limit)"; fflush() }
    }'
}

# The publisher repeats this check in its own checkout before it can push.
check_publish_policy() (
  cd "$base" || exit 1
  export GIT_INDEX_FILE="$work/publish-index-$attempt"
  git read-tree HEAD || exit 1
  bash "$scripts/validate-patch.sh" "$patch"
)

for attempt in 1 2 3; do
  close_group
  if [[ ${GITHUB_ACTIONS:-} == true ]]; then printf '::group::Attempt %s/3\n' "$attempt"; group_open=true; fi
  log "Attempt $attempt/3"
  candidate=$work/candidate-$attempt
  snapshot=$work/snapshot-$attempt
  mkdir "$candidate" "$snapshot"
  git -C "$base" checkout-index --all --prefix="$candidate/"
  if [[ -s "$patch" ]]; then
    (cd "$candidate" && git apply "$patch") >/dev/null 2>&1 || {
      log 'Could not restore the previous patch to the clean candidate.'; exit 1;
    }
    log 'Restored previous patch; proposer will receive gate feedback.'
  else
    log 'Prepared clean candidate snapshot.'
  fi

  started=$SECONDS
  echo 'Proposing changes.'
  if run_model /dev/null --env "$key" "${issue_mount[@]}" \
    --mount "type=bind,src=$candidate,dst=/target" \
    --mount "type=bind,src=$feedback,dst=/feedback.txt,readonly" \
    pi-autofix node /app/dist/cli.js "${model_args[@]}" --propose-only --feedback /feedback.txt; then
    log "Proposal completed ($((SECONDS - started))s)."
  else
    status=$?
    log "Proposal failed (exit $status, $((SECONDS - started))s)."
    exit 1
  fi
  started=$SECONDS
  if ! bash "$scripts/make-patch.sh" "$base" "$candidate" "$patch" --allow-empty >"$work/export-output.txt" 2>&1; then
    reason=$(grep -xE 'Targets that track node_modules are not supported\.|Candidate contains Git metadata, a symlink, or a special file\.|Candidate contains a file larger than 1 MiB\.|Patch exceeds 1 MiB\.' "$work/export-output.txt" | head -1 || true)
    log "Patch export failed: ${reason:-Git could not export the candidate.}"
    exit 1
  fi
  if [[ ! -s "$patch" ]]; then
    log 'No patch produced; requesting a revision.'
    printf 'The previous attempt produced no tracked changes. Revisit the issue and propose a concrete fix.\n' > "$feedback"
    continue
  fi

  bytes=$(wc -c < "$patch")
  log "Exported patch ($((bytes)) bytes, $((SECONDS - started))s)."
  if [[ ${PUBLISH_REQUESTED:-false} == true ]]; then
    started=$SECONDS
    echo 'Checking publishing policy.'
    if check_publish_policy >/dev/null 2>"$work/policy-error.txt"; then
      log "Publishing policy passed ($((SECONDS - started))s)."
    else
      status=$?
      if (( status != 2 )); then
        log "Publishing preflight could not validate the patch (exit $status)."
        exit 1
      fi
      log "Publishing policy rejected this patch; requesting a revision ($((SECONDS - started))s)."
      dirs='src/, test/, and tests/'
      if [[ ${ALLOW_WEB:-false} == true ]]; then dirs+=', plus web/'; fi
      printf '\nPublishing policy rejected the previous patch: %s\n' "$(< "$work/policy-error.txt")" >> "$feedback"
      printf 'Allowed changes: non-executable regular files in %s and supported root package manifests/lockfiles. No installed dependencies, hidden paths, or workflow changes. Revise only if a complete, correct fix is possible within policy; do not move code or drop required changes just to pass.\n' "$dirs" >> "$feedback"
      continue
    fi
  else
    log 'Publishing policy skipped (artifact-only run).'
  fi

  git -C "$base" checkout-index --all --prefix="$snapshot/"
  (cd "$snapshot" && git apply "$patch") >/dev/null 2>&1 || {
    log 'Could not apply the exported patch to the clean review snapshot.'; exit 1;
  }
  started=$SECONDS
  echo 'Reviewing exported patch in a fresh read-only session.'
  run_model "$work/review.json" --env "$key" "${issue_mount[@]}" \
    --mount "type=bind,src=$snapshot,dst=/target,readonly" \
    --mount "type=bind,src=$patch,dst=/proposal.patch,readonly" \
    --mount "type=bind,src=$blockers,dst=/feedback.txt,readonly" \
    pi-autofix node /app/dist/cli.js "${model_args[@]}" --review /proposal.patch --feedback /feedback.txt || {
    status=$?
    log "Review process failed (exit $status, $((SECONDS - started))s)."
    exit 1
  }
  # The CLI validates the report schema. Still reject missing or contradictory gate data.
  jq -sc 'if length != 1 then error("Expected one review report") else .[0] end |
    if (.findings | type) != "array" then error("Missing findings") else . end |
    [.findings[] | select(.severity == "blocker")] as $blockers |
    if .approved != ($blockers | length == 0) then error("Inconsistent verdict")
    else $blockers[] end' "$work/review.json" > "$blockers.next" 2>/dev/null || {
    log 'Review did not return a valid report.'; exit 1;
  }
  mv "$blockers.next" "$blockers"
  : > "$feedback"
  blocker_count=$(jq -s length "$blockers")
  advisory=$(jq --argjson blockers "$blocker_count" '(.findings | length) - $blockers' "$work/review.json")
  log "Review completed ($((SECONDS - started))s): $blocker_count blocker(s), $advisory advisory finding(s)."
  if [[ -s "$blockers" ]]; then
    echo 'Reviewer requested changes.'
    printf 'Reviewer blockers:\n' >> "$feedback"
    jq -r '"\(.path // "unknown location"):\(.line // "?"): \(.problem) Suggested fix: \(.fix)"' "$blockers" >> "$feedback"
  fi

  started=$SECONDS
  echo 'Running verification.'
  # Test code gets no credentials. Never stream its raw output to Actions.
  check_output=$work/check-output.txt
  limit=4096
  if [[ ${SAVE_TEST_LOGS:-false} == true ]]; then
    mkdir -p "$work/test-logs"
    check_output=$work/test-logs/attempt-$attempt.txt
    limit=16384
  fi
  if "${container[@]}" --mount "type=bind,src=$snapshot,dst=/target" --workdir /target \
    pi-autofix bash -c "$VERIFY_COMMAND" 2>&1 | tail -c "$limit" > "$check_output"; then
    log "Verification passed (exit 0, $((SECONDS - started))s)."
    if [[ ! -s "$blockers" ]]; then
      cp "$patch" "$work/artifact/fix.patch"
      log 'All required gates passed; verified patch ready for upload.'
      printf 'Review found no blockers (advisory findings: %s); verification passed on attempt %s of 3.\n' \
        "$advisory" "$attempt" > "$work/artifact/result.txt"
      exit 0
    fi
  else
    status=$?
    log "Verification failed (exit $status, $((SECONDS - started))s); requesting a revision."
    printf '\nVerification failed. Last 4096 bytes of output (untrusted):\n' >> "$feedback"
    tail -c 4096 "$check_output" >> "$feedback"
  fi
done

log 'No patch cleared all required gates within three attempts.'
exit 1
