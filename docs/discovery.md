# Public reader roadmap

The original discovery work below describes the earlier For you view. [My edition](relevance.md) replaces personal ranking with explicit exclusions.

## Audit and order of work

Starting at 5cc7170, the shared edition already groups headlines, offers a flip and comparison view, and explains recommendations. Browser history contains lightweight story signals. The public API supplies one edition, so it cannot establish a complete chronology or prove independent sourcing.

1. Reproduce lost follow-ups in For you. Test changed values and negation alongside actual repeats, with and without prior activity.
2. Inspect clustering errors upstream and check how ownership and wording are presented. Make chronology and evidence limits legible in comparison without inferring which outlet broke a story.
3. Exercise the resulting reader at phone and desktop sizes, including keyboard use, reranking, sample and owner isolation, and failed requests. Review findings independently and retest.
4. Defer cross-edition archives until stable event identity, retention and public schema changes can be evaluated. Never present similar wording alone as wire attribution.

## Product evidence

| Reference | Useful pattern | Decision for Openband |
| --- | --- | --- |
| [Ground News](https://ground.news/frequently-asked-questions) | Groups coverage with ownership, geography and political ratings | Distinguish measured outlet counts from independent corroboration. Show the limits of the feed sample. |
| [AllSides](https://www.allsides.com/blog/how-allsides-creates-balanced-news-step-step-guide) | Editorial selection across political perspectives | Let readers compare actual headlines without forcing a political pairing or implying equal evidence. |
| [Particle](https://particle.news/blog/introducing-particle-the-news-organized) | Story context and contrasting perspectives in one place | Keep the original wording and link directly to each report. A headline cannot establish the author's full argument. |
| [Google News](https://support.google.com/googlenews/answer/9005601) | Full Coverage limits personalization | Rank whole stories. Keep every outlet in a selected cluster accessible regardless of follows. |
| [Apple News](https://support.apple.com/guide/iphone/see-news-stories-chosen-just-for-you-iph5b557ed3d/27/ios/27) | Editorial selections alongside followed channels | Keep a predictable shared lineup and give the personal list a separate entrance. |
| [Feedly](https://docs.feedly.com/docs/how-does-deduplication-work) | Content overlap within a time window suppresses repeats | A headline-only browser has less evidence. Preserve potentially meaningful changes when pruning repeats. |
| [Inoreader](https://www.inoreader.com/features/filters) | Configurable duplicate rules at feed or folder scope | Keep suppression scoped to recommendations so the shared edition remains inspectable. |
| [Artifact, historical](https://techcrunch.com/2023/06/02/artifact-news-app-now-uses-ai-to-rewrite-headline-of-a-clickbait-article/) | Rewrote clickbait headlines | Retain titles as evidence for comparison. Let readers inspect literal changes. |
| [Flipboard](https://about.flipboard.com/how-it-works/) | Curated magazines collect related items | Preserve intentional topic choices and test room for discovery beyond them. |

[Helberger, Karppinen and D’Acunto](https://www.tandfonline.com/doi/full/10.1080/1369118X.2016.1271900) describe competing meanings of exposure diversity. Evaluate topic breadth, unfamiliar publishers and repeated events separately. A diverse list cannot establish a change in beliefs. [Wineburg and McGrew](https://journals.sagepub.com/doi/10.1177/016146811912101102) observed expert fact-checkers leaving a site to investigate its sources. Keep outbound links visible and make source checks easy. This desk research describes published features and studies, without access to competitors’ ranking internals.

## First pass, December 14, 2026

Completed priorities 1–3 above. The comparison page now shows the selected headline's publication time when it represents a single outlet. Expand Coverage timeline to inspect one representative report per outlet. Undated items come last. Times come from the feeds and may reflect revisions. The view cannot determine which journalist originated a claim. The comparison prompts readers to check bylines and original sources.

| Controlled case | 5cc7170 | df7089f |
| --- | --- | --- |
| Florida and Texas court decisions, 3 and 2 outlets plus 95 background items | One five-outlet false blindspot | Two separate stories, no blindspot |
| Four identical dated headlines in a small edition | Four singletons | One group |
| 20 simulated lists, changed numbers or negation retained | 0 of 40 | 40 of 40 |
| Case and punctuation repeats admitted | 0 of 40 | 0 of 40 |
| Mean topics and lead publishers in those lists | 4 and 4 | 5 and 6 |

The controlled ranking case in tests/story_picks_test.js alternates city and science follows over 20 variants of one headline template. Each pool contains two changes, two repeats and four unrelated stories. The two additional places explain the breadth increase. This checks suppression behavior and does not measure user satisfaction, production accuracy or political diversity. Identical story IDs still count as seen.

The clustering changes use log1p to avoid negative weights on excerpt terms, link adjacent exact copies when frequency blocking loses them, and cap each group's dated span at six days. Independent review caught a 15-day chain and missed signed amounts. Regression tests now cover both. The jurisdiction check only handles explicit US state court names, omits ambiguous Washington and abstains on multiple matches. English amount recognition is heuristic.

Local verification used Python unittest discovery in reader, Deno's frozen suite twice, Node story-pick tests, the Pages build and the Chromium reading journey at 390 and 1280 pixels. Comparison screenshots in the local reading-checks directory use the same public fixture at 390 and 1440 pixels. A repeat run exposed persisted Deno sample progress, so the historical follow test uses a fresh storage mock. That pass used fixtures only.

## Follow-up, December 14, 2026

### What changed since a save

A public bookmark already holds a snapshot of the selected reports and the local time of the save. Opening the title now uses that snapshot, including when a live story has the same ID. The separate comparison link opens the current edition. Saved articles that link directly to a publisher still open the publisher.

[The matcher](../reader/web/coverage.js) indexes the current edition once per comparison pass. It requires a generation time later than the local save time, two distinct URLs from separate outlets and a single matching cluster. A retained article must have the same ID, source ID and raw URL. Duplicate identities, evidence split across clusters and conflicting timestamps more than six days apart cause the comparison to abstain. Changing a tracking query can therefore break a match. Changing the cluster ID alone does not.

A headline change compares wording at the same retained link. Switching which report represents an outlet does not count as an edit. An additional outlet means it appears in the current group and was absent from the save. A missing outlet may reflect an outage or a different sample, so the reader makes no withdrawal claim. Multiple saved stories may overlap the same new group. This cannot reconstruct intermediate editions, detect every correction or establish independent reporting.

The comparison uses the existing save record even when learning is off. No new history or server requests are needed. The original date comes from the browser clock, so clock skew can delay comparisons. Removing the bookmark removes the baseline. Resetting recommendations preserves saves. Clearing the public reader removes them. The exported backup still contains the original snapshot.

### Historical evaluation

Use the [UCI News Aggregator dataset](https://archive.ics.uci.edu/dataset/359/news%2Baggregator) (2014). The archive used here has SHA-256 `1f5f08691f0ce576cb0b5cfdbcb8c55e0ec14dda8f3e07933da72c500338845a`. The dataset and URLs are excluded from Git. Both evaluations are offline once the archive is available.

```sh
mkdir -p reading-checks
curl -fL 'https://archive.ics.uci.edu/static/public/359/news+aggregator.zip' -o reading-checks/uci-news.zip
for split in development held-out; do
  python3 reader/evaluate_clusters.py reading-checks/uci-news.zip --split "$split"
  unzip -p reading-checks/uci-news.zip newsCorpora.csv | node scripts/evaluate-topics.mjs "$split"
done
```

[Clustering](../reader/evaluate_clusters.py) compares same-day pairs across distinct publisher labels. The reference is the aggregator's story label. Precision counts the fraction of grouped pairs that share a label. Recall counts the fraction of same-label pairs the algorithm groups. Totals are pooled across UTC days, giving large stories more influence. The model sees titles and timestamps only.

Development covered 266,965 headlines on 63 dates before June 1. The remaining 155,972 headlines on 42 dates supplied 8,987,210 cross-publisher reference pairs. Development trials included changes to term normalization, rarity weighting and similarity threshold. The selected combination keeps Unicode words and normalizes possessives, reduces the exponent on inverse document frequency to 0.8 and raises the threshold from 0.32 to 0.36. On development data it improved recall from 38.47% to 41.69% while preserving precision above 83%. The higher-recall 0.7 exponent at 0.32 reduced precision to 80.13%.

| Held-out metric | Before ded60ef | After ded60ef |
| --- | ---: | ---: |
| Precision | 90.92% | 91.05% |
| Recall | 36.66% | 39.00% |
| F1 | 52.25% | 54.61% |
| Pairs grouped with the same reference label | 3,294,427 | 3,505,177 |
| Pairs grouped with different labels | 329,044 | 344,406 |

The higher number of different-label pairs deserves monitoring even with a slightly higher precision rate. This historical proxy does not establish accuracy on live summaries, multilingual stories, political reporting or cross-edition joins. The multilingual unit tests cover selected word forms and scripts. They do not test translation or infer the meaning of differently phrased headlines.

[Topic evaluation](../scripts/evaluate-topics.mjs) takes the first six distinct publishers at most from each reference story and day, excluding single-publisher and mixed-category groups. The first title stands in for the lead. An unclassified lead may borrow a topic only if two or more separate publishers support it and it wins a majority of distinct wordings. Repetition and outlet ratings do not add votes.

The historical labels cover business, entertainment, science and technology, and health. We mapped entertainment to culture, health to science, and accepted science or technology for the combined category. Politics, world and general have no equivalent and are counted as unscored. Of 2,515 held-out groups, scored assignments rose from 562 to 814. Agreement among those assignments went from 488/562 (86.83%) to 716/814 (87.96%). Other headlines supplied 63 of the 814 assignments, with 59 agreements. This measures category fit on selected stories. It cannot establish whether a particular reader wants those stories.

### Source records and feed health

All 67 registry entries had an owner label. The audit checked several entries, leaving the rest unverified. [Versant's separation announcement](https://investors.versantmedia.com/news-releases/news-release-details/versant-begins-trading-nasdaq-today-independent-company) and [Comcast's filing](https://www.sec.gov/Archives/edgar/data/1166691/000162828026004994/cmcsa-20251231.htm) place CNBC under Versant after January 2, 2026. [Sky](https://skygroup.sky/en-gb/about) and NBC News use the same Comcast label. The Intercept's entry reflects its [spin-off](https://www.axios.com/2023/01/09/the-intercept-spinoff-independent-nonprofit) and [nonprofit filing](https://projects.propublica.org/nonprofits/organizations/921198452/202512659349301021/full). Seven outlets now share three registry labels. This count uses exact owner names, with no attempt to infer indirect control. Older saves show their own owner counts without attaching current outlet mappings.

The downloaded public edition from 17:50 UTC on December 14 had 96 of 105 working feeds. A local gather at 02:53 UTC on December 15 (December 14 in New York) had 104, covering 66 outlets, 2,577 articles and 183 story groups. Three outlets had recovered independently. The Independent returned compressed XML. Bounded gzip decoding restored 63 articles on a direct retry. National Post redirected to an HTML homepage and remained unavailable. News responses and their decoded contents are limited to 16 MiB each. Newsletters retain their 8 MiB limit.

Simulating a save of every story in the earlier edition yielded 33 comparisons against 32 distinct current groups, including 12 changed headline pairs. These editions used different builds and feed samples. This measures how often evidence was available in one replay, without a claim about linkage accuracy.

### Verification and next priorities

The browser journey exercises late responses, keyboard focus, current and saved links, backups, partial outages and filtering. Real public snapshots were replayed against the local build at widths 320, 390 and 1440 in Chromium and WebKit. Both stable and changed cluster IDs were checked. Screenshots and benchmark results remain in the local ignored reading-checks directory.

1. Review a labeled sample of live merges and misses using permitted metadata, including similarly worded regional events. Measure summary effects separately.
2. Find a supported National Post RSS endpoint and track which feeds fail repeatedly. Keep partial editions usable.
3. Evaluate missed joins caused by rotating URLs and inspect merged and split stories before relaxing the two-link rule. Require explicit evidence before attributing wire reporting.
4. Audit remaining ownership labels and document review dates and sources. Test topic calibration beyond the four historical categories.
