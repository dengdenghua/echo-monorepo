#!/usr/bin/env bash
# Per-file isolated pytest run for packages/echo-runtime.
#
# Why: the suite cannot run in a single process. anyio portal / thread
# exhaustion makes WebSocketTestSession.receive(), TestClient.wait_shutdown()
# and finally the asyncio IOCP loop stall after a few thousand tests;
# pytest-timeout then calls os._exit and discards every later result. Running
# each file in its own process keeps a stall local and yields a full inventory.
#
# basetemp must live OUTSIDE the repo, on a short path. Two independent
# false failures come from an in-repo basetemp:
#   * runtime.platform.process.paths.project_root() walks up from cwd, so a
#     tmp_path under the repo resolves data_dir to the *real* repo data/
#     instead of the test's scratch dir → custom-models tests fail.
#   * test_security.test_windows_sqlite_state sizes its padding from
#     len(str(tmp_path)) to stay under the 260-char Windows limit; a long
#     in-repo basetemp blows the budget (267 > 260).
# A /tmp basetemp under a sandboxed run is not writable, so default to a
# short drive-root path and allow an override.
#
# CODEBUDDY_SAFE_DELETE_ENABLED=0 is mandatory on a WorkBuddy host. The
# injected sitecustomize.py repoints os.remove / os.unlink / shutil.rmtree at
# the OS trash; on Windows a trash move of an already-gone path fails closed
# with OSError, so hundreds of tests error in teardown while their bodies
# actually pass. Symptom: "N errors in 0.5s" — far too fast to be real work.
#
# Output: one record per file (status + summary) and one record per failure
# line (normalized) for root-cause clustering.
#
# Usage: bash tools/run_tests_isolated.sh [out.log] [errors.log]

set -u
cd "$(dirname "$0")/.." || exit 1

export CODEBUDDY_SAFE_DELETE_ENABLED=0
PY=../../.venv/Scripts/python.exe
OUT="${1:-/tmp/perfile.log}"
ERR="${2:-/tmp/perfile_errors.log}"
BASETEMP_ROOT="${ECHO_ISOLATED_BASETEMP:-C:/echo-iso}"

: > "$OUT"
: > "$ERR"
mkdir -p "$BASETEMP_ROOT"

find tests -name 'test_*.py' | sort | while read -r f; do
  bt="$BASETEMP_ROOT/$(printf '%s' "$f" | tr '/\\' '__')"
  out=$(timeout 300 "$PY" -m pytest "$f" -q --no-header -p no:cacheprovider \
        --timeout=60 --tb=line --basetemp="$bt" -m "not slow" 2>&1 </dev/null)
  rc=$?
  summary=$(printf '%s' "$out" | grep -E 'passed|failed|error|skipped|no tests ran' | tail -1)

  if [ "$rc" -eq 124 ] || printf '%s' "$out" | grep -q 'Timeout +++++'; then
    printf 'HANG\t%s\t%s\n' "$f" "$summary" >> "$OUT"
  elif [ "$rc" -eq 5 ]; then
    # pytest exits 5 when nothing was collected: every test in the file was
    # skipped (missing optional dep, POSIX-only guard, or the ``slow`` marker
    # above). Not a failure — CI deselects ``slow`` the same way.
    printf 'SKIP\t%s\t%s\n' "$f" "$summary" >> "$OUT"
  elif [ "$rc" -ne 0 ]; then
    printf 'FAIL\t%s\t%s\n' "$f" "$summary" >> "$OUT"
    # --tb=line emits "<path>:<line>: <ExcType>: <msg>"; normalize volatile bits.
    printf '%s' "$out" | grep -E '^[^ ].*\.py:[0-9]+: ' \
      | sed -e 's/0x[0-9a-fA-F]*//g' -e 's/[0-9]\+/N/g' >> "$ERR"
  else
    printf 'OK\t%s\t%s\n' "$f" "$summary" >> "$OUT"
  fi
done

# Leave the basetemp tree for the host's own cleanup: an rm -rf here trips the
# safe-delete bulk guard and aborts the run before DONE is printed.
echo DONE
