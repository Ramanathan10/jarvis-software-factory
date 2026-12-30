# Story cost and rework

Open a story and look under **Where the time went**. The timeline measures elapsed time and owner waits. The summary uses the full event history up to merge, excluding retrospective and cleanup activity. Each plan feedback, replan, return to testing or return to build counts once. A failed or lost worker turn is counted separately.

Set `SF_WORKER_USD_PER_HOUR=2.50` before starting the daemon to estimate the cost of completed worker turns at a blended hourly rate. Use your own rate. The estimate excludes in-progress turns, unpaired timestamps, lost turns with unknown end times, coordinator time and idle gaps. A worker turn may include waiting. This is a planning estimate, not provider billing.

For known spend, use a normal activity event with the exact detail `Story cost USD 1.25`. Report a cumulative story total, never an incremental charge. The latest such report takes precedence. Without a report or a rate and a measured turn, the dashboard shows **Cost unavailable**. No log contents or credentials are collected.
