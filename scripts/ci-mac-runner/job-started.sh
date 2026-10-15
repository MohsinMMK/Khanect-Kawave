#!/bin/bash
# Runner job-started hook: keep the Mac from idle-sleeping during the job. The runner stops
# processes a job leaves behind when the job ends, which also ends this caffeinate.
nohup /usr/bin/caffeinate -i -t 3600 >/dev/null 2>&1 &
