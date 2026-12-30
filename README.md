# FlavorFight

An experimental two-team fluid/cellular-automata toy. Jelly (purple) and Marmalade (orange) take turns stamping flavor onto a grid; oversaturated cells overflow into their neighbours until the board settles.

## Develop

```bash
npm install
npm run dev
```

## Deploy

The site is served by Cloudflare at https://flavorfight.total-tossup-live-worker.workers.dev (jellyvsjam.com to follow). Every merge to `main` publishes it through the `Deploy` GitHub workflow. To publish by hand:

```bash
npm run deploy
```

## Play

Open the debug panel on the right:

- **Auto play** (or press `A`) runs a battle: coin flip, stamp, settle, repeat until one team leads by enough rounds.
- `Space` pauses the overflow and `→` steps it once.
- **Replay and video** replays the current battle, saves or loads a replay file, and records the board to a video.

A battle is deterministic: a replay file holds the seed, settings and every event, and playback is checked against a fingerprint of the final board.
