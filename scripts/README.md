# Correcting an edition selection

Run these commands from the repository root. Set `OPENBAND_MAINTENANCE_DATABASE_URL` in your shell to the intended installation’s owner PostgreSQL URL. The operator needs write access to `daymark.thread_story`, `daymark.thread_follow` and `daymark.config`. Keep the reader application on its existing database role.

```sh
deno run --allow-env --allow-net scripts/editorial-maintenance.ts split-thread 51 55
deno run --allow-env --allow-net scripts/editorial-maintenance.ts prefer-feature 2026-12-04 104
```

Both commands preview the change in a read-only transaction. Append `--apply` to execute the selected command. The command rechecks the live state inside one transaction and prints the outcome. The numbers above are examples. Edition URLs carry story and article IDs. A story’s edition API record includes its `thread_id`.

**Split a thread.** The first ID identifies the current thread. The second identifies the first appearance that belongs on its own timeline. Review every listed occurrence. The new timeline contains that appearance and every later appearance from the same thread in publication order. The first moved story supplies the new permanent thread ID and its source supplies the initial citation. Old edition links and article decisions keep their IDs. A follow stays on the original thread. If its seen cursor was among the moved stories, it moves back to the last retained development. The new thread can be followed from its story page.

**Prefer a feature.** Choose an unpublished edition date and an ingested article. The preview identifies the publisher, title, estimated reading time and previous preference. Applying the command replaces the preference for that date. Publishing still checks the four-week window, full text, duplication, earlier appearances, owner feedback and whether the story was already chosen for today’s front page. If the preferred article fails a check, ordinary selection continues. Published editions retain their original feature.
