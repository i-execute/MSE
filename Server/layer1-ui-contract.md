# Layer 1 display inventory

MSE's existing `mse-snif-1` / Layer 1 is a versioned project envelope, not Moodle's entire plugin API. `layer1-question-types.json` records the public core inventory next to the existing MSE labels; it is descriptive metadata, not an assertion of answer-handling support and not an alternate wire protocol.

## Moodle core vs MSE Layer 1

MoodleDocs 5.3 documents 17 standard question type names, including non-interactive Description. Ordering entered core in Moodle 4.4. Other question plugins can add types; there is no fixed universal count for every installation. `multichoice` may have single or multiple choices, `match` is Matching, and `multianswer` is Cloze. The extra MSE labels `matching`, `multichoiceset`, `dragdrop`, `gapfill` are not distinct Moodle 5.3 standard core names. MSE currently lists 18 Layer 1 identifiers, 15 declared in its legacy answer-handling type registry and 3 explicitly marked unsupported for that legacy processing (`ddmarker`, `ddimageortext`, `dragdrop`). The 3 standard core names outside Layer 1 are `description`, `ordering`, `randomsamatch`. Description and Ordering retain explicit legacy unsupported labels; Random Short-Answer Matching is outside the legacy processing registry. Those facts do not prevent the separate local presentation paths below. PHP API class names such as `random` and `missingtype` are technical helpers, not separate interactive forms.

- [MoodleDocs 5.3 question types](https://docs.moodle.org/503/en/question_types)
- [Moodle 4.4 release notes](https://moodledev.io/general/releases/4.4)
- [Question type plugins](https://moodledev.io/docs/4.5/apis/plugintypes/qtype)
- [Third-party question types](https://docs.moodle.org/502/en/Third-party_question_types)
- [Moodle PHP API](https://phpdoc.moodledev.io/4.4/functions_q.html)

## MoodleSolver public documentation comparison

Reference: `i-execute/MoodleSolver`, commit `236f99f1622a17a6315f07e51c26818ad3e0d2b5`. Its README describes common fields such as question text, question type, options, selected state, dropdowns, text inputs, page/time/button metadata and separate image references. MSE documents analogous high-level display names, but it also has its own identity, layer, option metadata and media shape. The formal `moodlesolver/schema/quiz_protocol.json` referred to in the README is absent from that Git tree. Exact field types, nesting, ordering, identity/hash semantics and compatibility of every question type therefore cannot be certified from the documented metadata. No code from MoodleSolver is imported into MSE.

## Local presentation and manual interaction

The wire taxonomy above remains unchanged. The local UI path is separate from the legacy answer-processing registry and is chosen from the controls actually present on the current question. A native fallback is presentation coverage, not an assertion that the extension can perform a custom interaction.

| Moodle standard name | Typical learner control | Extension manual presentation path |
|---|---|---|
| calculated | Numeric field | Visible native input |
| calculatedmulti | One/multiple choice | Existing native radio / checkbox |
| calculatedsimple | Numeric field | Visible native input |
| ddwtos | Text blanks with draggable items | Host interaction |
| ddmarker | Marker(s) positioned on a background image | Host interaction |
| ddimageortext | Drag text / images into visible zones | Host interaction |
| description | Instructions / media; no response field | Information only |
| essay | Plain text, rich text, attachments only or text with attachments | Mirror a visible plain textarea; hand off rich editing or files to the original page |
| match | Independent select controls for each pair | Visible native select per field |
| multianswer | Cloze text, numeric, choice and select controls | Visible native controls per field |
| multichoice | One or multiple choice | Existing native radio / checkbox |
| ordering | Reorder horizontal/vertical items, text or media | Host interaction |
| shortanswer | Text field | Visible native input |
| numerical | Numeric response (may use text input) | Visible native input |
| randomsamatch | Independent selects rendered like Matching | Visible native select per field; not a new Layer 1 wire type |
| gapselect | Select for each gap; option sets may differ | Visible native select per field |
| truefalse | One of two choices | Existing native radio |

Project aliases and plugin labels: `matching` and `multichoiceset` use the corresponding native select or choices above; `gapfill` only uses the panel for editable supported native controls and otherwise keeps the host interaction; `dragdrop` uses the host interaction. Other plugin names, custom combobox/listbox markup, rich editors and unsupported arrangements are not inferred from captions as alternate controls.

References on the specific question types: [Ordering](https://docs.moodle.org/503/en/Ordering_question_type), [Markers](https://docs.moodle.org/503/en/Drag_and_drop_markers_question_type), [Drag onto image](https://docs.moodle.org/503/en/Drag_and_drop_onto_image_question_type), [Description](https://docs.moodle.org/503/en/Description_question_type), [Cloze](https://docs.moodle.org/503/en/Embedded_Answers_(Cloze)_question_type), [Random short-answer matching](https://docs.moodle.org/503/en/Random_Short-Answer_Matching_question_type), [Select missing words](https://docs.moodle.org/503/en/Select_missing_words_question_type). In marker questions the learner does not see predefined target areas, unlike drag onto image; the extension does not guess coordinates or emulate host JavaScript. No change to network payload, grading, automatic response handling or submission is implied by the table.

## UI presentation boundary

One current question is displayed, with already loaded original artwork when it exists. Option thumbnails are drawn locally from the existing question DOM without network retrieval, pixel reads or alteration of answer handling. Only an unambiguous exact existing caption associates an option with its artwork; duplicate or unavailable images keep their visible label and an honest unavailable marker. Image-only questions keep their text/alternative-description fallback. Text-only rows remain compact; larger text/images may grow at high zoom instead of being clipped. The neutral presentation fixtures exercise the declared type names and artificial display results, including the unsupported states; they do not prove actual Moodle answer submission, plugin support or compatibility with an arbitrary site. The existing Layer 1 backend contract and legacy unsupported answer-handling type registry are unchanged. All reported manual interaction tests run on isolated synthetic browser fixtures; they are not tests against a production Moodle installation.


The presentation layer preserves a native single-selection listbox (`size > 1`) separately from a collapsed combobox and a multi-select. It updates labels, validation state, direction, constraints and dependent options when the page changes a field. In the attachment-only Essay mode, the extension offers the host controls instead of an empty answer; it never creates a second file picker, chooses a file or uploads anything. For an embedded editor frame it focuses the original frame without reading its contents. These paths are based on the [Moodle Essay format documentation](https://docs.moodle.org/500/en/Essay_question_type) and were exercised in neutral local fixtures.

For Cloze and Select missing words, standard visible text fields or selects embedded directly in the question text are marked with numbered gaps in the panel. Each marker matches its labeled editor; the displayed prompt does not concatenate all dropdown choices. The [core Cloze renderer](https://phpdoc.moodledev.io/main/d3/d80/classqtype__multianswer__renderer.html) renders subquestions within the main question text. This presentation is separate from the original question text and transport data.

The repository also replays the structural markup of five archived Moodle demo question types (Multiple choice, Drag and drop into text, Short answer, Matching, True/false), each in attempt and review mode. `tests/lib/neutralize_recorded_question_shapes.py` regenerates the ten fixtures using new neutral content, local IDs and self-contained geometric images. Page scripts, external resources and original responses are never replayed. A matching row may contain a photograph or diagram instead of words: the extension shows that original, already loaded visual beside the corresponding menu and leaves the host’s read-only state intact. This is offline markup replay, not a live Moodle installation.

For manual text entry the panel preserves explicit `inputmode` / `enterkeyhint` and the page's applicable capitalization, correction and spelling hints, including form defaults for capitalization and correction. Source field names, form IDs and autocomplete metadata are not copied. The tests verify DOM hints on Chromium/WebKit, not the physical keyboard or an OS spelling service. Reference: WHATWG HTML Living Standard, “Interaction”: spellchecking, autocapitalization, autocorrection and the enterkeyhint attribute.

### Question notation in the reader

The question heading can preserve HTML subscript/superscript and simple semantic MathML (fractions, powers, roots and small tables). KaTeX's default semantic companion and MathJax's assistive MathML are read only as alternatives to the same visible formula; the visual renderer and source annotation are not repeated. The reader constructs an allowlisted local MathML tree rather than copying HTML, styles, handlers, IDs or links. A named unsupported expression uses its existing accessible description. An unnamed unsupported expression offers **View original notation**, which focuses its original element without navigating or selecting an answer. Long expressions scroll within the heading. The neutral examples cover these presentation contracts, not every TeX renderer or a live Moodle installation. Public source context: MoodleDocs, *MathJax filter* and *Using TeX Notation*; KaTeX, *Options*, `output`; W3C, *MathML Core*.
