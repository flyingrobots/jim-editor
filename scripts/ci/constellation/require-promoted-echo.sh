#!/usr/bin/env bash
# Usage: require-promoted-echo.sh ECHO_REPO REV
# Refuses an Echo revision whose provider components are not promoted
# (echo#1336). Runs Echo's scripts/component-promotion-status.sh inside
# ECHO_REPO; set ECHO_STATUS_SCRIPT to run a newer copy of that script against
# an older revision. Only `current` is accepted: `pending`, an error or a
# missing script all refuse.
set -uo pipefail

repo=${1:?usage: require-promoted-echo.sh ECHO_REPO REV}
rev=${2:?usage: require-promoted-echo.sh ECHO_REPO REV}
status_script=${ECHO_STATUS_SCRIPT:-$repo/scripts/component-promotion-status.sh}

if [[ ! -f "$status_script" ]]; then
  echo "Echo $rev could not be determined promoted: $status_script is missing." >&2
  exit 1
fi

state=$(cd "$repo" && bash "$status_script" "$rev")
code=$?

case $code in
  0)
    echo "Echo $rev has promoted components ($state)."
    ;;
  3)
    lookup_ok=1
    open=$(gh pr list -R flyingrobots/echo --state open --head promotion-queue \
      --json url --jq '.[].url' 2>/dev/null | head -n 3; exit "${PIPESTATUS[0]}") || lookup_ok=0
    failed=$(gh issue list -R flyingrobots/echo --state open --label component-promotion-failure \
      --json url --jq '.[].url' 2>/dev/null | head -n 3; exit "${PIPESTATUS[0]}") || lookup_ok=0
    echo "Echo $rev has unpromoted components (state: $state)." >&2
    if [[ -n "$open$failed" ]]; then
      echo "Open promotion work: $(echo "$open $failed" | xargs)" >&2
    elif [[ $lookup_ok == 0 ]]; then
      echo "Open promotion work could not be looked up; pin the promotion merge commit." >&2
    else
      echo "There is no open promotion pull request or failure issue; pin the promotion merge commit." >&2
    fi
    exit 3
    ;;
  *)
    echo "Echo $rev could not be determined promoted (status exit $code)." >&2
    exit 1
    ;;
esac
