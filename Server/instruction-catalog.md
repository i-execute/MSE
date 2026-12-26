# MSE instruction catalog

The gateway loads the selected self-contained type file and sends its exact UTF-8 text as the entire `system` message. There is no shared `base.md`, runtime concatenation, image suffix, or conversation history. Each model call contains a fresh `system` message and a separate `user` message with the structured question data. This is a local, versioned resource, not a model-provided instruction or a remote prompt. The source of a question, its text, captions, field labels, context and image data are separate, untrusted user-message data.

## Inventory

| File | Moodle core type | Representation boundary |
| --- | --- | --- |
| `type-01.md` | Calculated | Numeric instance; precision, units, sign |
| `type-02.md` | Calculated multiple choice | Exact displayed choices for the instance |
| `type-03.md` | Simple calculated | Numeric instance and visible constraints |
| `type-04.md` | Drag and drop into text | Existing ordered text caption contract; native interaction unchanged |
| `type-05.md` | Drag and drop markers | Native-only; no hidden targets or coordinates inferred |
| `type-06.md` | Drag and drop onto image | Native-only; no invented placement geometry |
| `type-07.md` | Description | Information only, not an answerable question |
| `type-08.md` | Essay | Plain-text practice response; no grade or attachment claim |
| `type-09.md` | Matching | One caption per visible field, ordered |
| `type-10.md` | Embedded answers (Cloze) | Mixed field representations in supplied order |
| `type-11.md` | Multiple choice | Single or multiple exact captions |
| `type-12.md` | Ordering | Native-only; no automatic arrangement |
| `type-13.md` | Short answer | Plain text; no hidden accepted variants inferred |
| `type-14.md` | Numerical | Numeric representation, sign and rounding |
| `type-15.md` | Random short-answer matching | One visible caption per supplied item |
| `type-16.md` | Select missing words | One exact caption per visible blank |
| `type-17.md` | True/False | Exact boolean choice caption |
| `type-18.md` | Other or unsupported | No model call, native handoff |

All prompts are numbered `type-01.md` through `type-18.md`. The first 17 follow the declared Moodle core order in the manifest; `type-18.md` is the explicit non-core/unsupported handoff. No additional prompt files are required.

`matching` is a legacy alias for `match`; an omitted type keeps the historical `multichoice` default. Explicit unknown types and plugins are not silently reclassified. A catalog of 17 core types is not a claim that every type can be mirrored or that a model grades or answers any live assessment correctly. The existing native UI fallback remains authoritative where the wire cannot represent the original controls.

## Wire contract

The requested model format is one complete JSON object with a string `answer`, numeric `confidence` in [0,1] and a brief `reason`, or a single `error` string. Surrounding whitespace is allowed; prose, fences, duplicate keys, unknown fields and mixed error/answer envelopes are rejected. For historical provider compatibility, absent confidence/reason metadata is accepted as unknown, finite scalar answers and representable structured arrays may be normalized, and the public explanation is limited to 120 characters. Unambiguous legacy case, label punctuation, index and boolean-synonym normalization remain accepted; heuristic nearest-caption matching does not produce a successful response. These compatibility conversions are not a grading guarantee. Failed responses do not carry a candidate answer. Existing rich-editor text writes use plain DOM text nodes, so markup-like response data is not interpreted as HTML. The legacy multi-field response represents values in supplied field order with ` | ` separators. If a caption or field cannot be uniquely represented, the model should return an error rather than guess. The local fixture evaluates representation and transport, not knowledge accuracy or scores. No screenshots, page credentials or question data belong in the static catalog.

The manifest is versioned and checked against a fixed allowlist. It must contain exactly 17 canonical entries in order, one numbered fallback, and the declared alias. The loader reads only fixed filenames. A missing, malformed or oversized file fails validation rather than falling back to an arbitrary instruction. Question text is bounded to 4000 characters, an option or label to 4096 UTF-8 bytes, fields to 128, options per list to 256, and serialized non-image prompt data to 128 KiB. Critical data that exceeds these limits is rejected rather than silently truncated. Restart the gateway after changing catalog files. Keep the loader, manifest, and instruction files in the same versioned release.

## Reference

The type inventory follows [MoodleDocs 5.3: Question types](https://docs.moodle.org/503/en/question_types) and the existing [Layer 1 inventory](layer1-question-types.json). The instructions are original MSE text; no third-party system prompt is copied or executed.

## Local verification

Run `npm run test:instructions` from the repository root. This checks the inventory and the application entrypoints with an isolated loopback model, then exercises installation/package completeness. It does not evaluate factual correctness on real questions. The optional `npm run test:instructions:soak` runs repeated local transport checks for `MSE_INSTRUCTIONS_SOAK_SECONDS` (default 10 seconds). Existing cache entries are not deleted or regraded by changing prompt files; a cache hit is not a new model evaluation. Unknown confidence stays unknown, and legacy cached model reasoning is not projected as a new short explanation.
