# LEGO Wishlist

Open the [GitHub Pages site](https://mreizinho.github.io/wishlist/) to add and manage entries manually. On the local app, use **Export wishlist**, then use **Import wishlist** on the hosted site to bring over entries. Both versions store edits in the current browser.

Run `node server.mjs` from this repository (Node.js 22 or newer) and open the [local app](http://127.0.0.1:4177/) for catalogue lookups.

Minifigs uses BrickLink IDs. Sets uses LEGO set numbers, including an optional variant suffix. Enter an ID and press Enter or select **Get details**, then review the fields and save. You can also enter details manually. Use the filters to find wanted, priority, acquired, scrapped, or too-expensive entries.

The local server reads `.env.bricklink` and `.env.brickset` from this repository or the parent Collector Guide checkout. It uses the Guide's BrickLink signing helper. Set lookup matches the number and variant against the local `brickset-catalog.jsonl` snapshot, following the 0937 Inventory workflow. It tries the Brickset API for numbers absent from the snapshot. Catalogue requests and credentials stay on the local server. Hosted catalogue lookups require a server-side integration.

The local Minifigs editor uses the BrickLink average sold price for the last six months in EUR. It prefers new sales and checks used sales when there are no new sales. To carry refreshed prices to GitHub Pages, save the local entries, export your wishlist, and import that export on the hosted app. Import merges newer BrickLink prices into entries with the same ID.

**Import from BrickLink** opens the code pill in Add Minifig. The hosted app uses the existing signed-in CMCollector importer, which accepts Star Wars BrickLink IDs. Sign into CMCollector in the same browser and allow the lookup popup. The local app handles BrickLink IDs across themes with the existing server configuration.

Minifig lookups use BrickLink's primary catalogue category as the theme. Use **Get BrickLink theme** when editing an existing minifig locally. Export and import merges newer BrickLink themes into matching hosted entries. The sidebar lists the distinct themes in the current section, and selecting multiple tags shows items in any selected theme.

The optional, git-ignored `wishlist-seed.json` contains the first import from the visible Minifigs and Sets tabs. A browser copies the snapshot on its first visit. Later edits live in that browser's local storage. Use the same browser profile and URL to return to the saved list. This version runs locally and has no live Google Sheets sync.
