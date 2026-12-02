# Coffee Ritual

A meditation built around the moment coffee is made. It moves through five stages: GRIND → BLOOM → DRIP → SWIRL → SERVE.
It's a static web app with no build step (`index.html`, `style.css`, `app.js`), packaged as a PWA (`manifest.webmanifest`, `sw.js`).

## Assets

If a file isn't there yet, the app uses its own placeholder instead: Canvas drawing for scenes, Web Audio synthesis for sounds.
Drop a file into the location below **with the exact name shown** and it replaces the placeholder automatically. No code changes needed.

| Location | File name | Contents |
|---|---|---|
| `assets/scenes/` | `1-grind.mp4` | Grinding beans macro (portrait, loop) |
| | `2-bloom.mp4` | Grounds swelling, bubbles popping |
| | `3-drip.mp4` | Drop forming and falling |
| | `4-swirl.mp4` | Swirl |
| | `5-serve.mp4` | Cup filling, steam |
| `assets/sounds/` | `roomtone.mp3` | Room tone that plays throughout (loop) |
| | `1-grind.mp3` … `5-serve.mp3` | Ambient bed for each stage (loop, same naming as the scenes) |
| | `drop.mp3` | One drop (one-shot, played when a DRIP drop lands) |
| | `pop.mp3` | One bubble pop (one-shot, played when a BLOOM bubble pops) |

- Videos: portrait (9:16), muted, loopable. H.264 MP4 recommended.
- Sounds: 30–60 second loops that join seamlessly work best.
- Drop and bubble sounds play in sync with the visuals. If your stage sound files already contain those sounds, set `syncedAccents: false` at the top of `app.js`.

## Viewing locally

The app needs a local server (opening the file with `file://` won't load the assets).

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000` in a browser. To view on a phone, open `http://<computer IP>:8000` on the same Wi-Fi.
(Offline caching (the service worker) only runs on `localhost` or HTTPS.)

Tip: `http://localhost:8000/?speed=20` runs the timeline 20× faster.
