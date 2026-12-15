# Filtering My edition and Watch

Openband collects one shared edition. The [browser](../web/personalization.js) evaluates the reader’s explicit exclusions locally. Every eligible entry starts visible. A single matching exclusion removes it from the filtered view. When nothing passes, the view stays empty.

## Two ways to filter

1. On a story, article or video, open **Does this matter to me?**. With no selection, **No, hide this story** hides just that story and its known member links. Check **Prime Energy** and **Logan Paul** to exclude future coverage of either. **Keep it** changes nothing. **Undo** reverses that action.
2. Open **Menu → Manage filters**. Browse the available subjects, publishers and creators, or type a rule. Inspect its interpretation, counts and example matches. Add it to activate it. Counts describe the proposed filter alone against loaded news and followed uploads. A feed outage can leave only one set of counts available.

My edition starts with the newest items. Choose **Most outlets first** to order by coverage breadth, then date. Both orders use IDs to break ties. The page size is 25. Search and content type narrow the current view. **Filtered out** shows each matching rule. **All items** bypasses exclusions for inspection. Watch keeps uploads in date order with a searchable **Filtered videos** list. The shared Lineup, Blindspots, Deep reads, newsletters and saves remain independently accessible.

An ordinary visit to `/app` starts in My edition once filters, individual exclusions or repeat removal are active. Explicit links such as `/app#stories`, `/app#for-you` and `/app#personalization` always choose their own destination.

## Rule examples

| Filter | Effect |
| --- | --- |
| `Hide Prime Energy OR Logan Paul` | Exclude either subject across publishers and creators. Prime Hydration is a recognized alias. Amazon Prime Day stays visible. |
| `Hide sports unless tennis` | Remove sports coverage except tennis. An independent Wimbledon filter can still apply. |
| `Hide (crypto AND price speculation) OR celebrity gossip` | Remove price forecasts about cryptocurrency and all matching celebrity gossip. |
| `Hide local news AND NOT New York` | Retain local coverage with a matching New York label. |
| `Hide publisher "News and Views"` | Match the lead publisher of a grouped story or the publisher of an article. Quotes protect words such as “and”. |
| `Hide creator "Field trips"` | Match the exact channel name after normalization. |
| `Hide phrase "Prime Energy"` | Match those words in headlines and video titles alone. |
| `Hide videos over 20 minutes OR videos with unknown length` | Apply a strict duration limit even if the feed omits the length. |
| `Hide items older than 3 days` | Use the latest publication time for a group or the item’s publication time. |
| `Hide stories with fewer than 4 outlets` | Apply a coverage threshold to grouped stories. |
| `Only show major developments in technology` | Hide technology items without five outlets or a recognized headline milestone such as a final verdict. Other subjects pass this rule. |

The [parser](../supabase/functions/daymark/filters.js) supports a limited English grammar. Start with “Hide”, “Exclude”, “Skip”, “Mute”, “Avoid”, “Don’t show me” or “I don’t care about”. NOT binds before AND, then OR. Parentheses override this order. A trailing “unless” or “except for” applies only to that rule. “Only show X if Y” means “Hide X unless Y”. Missing dates and lengths remain unknown through negation. Rules are limited to 500 entries of 240 characters each.

## Matching and its limits

- The [hosted gatherer](../reader/public_edition.py) reuses the existing fetch of up to 70 items per publisher. It keeps multi-outlet groups and adds eligible individual links beyond the Deep reads desk. It skips known group members, repeated URLs and duplicate titles when adding links. The browser suppresses desk links already represented by a grouped article ID.
- The reader checks the group headline, alternative headlines, video titles, exact creator names, [catalog labels](../supabase/functions/daymark/subjects.json) and headline topics. Narrow names stay narrow. A Bitcoin headline can match a Finance filter. A Bitcoin filter leaves unrelated financial news alone.
- The [label extractor](../reader/subject_tags.py) scans up to 1,500 characters of publisher or video feed descriptions. It can recognize Prime Hydration in the description of a video titled “The billion dollar hydration mystery”. Incidental mentions can match. An opaque title with no recognizable metadata can pass. Openband does not fetch transcripts or infer why the reader cares.
- Unlisted subjects use normalized whole words in titles or an exact creator name. Person, company, place, format and intent terms use the same catalog and text matching. Location means a mention. Suggested names use capitalization and may need editing. The reader never uses the device’s location.
- Coverage breadth and headline milestone phrases are rough proxies for significance. Short single-source reports can be important. Inspect the excluded list when using broad filters.

## Storage and recovery

[IndexedDB](../web/local-reader.js) keeps filters and individual hidden items in the public browser profile until removed or reset. Opened-item removal is off by default and uses IDs and group member IDs for 90 days. An unrelated item with the same headline stays eligible. A regrouped event without common IDs can reappear. Prior explicit mutes, compatible exclusion rules and individual skips migrate. Follows, historic engagement and saves do not create rules.

Pause with **Apply my filters**, restore individual entries, clear opening history, or reset all filters without deleting saved articles or creator choices. **Clear local data** also deletes saves. Exports include these records in plain JSON. Sample mode uses temporary memory. The owner reader and the portable edition have separate behavior.

## Publication and compatibility

The closed public schema allows up to 12 catalog labels per article or upload. Raw descriptions stay out of the public payload. The anonymous API returns labels only with `X-Openband-Tags: 1`. The proxy strips cookies and uses private caching for that response. Older clients receive the original shape. The [release job](../scripts/ci/deploy.sh) deploys the compatible handler before publishing labeled data. Scheduled publication checks the live capability header first. Keep the compatible handler during a Pages rollback. Rolling back the handler itself requires restoring an untagged public snapshot first.

Run `node --test tests/filters_test.js` and `python3 -m unittest discover -s reader` for matching and feed projection. The [browser checks](../scripts/ci/check-public.mjs) cover multi-select exclusions, undo, rule previews, independent feed outages, persistence, backup validation and access to the shared edition. See the [repository guide](../README.md) for build and release checks.

## Measuring filter quality

Run `npm run benchmark:filters` with the repository dependencies installed. See the [benchmark guide](../tests/filter-benchmark/README.md) for the labeled examples, known misses, consistency checks and 10,000-story workload. The release check compares individual decisions as well as overall error rates.
