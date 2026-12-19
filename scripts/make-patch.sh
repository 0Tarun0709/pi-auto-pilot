#!/usr/bin/env bash
set -euo pipefail

base=$1
candidate=$2
patch=$3

# Installed dependencies are scratch space, never part of the patch.
tracked_deps=$(git -C "$base" ls-files -- ':(glob)**/node_modules' ':(glob)**/node_modules/**')
if [[ -n "$tracked_deps" ]]; then
  echo 'Targets that track node_modules are not supported.' >&2
  exit 1
fi
# Only export regular files and directories; never let Git discover a nested repo.
unexpected=$(find "$candidate" -mindepth 1 -name node_modules -prune -o -mindepth 1 \( -iname .git -o ! \( -type d -o -type f \) \) -print -quit)
if [[ -n "$unexpected" ]]; then
  echo 'Candidate contains Git metadata, a symlink, or a special file.' >&2
  exit 1
fi
oversized=$(find "$candidate" -mindepth 1 -name node_modules -prune -o -type f -size +1048576c -print -quit)
if [[ -n "$oversized" ]]; then
  echo 'Candidate contains a file larger than 1 MiB.' >&2
  exit 1
fi

index=$(mktemp -d)
trap 'rm -rf "$index"' EXIT
export GIT_INDEX_FILE="$index/index"
gitdir=$(git -C "$base" rev-parse --absolute-git-dir)
cd "$candidate"
git --git-dir="$gitdir" --work-tree="$PWD" read-tree HEAD
git --git-dir="$gitdir" --work-tree="$PWD" add -A -- . \
  ':(exclude,glob)**/node_modules' ':(exclude,glob)**/node_modules/**'
git --git-dir="$gitdir" --work-tree="$PWD" diff --cached --binary --no-ext-diff --no-textconv --no-renames HEAD > "$patch"
if [[ ! -s "$patch" ]]; then
  echo 'No patch produced.' >&2
  if [[ ${4:-} == --allow-empty ]]; then exit 0; fi
  exit 1
fi
if (( $(wc -c < "$patch") > 1048576 )); then
  echo 'Patch exceeds 1 MiB.' >&2
  exit 1
fi
