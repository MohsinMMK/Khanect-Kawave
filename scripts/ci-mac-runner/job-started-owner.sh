#!/bin/bash
# Job-started hook of the owner runner: keep the Mac awake for the job and, for the integration
# tests, make sure Docker Desktop is running, because they start their databases there.
nohup /usr/bin/caffeinate -i -t 3600 >/dev/null 2>&1 &
# Only the integration tests need Docker; other jobs must not wait or fail on Docker Desktop. An
# unknown job (no GITHUB_JOB) still checks, the safe side.
[[ -n "${GITHUB_JOB:-}" && "$GITHUB_JOB" != integration ]] && exit 0
docker info >/dev/null 2>&1 && exit 0
/usr/bin/open -ga Docker
for _ in $(seq 1 60); do
  sleep 2
  docker info >/dev/null 2>&1 && exit 0
done
echo "Docker Desktop did not start within two minutes." >&2
exit 1
