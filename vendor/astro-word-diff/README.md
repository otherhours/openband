# Astro word comparison

Astro 7.4.14 uses `diffWords` to highlight configuration changes in `astro add`.
Openband supplies that function through an npm override scoped to this Astro version.
The upstream multi-file patch implementation affected by CVE-2026-147505 is
excluded from this package.

`diff/base.js`, `diff/word.js` and `util/string.js` are unmodified files from
the `libesm/` directory of the [diff 9.0.0 npm tarball](https://registry.npmjs.org/diff/-/diff-9.0.0.tgz).
The upstream BSD license is included in [LICENSE](./LICENSE).

When a release containing the [upstream fix](https://github.com/kpdecker/jsdiff/pull/740)
is available, remove the override, the local `diff` dev dependency, this directory
and its CI smoke test. Regenerate the lockfile and verify the installed version
and security report.
