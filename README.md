# Vellum

[![Deploy](https://github.com/kamilch1k/vellum/actions/workflows/deploy.yml/badge.svg)](https://github.com/kamilch1k/vellum/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**A one-button ink-physics arcade game.** Drag the gooey ink blob to pull back a
slingshot, release to fling it across the paper, and splatter through every
target to clear the level. Pure Canvas 2D, no engine.

### ▶ Play: https://kamilch1k.github.io/vellum/

## What's under the hood

- **Soft, gooey ink** rendered from overlapping radial-gradient lobes with
  velocity-based squash-and-stretch.
- **Fixed-substep physics** (gravity, air drag, restitution) decoupled from the
  render frame, with a predicted-trajectory preview while aiming.
- **Juice**: combo scoring, slow-motion on impact, screenshake, particle bursts,
  and a persistent, slowly-breathing ink-splatter layer.
- **Procedural audio** synthesized live with the Web Audio API (no asset files).
- **Seeded layouts** via a `mulberry32` PRNG — the level seed lives in the URL
  hash, so a layout is shareable by link.

No backend, no assets, no secrets — a single static bundle.

## Develop

```bash
npm install
npm run dev      # localhost:5173
npm run build    # typechecks, then builds to dist/
```

Built with TypeScript + Vite; deployed to GitHub Pages by the workflow on every
push to `main`.

## License

[MIT](LICENSE) © Kamil Gilfanov
