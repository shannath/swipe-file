# Swipe File

A private place to keep everything worth stealing: articles, websites, tweets, designs, and single
lines from pages, email and books. Inspired by the swipe file in Austin Kleon's *Steal Like an Artist*.

Notion is the database. A small web app sits on top, and everything saves through it:

| From | How |
|---|---|
| Chrome | Select words and press ⌥⇧S, right-click, or use the toolbar button (adds a note, category or screenshot) |
| iPhone | Share → Swipe File, from any app |
| Other Mac apps | Select words → Services → Swipe File |
| Apple Books | `npm run books` on the Mac, or share a passage on the iPhone |
| Kindle | `npm run kindle -- books.json`, for clippings exported from elsewhere (the shape is at the top of `tools/kindle-import.mjs`) |
| The app itself | Paste a link, some words or a picture |

New things are filed into a category automatically. Highlights link back to the exact passage.

- **Today**: one line to reread, the words to use, and a few things worth another look. New each day and the same on every device
- **Steal list**: the few things you mean to use, each with a note on how you'll steal it
- **Books**: every book with its real cover and all its highlights in one place
- **Ideas**: business ideas, your own or stolen, as a list of titles; click one to open the whole idea
- **Lexicon**: words and phrases to speak with. Three a day come back for you to use in a sentence of your own, until each has had about 38 uses
- **Library**: search and filter everything; copy any selection as Markdown
- **Read later**: read saved articles and highlight inside them
- **Clear out**: old things with no note and not on your steal list, one at a time, keep or bin

## Try it with made-up entries

```bash
npm install
npm run demo
```

Open http://localhost:8787 and sign in with `demo-demo-demo-demo-demo`.

## Set up your own

1. **Notion.** Create an internal integration with read, update and insert access, and connect it to a page.
2. Copy `.env.example` to `.env`, fill in the first two lines, and run `npm run setup`. That creates the
   Swipe File database and your `LIBRARY_KEY`, the key you sign in with.
3. **Host it.** Import this repo in Netlify and set `NOTION_TOKEN`, `NOTION_LIBRARY` and `LIBRARY_KEY` as
   environment variables (scope: Functions, marked secret). There is no build step.
4. **Shortcut.** `npm run shortcut -- https://your-address`, then redeploy so "Set up" in the app offers it.
5. Open the app and follow **Set up** for Chrome and iPhone.

Have a CSV of X bookmarks or YouTube videos? `npm run import -- x file.csv` or `npm run import -- youtube file.csv`. A `category` or `tags` column is used as it is.

Coming from Ledger? Connect its database to the same integration in Notion, then run `npm run ledger`.

To change your key, change `LIBRARY_KEY` and redeploy. Every device then has to sign in again.

## How filing works

If a source has mostly been filed one way before, that wins, so your corrections stick. Otherwise Claude
picks from your categories; without an API key, keywords do. Netlify supplies the key through its AI
Gateway and bills it to your credits. `SWIPE_MODEL` changes the model (default `claude-haiku-5-5`) and
`SWIPE_AI=off` turns it off. Books are filed once per book, not per highlight.

What Claude sees: the title, source, your note and up to 1,500 characters of the text.

## Good to know

- Add categories from any item, or in Notion. Don't rename the database's columns.
- Things deleted directly in Notion disappear from the app within a day, or straight away with "Refresh everything".
- Some sites block automated reading. The link is still saved; saving from Chrome includes the article text.
- The library's Notion token stays on the server. Devices only ever hold your library key.

## Code

`src/` is the API (`app.mjs` routes, `notion.mjs` storage, `parse.mjs` and `extract.mjs` input,
`categorize.mjs` filing). `public/` is the app, with no framework or build. `extension/` is Chrome,
`tools/` the shortcut and Books import. `npm test` runs against an in-memory stand-in for Notion.
