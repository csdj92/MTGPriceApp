`prebuilt/lorcana.db` is the card catalog bundled into the APK, so first launch works offline and skips downloading every set.

Build it, don't copy it off a device:

```sh
npm run build:db
```

This runs the app's own first-launch sync and set import (`scripts/db/buildLorcanaDb.ts`) against the current file, refreshes every price from Lorcast, removes all user data (collections, decks, watchlist, price history), and only writes the file if every check in `scripts/db/bundledDbRules.ts` passes. `npm test` runs the same checks (`__tests__/prebuiltDb.test.ts`), so a device database copied in by hand fails CI.

Rebuild before each release to pick up new sets and prices.

`android/app/build.gradle` copies this file into `android/app/src/main/assets/www/lorcana.db` during `:app:preBuild`. If the file is missing, the app falls back to downloading the card data at runtime.
