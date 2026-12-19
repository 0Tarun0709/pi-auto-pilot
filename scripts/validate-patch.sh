#!/usr/bin/env bash
set -euo pipefail

patch=$1
[[ -f "$patch" && ! -L "$patch" && -s "$patch" ]] && (( $(wc -c < "$patch") <= 1048576 )) || {
  echo 'Missing or oversized patch.' >&2
  exit 1
}

# Only the index is updated. Nothing from the proposal is checked out or executed.
git apply --cached --whitespace=nowarn "$patch"
changes=$(mktemp)
trap 'rm -f "$changes"' EXIT
git diff --cached --raw --no-renames -z HEAD > "$changes"
[[ -s "$changes" ]] || { echo 'Patch makes no staged changes.' >&2; exit 1; }

while IFS= read -r -d '' header && IFS= read -r -d '' path; do
  read -r oldmode newmode _ <<< "${header#:}"
  # No symlinks, submodules, executable files, or permission changes.
  [[ "$oldmode" =~ ^(000000|100644)$ && "$newmode" =~ ^(000000|100644)$ ]] || {
    echo 'Patch changes an unsupported file mode.' >&2
    exit 1
  }
  case "/$path/" in
    */node_modules/*) echo 'Patch contains installed dependencies.' >&2; exit 1 ;;
  esac
  case "$path" in
    package.json|package-lock.json|pnpm-lock.yaml|yarn.lock|bun.lock) continue ;;
  esac
  # shortcut: conventional source and test trees plus root manifests; expand for other layouts as needed.
  [[ "$path" =~ ^(src|test|tests)/([A-Za-z0-9_][A-Za-z0-9_.-]*/)*[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] || {
    echo 'Patch changes a path outside the publishing policy.' >&2
    exit 1
  }
done < "$changes"

git write-tree
