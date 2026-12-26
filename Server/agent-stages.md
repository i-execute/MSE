# Request progress

The agent endpoint already uses SSE `stage` and `result` events when the client requests an event stream. Progress describes delivery and observed upstream output; it does not expose inference or predict success.

| Observation | Display |
| --- | --- |
| The client is sending the request and has not received a stage | **Sending request** |
| The existing stage is `looking at image` | **Looking at image** is an image-input label: the request contained image data. It does not confirm that a provider examined the image. An image element in the page is not evidence that an image was sent. |
| The server acknowledges the request with `receiving response` | **Thinking** means the request is pending, not proof of a model’s private reasoning. |
| The server emits the existing `reasoning` stage | **Reasoning…** restores the compact progress label for that stage, without displaying raw reasoning or claiming internal model state. |
| `stage` is `writing answer` and `phaseSource` is `content-delta` | **Writing answer**. The gateway observed a nonempty output delta on a successful upstream SSE response. No delta text is included in this stage. |
| `writing answer` without `phaseSource` | Legacy/buffered completion: keep the prior label rather than claiming the start of visible output. The result can arrive without a separate writing phase. |
| Result, error, abort, timeout or completion | End the pending indicator. A failed operation or a stale view is not a continuing request. |

Event names, the existing `stage` strings, the `result` payload, and JSON-only responses remain compatible. Older clients may ignore the optional field. Older servers and JSON-only backends need not provide an output-start signal.

## Model labels

The existing authenticated device check `GET /mse/v1/me` adds `configuredModel: string | null`: a displayable configured model ID or first available candidate, for an allowed device only. Unset, non-displayable, pending and revoked values are null. Unknown devices still get the normal 401 response. The legacy `model` field keeps its original semantics (including its compatibility fallback); do not substitute it when `configuredModel` is explicitly null. This label does not promise that the model will handle the next request.

A successful existing agent result's `model` identifies the upstream-reported model or the model ID actually requested for that successful attempt, including fallback. A cache hit is not a new inference: a historical model ID is attribution only, and the legacy string `cached` is not a model name. Rendering these fields does not need another fetch, a model list or an admin credential. The public production health payload stays unchanged.

Stage frames carry progress identifiers only, not public textual answer chunks. The client can show the complete final `answer` already returned by the existing result; it should not invent intermediate text, expose private reasoning, or turn the progress marker into a second answer stream.
