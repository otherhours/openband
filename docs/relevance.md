# What deserves my attention?

## Scope and sequence

1. Keep the shared Lineup and comparison pages independent of the personal ranking. Broaden the public article pool from the same feed fetch without publishing descriptions or changing the API shape.
2. Interpret explicit rules locally, then rerank eligible stories, individual links and videos. Keep a record of why an item missed the cut. Never replace a blocked item with another blocked item to fill a quota.
3. Add low-friction decisions on each item and an editable rule list in Personalization. Preserve the sample, private reader, storage controls and keyboard navigation.
4. Exercise the ranking with controlled counterexamples, check the shipped browser bundle at both breakpoints, and independently review the boundaries.

## Design evidence

- [Carbonell and Goldstein on maximal marginal relevance](https://www.cs.cmu.edu/afs/cs/Web/People/jgc/publication/MMR_DiversityBased_Reranking_SIGIR_1998.pdf) separate relevance from redundancy. Reuse Openband's greedy diversity pass after applying exclusions and detecting meaningful headline changes.
- [YouTube on survey responses](https://blog.youtube/inside-youtube/on-youtubes-recommendation-system/) distinguishes valued time from watch time. Ask for retrospective feedback directly. Use opening a link to avoid repeats, never to learn a positive affinity.
- [Digital Inquiry Group on lateral reading](https://cor.inquirygroup.org/curriculum/collections/teaching-lateral-reading/) motivates retaining original links, including other outlets in a selected cluster even when the lead publisher is a preference.
- [Sentence Transformers on retrieval and reranking](https://www.sbert.net/examples/sentence_transformer/applications/retrieve_rerank/README.html) describes semantic candidate retrieval and a second scoring model. Embeddings could recover paraphrases that phrase rules miss. A local model would add download and inference costs to a phone session. Hosted inference over personal context would introduce a new data recipient and recurring cost. Start with bounded phrase rules and explainable headline cues. Before adding a model, compare its incremental retrieval quality on human-labelled pairs, false exclusions, phone latency and transfer size. Keep explicit rules authoritative.

## How to tune an edition

Use **Menu → Personalization**. Type one short preference per rule. The preview checks the proposed rule on its own against grouped stories. A match on an individual link or upload can still be useful when no grouped headlines match.

| Example | Effect |
| --- | --- |
| I live in Brooklyn | Prioritize headlines that mention Brooklyn. Personal details are optional. |
| Prefer topic science | Match the estimated story category. |
| Follow climate research | Prioritize matching headlines in each new edition. No background notifications. |
| Hide entity Prime Energy unless business implications | Suppress the named subject except when a headline in the group has a business cue such as revenue, margins or distribution costs. |
| Only show major developments in politics | Require a milestone cue or coverage by at least five outlets within the subject. Other topics remain eligible. |
| Headlines only for sports | Keep matching stories compact. The original reports remain accessible. |
| Hide publisher Semafor | Exclude recommendations led by that publisher. A report from it can still appear in a comparison. |
| Prefer creator Field trips | Promote uploads from this named creator among enabled channels. |
| Hide videos over 20 minutes | Filter known durations above the limit. Unknown lengths remain visible and labelled. |

The [rule interpreter](../supabase/functions/daymark/relevance.js) accepts a constrained set of English sentences. It normalizes case and punctuation and matches consecutive whole words. Aliases and fixed cues cover analysis, business implications, practical advice, long reads and selected kinds of controversy. It cannot infer a place from GPS, recognize every synonym, resolve ambiguous names or read a video transcript. Use an entity scope for literal names. Broad labels are estimates. Five outlets can publish the same wire story. A single important report can miss a coverage threshold. Always keep the common Lineup, Blindspots, original links and the unfiltered Deep reads desk available.

## Selection and limits

- The [hosted gatherer](../reader/public_edition.py) reuses the public feed fetch. It sends up to five additional dated headlines per publisher, 400 total, outside the three existing Deep reads publishers. It skips known cluster members and duplicate titles and URLs. These links use the existing closed article schema in `reads`. The hosted reader keeps them separate from the six multi-outlet stories. The standalone preview and owner builds retain their original inputs.
- Explicit exclusions and muted topics win even over positive feedback. An exception cancels only its own exclusion. A direct “Yes” or monitored update outranks soft rules. “Show less of” takes precedence over “Prefer” on the same item. Topic and outlet follows take priority over learned affinities, with space for discovery. A muted or filtered item never fills a vacant slot.
- [Ranking](../supabase/functions/daymark/story-picks.js) considers recency, edition prominence and evidence of practical, explanatory, lasting or consequential coverage. It penalizes similarity within the selection. Reading depth is a suggestion. “Brief” refers to the coverage note and available headlines. “Headline only” hides the extra panels in personal picks. No generated summary is attributed to a publisher.
- “Only if something changes” watches for a matching ID or at least three shared words of four or more characters covering at least 55% of the longer word set. A different quantity, negation or outcome verb can restore the story. This is a heuristic across available editions. Unrelated events can look alike, and a material change may be missing from a headline.
- A pre-read answer, retrospective answer or similar-item rating replaces the prior answer on that item. “Just curious” prevents even a save from teaching an interest. Opening alone never promotes a topic or publisher. Watch uses explicit feedback to adjust related uploads from the same creator and estimated topic. It has no playback timer. Reopening an item does not refresh the age of a prior endorsement.
- Rules are capped at 64 sentences of 180 characters each. They stay until edited, removed or reset. Item decisions and monitoring expire with the 90-day activity history. Affinity weights have a 30-day half-life. Local storage is shared by users of a browser profile. Unencrypted backups include rules, so treat them as personal data. The sample forgets changes on reload.

## Reproducing the checks

Run `node --test tests/relevance_test.js tests/story_picks_test.js` for controlled counterexamples and `python3 -m unittest discover -s reader` for link selection and publication boundaries. After `npm run build`, the existing Playwright journey in `scripts/ci/check-reading.mjs` exercises the sample and persistent browser at 390 and 1280 pixels. It checks the Prime exception, item decisions, video filtering, backups, shared Lineup and public-only request paths. These tests measure behavior on known inputs. They cannot establish that a particular reader feels better informed or regrets fewer clicks.
