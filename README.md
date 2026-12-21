# Openband

A minimal, self-hosted RSS news reader built strictly around **feeds → clusters → coverage → sources**. Uses only the Python 3 standard library and a static HTML/CSS/JS frontend—no package install, database, or external API keys required.

## Quick Start

```sh
python3 rss-core/server.py        # serves at http://127.0.0.1:8000
python3 rss-core/server.py 9000   # custom port
```

The first request fetches RSS/Atom/RDF feeds in the background and caches raw XML plus the generated edition under `rss-core/data/`. Visits after 15 minutes trigger a background refresh, or use **Refresh feeds** in the UI.

To build an edition from the CLI without starting the server:

```sh
python3 rss-core/edition.py       # fresh fetch
python3 rss-core/edition.py 600   # reuse cached feeds younger than 10 minutes
```

## Configuration

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `RSS_CORE_HOST` | `127.0.0.1` | Server bind address |
| `RSS_CORE_PORT` | `8000` | Server port |
| `RSS_CORE_DATA_DIR` | `rss-core/data` | Feed cache and `edition.json` directory |

Edit [`rss-core/sources.py`](rss-core/sources.py) to add, remove, or adjust feeds and outlet metadata (`lean`, `factuality`, `owner`, `country`). Outlets with `lean=None` remain searchable and clustered while staying excluded from spectrum skew and blindspot math.

## Architecture

```text
rss-core/
  sources.py     Outlet & feed registry
  feeds.py       Parallel RSS 2.0 / Atom / RDF fetcher, gzip + size limits, disk cache
  cluster.py     TF-IDF + inverted-index + average-link headline clustering
  analyze.py     Coverage rates, blindspots, ownership concentration, outlet framing
  edition.py     Pipeline writing atomic rss-core/data/edition.json
  server.py      Stdlib HTTP API + static file server for web/
  tests/         Unit tests for feeds, clustering, blindspots, edition, and server
web/
  index.html     Single-page shell (Clusters / Coverage / Sources)
  app.js         Vanilla JS client
  styles.css     Editorial stylesheet
  mark.svg       Icon
  fonts/         Bundled Geist and STIX Two Text fonts
```

## API

- `GET /api/status` — refresh state, errors, and edition metadata
- `POST /api/refresh` — trigger a background feed refresh
- `GET /api/stories` — filtered/sorted clusters (`q`, `sort`, `blindspot`, `min_outlets`, `owner`, `country`, `limit`, `offset`)
- `GET /api/story/<id>` — full outlet comparison and ownership breakdown for one cluster
- `GET /api/coverage` — corpus distribution, top owners, and flagged blindspots
- `GET /api/sources` — source registry with per-source feed health and item counts

## Verification

```sh
python3 -m unittest discover -s rss-core/tests -v
```

## License

MIT License. See [LICENSE](LICENSE). Built on Just-Rice's [Groundish News](https://github.com/Just-Rice/groundish-news). The bundled Geist and STIX Two Text fonts are licensed under their respective SIL Open Font Licenses in `web/fonts/`.
