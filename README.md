# Frontier Realtime Server

Reserved placeholder for `@shapeshift-labs/frontier-realtime-server`.

This repository is intentionally a placeholder. It reserves the package and source
repository name for a future authoritative realtime server runtime. It does not
contain production APIs, implementation code, benchmark claims, or release-ready
package contents yet.

Planned scope:

- authoritative room loops and server ticks
- command validation, sequencing, and rate-limit boundaries
- snapshot history for reconciliation and lag compensation
- server-owned replication and visibility policy

This package is intended to depend on `@shapeshift-labs/frontier-realtime` and
lower Frontier state/schema/event-log utilities. It should not be imported by
browser/client entry points.

