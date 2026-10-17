#!/bin/bash
# Job-started hook of the owner runner: keep the Mac awake for the job and make sure Docker
# Desktop is running, because integration shards start their databases there.
nohup /usr/bin/caffeinate -i -t 3600 >/dev/null 2>&1 &
docker info >/dev/null 2>&1 && exit 0
/usr/bin/open -ga Docker
for _ in $(seq 1 60); do
  sleep 2
  docker info >/dev/null 2>&1 && exit 0
done
echo "Docker Desktop did not start within two minutes." >&2
exit 1
