#!/usr/bin/env bash
set -euo pipefail

# Match the builder's public outputs; -A also stages removal of obsolete tiles.
git add -A -- p a meta.json latest.json tiles.json koala-names.json
for cache in national-cache.json wildnet-detail-cache.json hospital-names-cache.json; do
  if [[ -f "$cache" ]]; then
    size=$(wc -c < "$cache")
    if (( size <= 95 * 1024 * 1024 )); then
      git add -- "$cache"
    else
      echo "::warning file=$cache::Retaining the previous cache; $size bytes exceeds the 95 MiB staging budget."
    fi
  fi
done

# Check actual staged blob sizes, not working-tree files or packed Git sizes.
while IFS= read -r -d '' file; do
  size=$(git cat-file -s ":$file")
  if (( size > 100 * 1024 * 1024 )); then
    echo "::error file=$file::Staged snapshot file exceeds GitHub's 100 MiB limit ($size bytes)."
    exit 1
  fi
done < <(git diff --cached --name-only --diff-filter=ACMRT -z)
