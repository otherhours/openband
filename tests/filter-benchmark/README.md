# Filter accuracy benchmark

After `npm ci`, run `npm run benchmark:filters` with Node 24 and Python 3.11 or later. It tests the scorer, builds the reader and runs a fixed offline evaluation. Open `.ci/filter-benchmark/report.md` to see results by rule, format and individual mistake. No accounts, live feeds or viewing history are needed.

## What the labels mean

[The corpus](cases.json) contains 600 original English titles across 300 paired events and 17 rule sets. Half are video titles. The other half are article or grouped story headlines. Each case is a synthetic test of reader intent. These invented examples make no claims about actual events.

Each row has four fields in order. They are the event ID, expected decision, first version and second version. Both versions have the **same intended decision** under the scenario’s rules. The `media` list specifies the two formats. A string supplies only the title. An object can add a description, source name, publication age in hours, video duration in seconds, or alternative outlet headlines. The two versions are independent inputs. The reader never sees the other version or the label.

- For subjects, focus on what the coverage is about. A segment about Logan Paul or an upload from his channel should be hidden. A link to his previous episode in an unrelated description should pass. Some headlines deliberately omit identifying information. These cases measure the limitations of available metadata.
- Finance forecasts differ from reports of past prices. A discussion of advertising can be useful even when the reader excludes paid promotions. A scripted drama about influencers differs from a real creator feud.
- For explicit limits and sources, apply the rule literally. The lead outlet counts for publisher filters. Exact duration and age boundaries pass strict “over” and “older than” rules. The duration scenario explicitly rejects missing lengths. Outlet-count rules apply to groups.
- Exceptions affect their own rule. A sponsored analysis can pass an analysis exception and still be excluded by another rule for its publisher.

This balanced challenge set includes intentionally ambiguous cases. Its percentages describe these examples only. They do not estimate the prevalence of problems in a real feed. Review new expectations independently of the current implementation.

## Measurement

[Python projection](project.py) passes raw metadata through the public article and grouped-story projections and through the YouTube Atom parser. [The runner](run.mjs) uses the built reader’s video adapter, topic detection, classification, local rule store and filtering. It freezes the evaluation clock at noon UTC on 15 December 2026. The cases exercise filtering after grouping. They do not benchmark fetching, clustering or transcript analysis.

| Metric | Calculation | Initial result |
| --- | --- | ---: |
| Leakage | Unwanted items shown / all items labeled hide | 36/300 |
| Over-filtering | Wanted items hidden / all items labeled keep | 25/300 |
| Consistency | Pairs with the same decision / all pairs | 275/300 |

Agreement includes pairs where both decisions were wrong. Read all three numbers together. The [scorer](score.mjs) checks minimum coverage and rejects any new error or split pair by ID, even if another case improves. It also caps both error rates and sets a floor for consistency at the initial results. The [reference](baseline.json) records known failures and a digest of the exact inputs, rules and expectations.

[The scale check](scale.mjs) runs separately. It filters and sorts 10,000 distinct grouped stories with two to five outlets against 500 distinct rules. It checks order, membership and the number of matching reasons for every story. It reports one cold pass and the median of three passes with cached classification. The 30-second cold and 15-second warm ceilings catch major slowdowns on shared CI runners. They are generous failure limits. These measurements exclude network, rendering and interaction time.

## Reviewing changes

The GitLab `verify-filter-benchmark` test job runs on software pipelines before deployment, using the exact Pages build. The daily content-only refresh skips software checks. GitLab retains the report, scores, all item decisions and candidate snapshot for two weeks, including on a quality failure.

1. Inspect `report.md` and `decisions.json` under `.ci/filter-benchmark/`. Decision IDs end in `a` or `b` for the two versions. Inspect extracted labels, matching rules and original metadata in `cases.json`.
2. Compare the candidate with `diff -u tests/filter-benchmark/baseline.json .ci/filter-benchmark/candidate.json`. A changed digest means the case data changed. Review any relabeling and additions.
3. After verifying improvements, update the tracked baseline from the reviewed candidate to lock in the fixes. Rerun the benchmark. CI never rewrites expectations. Avoid replacing a known failure with an easier case.

[Browser checks](../../scripts/ci/check-public.mjs) separately exercise the interface, migration of explicit preferences, repeat expiry, two-tab updates, reloads and backup recovery.
