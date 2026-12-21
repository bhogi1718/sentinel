# Metrics history

The agent only answers when asked (`metrics:request`), so the server asks. `metricsSampler.ts` reads every online laptop once a minute and stores the readings in one write (`metric_samples`: CPU, memory and disk as percentages, battery). A laptop that does not answer leaves a gap, not an error.

- **Read:** `GET /orgs/:orgId/devices/:deviceId/metrics/history?range=1h|6h|24h|7d` (`devices:view`). Readings are averaged into buckets in SQL so any range is about a hundred points. Always filtered by organization as well as device.
- **Chart:** the device page draws the three series as lines and breaks a line where the laptop was off, rather than drawing across the gap.
- **Retention:** 7 days, pruned hourly with the audit log. Removing a device deletes its readings.
- **Not recorded:** the public demo's simulated laptop, which has no agent to ask.
- **Next:** alert rules (disk over 90%, offline for 10 minutes) read the same samples; that is the next roadmap item.
