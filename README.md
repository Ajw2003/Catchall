# Catchall

**Open it: https://ajw2003.github.io/Catchall/**

Write it down fast. Find it later. One list for bugs, ideas, shopping and everything else, sorted for you by plain rules. No AI, no server.

```
you type ──> Rust core (sorts, finds, merges) ──> saved on this device
                                                        │  merge, then upload
                                                        v
                              your unlisted GitHub gist <──> your other devices
```

- `src/sort.rs`: the word lists that decide what a note is. Add your own words here.
- `src/list.rs`: checklists. In a note's text, `[ ] milk` is an item and `[x] milk` a ticked one.
- `src/notes.rs`: notes, merging and searching. The newest copy of a note wins; if two devices changed the same text at once, both versions are kept.
- `web/`: the page itself. JavaScript only draws the screen and talks to the browser and GitHub.

Build with `./build.sh` (needs Rust and its `wasm32-unknown-unknown` target); the app lands in `dist/`.
Test with `cargo test`, then `node tests/devices.cjs` (needs Playwright), which plays a PC and a phone syncing.

Notes can be as long as you like: the list shows the first line as the title. All notes together can sync up to 10 MB, the most GitHub allows for one gist file.

An unlisted gist is not encrypted: anyone who has its link can read it. Don't store passwords.
