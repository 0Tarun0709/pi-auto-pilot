#!/usr/bin/env bash
set -euo pipefail

base=$1
work=$2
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

for attempt in 1 2 3; do
  echo "Attempt $attempt/3"
  candidate=$work/candidate-$attempt
  snapshot=$work/snapshot-$attempt
  mkdir "$candidate" "$snapshot"
  git -C "$base" checkout-index --all --prefix="$candidate/"
  if [[ -s "$patch" ]]; then (cd "$candidate" && git apply "$patch"); fi

  "${container[@]}" --env "$key" "${issue_mount[@]}" \
    --mount "type=bind,src=$candidate,dst=/target" \
    --mount "type=bind,src=$feedback,dst=/feedback.txt,readonly" \
    pi-autofix node /app/dist/cli.js "${model_args[@]}" --propose-only --feedback /feedback.txt \
    >/dev/null 2>&1 || { echo 'Proposal failed. Check model access and runner limits.'; exit 1; }
  bash "$scripts/make-patch.sh" "$base" "$candidate" "$patch" --allow-empty
  if [[ ! -s "$patch" ]]; then
    printf 'The previous attempt produced no tracked changes. Revisit the issue and propose a concrete fix.\n' > "$feedback"
    continue
  fi

  git -C "$base" checkout-index --all --prefix="$snapshot/"
  (cd "$snapshot" && git apply "$patch")
  "${container[@]}" --env "$key" "${issue_mount[@]}" \
    --mount "type=bind,src=$snapshot,dst=/target,readonly" \
    --mount "type=bind,src=$patch,dst=/proposal.patch,readonly" \
    --mount "type=bind,src=$blockers,dst=/feedback.txt,readonly" \
    pi-autofix node /app/dist/cli.js "${model_args[@]}" --review /proposal.patch --feedback /feedback.txt \
    > "$work/review.json" 2>/dev/null || { echo 'Review failed or did not return a valid report.'; exit 1; }
  # The CLI validates the report schema. Still reject missing or contradictory gate data.
  jq -sc 'if length != 1 then error("Expected one review report") else .[0] end |
    if (.findings | type) != "array" then error("Missing findings") else . end |
    [.findings[] | select(.severity == "blocker")] as $blockers |
    if .approved != ($blockers | length == 0) then error("Inconsistent verdict")
    else $blockers[] end' "$work/review.json" > "$blockers.next" 2>/dev/null || {
    echo 'Review did not return a valid report.' >&2; exit 1;
  }
  mv "$blockers.next" "$blockers"
  : > "$feedback"
  if [[ -s "$blockers" ]]; then
    echo 'Reviewer requested changes.'
    printf 'Reviewer blockers:\n' >> "$feedback"
    jq -r '"\(.path // "unknown location"):\(.line // "?"): \(.problem) Suggested fix: \(.fix)"' "$blockers" >> "$feedback"
  fi

  # Test code gets no credentials. Only a bounded tail of its output goes back to Pi, never to Actions logs.
  if "${container[@]}" --mount "type=bind,src=$snapshot,dst=/target" --workdir /target \
    pi-autofix bash -c "$VERIFY_COMMAND" 2>&1 | tail -c 4096 > "$work/check-output.txt"; then
    echo 'Verification passed.'
    if [[ ! -s "$blockers" ]]; then
      cp "$patch" "$work/artifact/fix.patch"
      advisory=$(jq '.findings | length' "$work/review.json")
      printf 'Review found no blockers (advisory findings: %s); verification passed on attempt %s of 3.\n' \
        "$advisory" "$attempt" > "$work/artifact/result.txt"
      exit 0
    fi
  else
    echo 'Verification failed.'
    printf '\nVerification failed. Last 4096 bytes of output (untrusted):\n' >> "$feedback"
    tail -c 4096 "$work/check-output.txt" >> "$feedback"
  fi
done

echo 'No patch cleared both gates within three attempts.' >&2
exit 1
