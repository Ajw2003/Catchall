# Catchall

Write it down fast. Find it later. One list for bugs, ideas, shopping and everything else, sorted for you by plain rules. No AI, no server.

```
you type ──> Rust core (sorts, finds, merges) ──> saved on this device
                                                        │  merge, then upload
                                                        v
                              your unlisted GitHub gist <──> your other devices
```

- `src/sort.rs`: the word lists that decide what a note is. Add your own words here.
- `src/notes.rs`: notes, merging and searching. The newest copy of a note wins.
- `web/`: the page itself. JavaScript only draws the screen and talks to the browser and GitHub.

Build with `./build.sh` (needs Rust and its `wasm32-unknown-unknown` target); the app lands in `dist/`.
Test with `cargo test`, then `node tests/devices.cjs` (needs Playwright), which plays a PC and a phone syncing.

An unlisted gist is not encrypted: anyone who has its link can read it. Don't store passwords.
