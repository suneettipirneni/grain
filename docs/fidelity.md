# Documentation fidelity checks

These comparisons exercise public API reference pages. The coverage numbers describe the selected package or page and the check named in each row.

| Reference | What Graindoc carries and renders | Remaining gaps |
| --- | --- | --- |
| [Discord.js Client](https://discord.js.org/docs/packages/discord.js/14.18.0/Client%3Aclass) and [ClientEvents](https://discord.js.org/docs/packages/discord.js/14.18.0/ClientEvents%3AInterface) | Inline type links, overload labels, constructor/property/method navigation, event payload definitions, and source-authored event descriptions. The local checkout exposes 83 typed Client events, with 81 enriched from its JSDoc. | The benchmark compares the published 14.18.0 reference with the local checkout. Remaining gaps include inherited-member expansion, version navigation, and site search. |
| [Sphinx Application API](https://www.sphinx-doc.org/en/master/extdev/appapi.html) | The published page imported as 89 declarations, including all 30 rendered `Sphinx.connect` signatures. The model preserves signature links, source links, parameter field lists, and version annotations. | The importer takes rendered Python-domain pages supplied by the caller. Additional Sphinx domains, guide navigation, and search indexes need dedicated integration. |
| [itoa Buffer, rustdoc](https://docs.rs/itoa/1.0.18/itoa/struct.Buffer.html) | The same crate release exposes both inherent methods plus 3 explicit trait, 7 auto-trait, and 8 blanket implementations in the Graindoc navigation. The portable model includes the provided method names, source links, and bound references such as `Integer` in `Buffer::format`. | Dedicated rustdoc search and broader validation against standard-library pages remain open. |

The [format guide](format.md) defines the portable documentation tree and full-excerpt ranges. The conformance runner verifies that consumers can resolve both kinds of links, retain source-authored event documentation, and import Sphinx overloads with structured content.
