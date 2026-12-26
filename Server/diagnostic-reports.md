# Optional diagnostic reports

This contract applies only to optional diagnostics sent to `POST /mse/v1/dump`. It does not change ordinary question/answer requests, answer controls, or model streaming.

The updated client sends a report only on an explicit action. New packets use an exact envelope with `type: "report"` and `dump`:

| Field in dump | Accepted values |
| --- | --- |
| schema / schema_layer | `mse-diagnostic-2` / integer 1 |
| is_known_layer | Boolean reported by the client |
| qtype | One official or Layer 1 name in the inventory, or `other` / `none` |
| counts | Exactly `questions`, `options`, `controls`, `images`; integers 0 to 4096 |
| activity.state | idle, busy, ready, error |
| activity.last_event | none, enabled, resource, agent, sync |
| activity.http_status | null or integer 100 to 599 |
| activity.elapsed_ms | null or integer 0 to 600000 |
| activity.response_bytes | null or integer 0 to 16777216 |

Unlisted fields, free text, invalid numerics and automatically marked v2 debug packets are rejected. Only the validated projection is written. Its envelope contains a server-assigned record ID and time and existing owner-facing account/device references. The authenticated request journal separately reports observed socket peer and byte count. These server-side values are not collected in a client report; the socket peer may be a proxy, not the end user.

Older report/debug shapes remain accepted with the same success response. The server immediately reduces them to an `mse-diagnostic-legacy-summary`: a known question type or the label `other`, an explicitly recorded layer flag, and counts from available arrays. Missing or out-of-range counts are null, not zero. No legacy text, HTML, question identifier, media URL, form contents, cookies, headers, model replies, or preview fragments are persisted in new diagnostic records. Old clients can still transmit these fields over the wire; update the client to stop collecting and sending them.

Historical files are not deleted or rewritten during migration. The listing and detail APIs expose only safe, typed metadata and the diagnostic projection, including for historical files; existing raw previews and unrecognized payloads are not displayed. Records still rotate by the existing retention policy (100 files); older material already present on disk or in backups is not retroactively erased. The body limit for compatibility uploads is 4 MiB; oversized uploads return 413. The owner UI is not a raw upload browser.

If committing the report quota and notification to router state fails, the request returns an error, the newly written report is discarded, and no older report is rotated out. A successful retry consumes one report. This rollback covers an observed write failure, not an operating-system crash between two separate file updates.
