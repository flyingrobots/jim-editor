# Browser bundle

Wesley's playground vendors Jim's browser entry point as `site/jim-web.js`.
Build it from a Jim commit with:

```sh
npm ci
npm run web:bundle -- --outfile <path>/jim-web.js
```

The command bundles `src/web/mount-jim-browser.ts` as one ES module for the
browser. Its inputs are pinned: the Jim commit, `package-lock.json`, and the
exact `esbuild` devDependency. The script refuses to run if the installed
esbuild differs from the pinned version, and prints the bundle's SHA-256.
Without `--outfile` it writes `dist/web/jim-web.js`.

Two clean installs of the same commit produce byte-identical bundles;
`tests/web-bundle.spec.mjs` checks the pin and repeated builds.

When you refresh Wesley's copy, record the Jim commit and the SHA-256 in the
Wesley commit message. Never edit the vendored bundle by hand: fix the Jim
source or its dependency, then rebuild.
