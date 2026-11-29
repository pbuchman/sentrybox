# Storage availability and event-list workload

Run `pnpm build`, then `node scripts/acceptance/storage-read-load.mjs --check` from
the repository root. The script creates a fresh temporary WAL database and uses
Fastify's in-process public ingest and private event-list routes. It samples
actual database, WAL, SHM and filesystem space. All events are synthetic.
To compare an older revision, copy the same script into that checkout, build
it, and run without `--check` to print its results.

## Workload and acceptance

- Seed 2,000 errors into one issue through public envelope ingest. Use one
  synthetic project, disabled forwarding and webhooks, and a fixed event clock.
- Start a warm retention scan with 25 events per batch. Offer another public
  write every 5 ms after the preceding request completes. No events have aged
  out and logical storage is below its cleanup threshold.
- Interleave one additional public write with the physical monitor's first
  disk reading, then write immediately after the monitor returns.
- Request the same issue's latest 100 events 75 times, submitting one public
  write with each request. Measure process CPU across reads and writes, elapsed time and
  event-loop p99 at 1 ms sampling resolution.
- The availability target for this profile is a successful sweep and HTTP 200
  for every offered write, including the first write after the monitor overlap.
  The query-count regression checks two SQL statements for both a single
  result and a 100-row page. The script checks availability on each run.

## Measurements

Three runs per revision on the same Linux host, Node 22.23.3, with a
982,240,026,624-byte filesystem and approximately 413.8 GB free. Each dataset
contained 1,258,000 normalized bytes and 719,587 compressed bytes. The sampled
directory occupied 6,811,752 bytes at baseline and 6,987,784 with the
projection. Times are medians of the three run-level measurements. Success
and retry counts are totals across the three runs.

| Measure | Baseline `f25458d` | Warm scan and projected reads |
| --- | ---: | ---: |
| Warm sweep, ms | 53.23 | 58.60 |
| Offered write rate, requests/s | 204.02 | 188.08 |
| Sweep writes accepted / offered | 0 / 33 | 34 / 34 |
| Sweep HTTP 503 / HTTP 429 | 33 / 0 | 0 / 0 |
| Sweep event-loop p99, ms | 1.49 | 2.06 |
| Stable physical monitor samples after forced overlap | 0 / 3 | 3 / 3 |
| Writes immediately after monitor returned, HTTP 200 / 503 | 0 / 3 | 3 / 0 |
| Page workload writes accepted / offered | 225 / 225 | 225 / 225 |
| Page workload process CPU, ms | 556.74 | 140.68 |
| Page workload elapsed time, ms | 467.93 | 136.27 |
| Page workload event-loop p99, ms | 9.76 | 7.84 |
| SQL statements, one result / 100 results | 6 / 105 | 2 / 2 |

These measurements cover a short, healthy, single-process workload. They
exclude proxy/network latency, sustained peak capacity, and scans that delete
expired events or reclaim storage near a limit.

## Behavior outside the measured profile

Cold start requires a successful retention scan. A previously healthy scan
preserves admission within the measured disk headroom and outstanding ingest
reservations. Appends beyond the scan's captured highest row ID contribute
their bytes transactionally. Updates and deletes invalidate scan progress.
The physical monitor retries an overlapping sample once, retaining existing
reservations until a stable reading. A second overlap closes admission until
a stable reading. When the sweeper overlaps two consecutive readings it closes
admission for the remaining verification and takes a final reading. Cleanup
that mutates retained data also gates admission. Critical or unverifiable
storage continues to reject ingest.

New events store the redacted exception value and the function-first culprit
needed by the compatibility list. Historical events retain their original
payload. A page containing older events decodes only the historical rows
returned by that page, in the same bounded SQL request. A migration of an
existing database does not decompress every stored event at startup.


## Schema 6 upgrade and rollback rehearsal

On 2026-11-29, the published schema-6 image at
`ghcr.io/pbuchman/sentrybox@sha256:dd4145dc329a02a2b9add9f5f558d0b3ac88e36ae7c00d015a6acb55fb5718ec`
and a local Linux/amd64 build of the schema-8 runtime passed the
[two-image rollback rehearsal](../examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#rehearse-two-schema-versions).
The fixture contained one configured ingest key and two normalized gzip events
in one issue. Schema 8 retained the partially completed reconciliation, accepted
a third event and reconciled the compressed bytes. The schema-6 image detected
the incompatible live database, restored its validated checkpoint and reopened
both original events. The event accepted after checkpoint capture was lost.
