# Nuxt 3 + Vuetify Starter

A Nuxt 3 scaffold using Vuetify 3, matching the routes and layout from the Vite SPA.

## Quickstart

Prerequisites:
- Node.js 18+ (or 20+ recommended)

Install and run:
- `npm install`
- `npm run dev`

Build and start (production):
- `npm run build`
- `npm run start`

## Structure
- `app.vue` — Root app with `<v-app>` and Nuxt layout
- `layouts/default.vue` — App bar, drawer, theme toggle
- `pages/` — `index`, `table`, `form`, `about`
- `plugins/vuetify.ts` — Vuetify plugin and MDI icons
- `nuxt.config.ts` — Vuetify Vite plugin, fonts, transpile
 - `components/SpectrogramContainer.vue` — Fullscreen wrapper (auto-resize)

## Spectrogram (WebGL)
- Component: `components/SpectrogramGL.vue` — high-performance WebGL spectrogram.
- Demo page: `pages/spectrogram.vue` — interactive example with large synthetic data.

Props (SpectrogramGL):
- `data`: Float32Array | number[] — row-major array (nTimes x nFreqs) in dB.
- `nTimes`: number — number of time slices (rows).
- `nFreqs`: number — number of frequency bins (cols).
- `width`/`height`: number — canvas size in CSS pixels.
- `minDb`/`maxDb`: number — dB range mapped to colors (default -120..0).
- `dataVersion`: number — bump when mutating in place to force a refresh.
- `colormap`: 'viridis' | 'magma' | 'plasma' | 'inferno'.
- `fStartHz`/`fStopHz`: number — frequency axis range for labels.
- `tStartSec`/`tStopSec`: number — time axis range for labels.

Annotations:
- Pass `annotations: {u0,u1,v0,v1,label?}[]` (normalized 0..1 in UV space).
- Enable drawing via `:enableAdd="true"`; drag to add rectangles.
- Events: `add-annotation`, `hover-annotation`, `click-annotation`.

Fullscreen:
- Use `SpectrogramContainer` to get a fullscreen toggle button and automatic sizing via ResizeObserver.

## Notes
- Roboto is loaded via `<head>` links from Google Fonts.
- Material Design Icons via `@mdi/font` are included in the Vuetify plugin.
