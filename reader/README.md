# Openband Read & Watch

For the public app, run `npm ci` and `npm run dev` from the repository root and visit `/app`. See the [public reader guide](../README.md) for recommendations and privacy controls.

The release pipeline uses `python3 reader/build_static.py --edition-data .ci/reader`. This path calls [public_edition.py](public_edition.py) directly and never runs article indexing. The manual GitLab preview uses `--public` to build a link-only HTML artifact for developers. Personalization is available in the hosted and Astro development readers.

Openband builds on Just-Rice's Groundish News feed collection, story clustering and coverage analysis. [Upstream repository](https://github.com/Just-Rice/groundish-news)

## Personal Python reader

The following commands run a separate local reader. It can include publisher and archive text. Keep its bundles and caches private.

Edition builds use Python 3.12 and Deno 2.9.8. Run these commands from the `reader/` directory with both on your path.

```sh
python3 server.py
```

Open [the live reader](http://127.0.0.1:8000/). The first run fetches the news feeds if there is no saved edition. A visit after 15 minutes starts a background refresh. The menu also has a **Refresh feeds** action. To choose a different port, run `python3 server.py 9000`.

## Build a standalone edition

```sh
python3 build_static.py
```

Open `docs/Openband-Groundish.html` directly in a browser. This single file includes the edition's articles and excerpts, coverage comparisons, video listings, and available local thumbnails. Indexed articles can be read offline. Opening a publisher link or playing a YouTube video requires internet access. The standalone edition opens videos on YouTube. Building a new edition updates the listings.

To re-export an existing build to a different path without fetching new feeds, run the export command.

```sh
python3 export_standalone.py --site docs --output Openband.html
```

## Serve the static site

The same build produces a multi-file site under `docs/`. To preview it locally, run the command below and open [the static reader](http://127.0.0.1:8010/).

```sh
python3 -m http.server 8010 --bind 127.0.0.1 --directory docs
```

Static readers can filter the videos included in the edition. Adding a creator outside the edition uses the live server. Use `python3 build_static.py 0` to refresh the local copy.

## Sources and coverage

The feed registry contains the publisher names, URLs and metadata used for each news refresh. The Wall Street Journal's world and U.S. business feeds come from Dow Jones. Semafor publishes its own RSS feed. The Washington Post's world feed can fall back to Feedly's syndicated copy, retaining canonical Post article links and publication dates. Associated Press and Reuters entries come from publisher-restricted Google News feeds. Watch reads each creator's public YouTube Atom feed and can show saved uploads when a refresh fails. [News registry](sources.py) · [Video feeds](watch_feed.py)

In the personal Python reader only, indexing looks for the article on the publisher’s site. If the page yields only a teaser or cannot be read, it checks existing Archive.today and Wayback Machine snapshots. The reader stores the paragraphs and their source in the edition. If retrieval fails, the publisher’s feed text or excerpt remains available. Publisher requests and archive lookups have separate time budgets, with story leads and Deep reads first.

Clustering compares the words in headlines and gives excerpts less weight. Two articles need shared, sufficiently distinctive terms before their similarity is evaluated. Groups merge when their combined headline vectors remain similar. The lineup requires at least two distinct publishers in a group. Different wording can split reporting about one event, and similar wording can combine separate events. Open a comparison to inspect the underlying headlines. [Clustering](cluster.py)

Each outlet counts once in the coverage breakdown. A blindspot flag compares the fraction of responding outlets on each side that carried an item. It requires at least five outlets covering the story overall, a coverage rate at or below 7% on one side, and at least 12% across three or more outlets on the other. The higher rate must also be at least 2.5 times the lower rate. Feed outages, a publisher's choice of sections and the sampling window all affect this signal. [Coverage calculations](analyze.py)

The upstream registry's political lean and factuality values are hand-entered approximations informed by AllSides, Ad Fontes Media and Media Bias/Fact Check. They describe publishers' overall output. Ownership is also recorded at the publisher level. Semafor's entry uses AllSides for lean and Media Bias/Fact Check for factual reporting. [AllSides rating](https://www.allsides.com/news-source/semafor-media-bias) · [Media Bias/Fact Check rating](https://mediabiasfactcheck.com/semafor-bias/)

In personal editions, short summaries select sentences from feed excerpts that overlap across outlets. Upstream also supports optional AI summaries when a supported provider SDK and credentials are configured. The ordinary reader, build and YouTube feeds work without API keys. [Extractive summaries](summarize.py) · [Optional provider configuration](llm_summary.py)

## Development

```sh
python3 pipeline.py 600         # Rebuild news data, reusing feeds cached for ten minutes
python3 -m unittest discover -v
```

The live server exposes `/api/stories`, `/api/story/<id>`, `/api/reads`, `/api/watch`, `/api/sources` and `/api/status`. The live news pipeline writes `data/stories.json`. The static build writes its client data to `docs/data/bundle.json` and `docs/watch.json`.

## License and attribution

Groundish News is licensed under the MIT License. Its copyright notice reads `Copyright (c) 2026 Just-Rice`. Openband's static build includes the original license in the site directory and inside the standalone HTML edition. [Upstream revision](https://github.com/Just-Rice/groundish-news/tree/7609552fdc953ab5a60a0e8da5125b733125e75d) · [Full license](LICENSE)
