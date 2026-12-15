# Public reader roadmap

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
