# Vuetify Frontend Starter

A minimal Vue 3 + Vite + Vuetify 3 scaffold with a basic layout, router, data table, and form.

## Quickstart

Prerequisites:
- Node.js 18+ (or 20+ recommended)

Steps:
1. Install dependencies
   - `npm install`
2. Start dev server
   - `npm run dev`
3. Build for production
   - `npm run build` and `npm run preview`

## Project Structure

- `index.html` — App entry
- `src/main.js` — Bootstraps Vue, Vuetify, and Router
- `src/App.vue` — Root component
- `src/layouts/DefaultLayout.vue` — App bar, drawer, theme toggle
- `src/router/index.js` — Routes: Home, Table, Form, About
- `src/components/HelloCard.vue` — Example component
- `src/views/*` — Sample views
- `src/components/SpectrogramGL.vue` — WebGL spectrogram (large matrices)
- `src/views/SpectrogramView.vue` — Spectrogram demo page (`/spectrogram`)
- `src/components/SpectrogramContainer.vue` — Fullscreen wrapper with ResizeObserver

Spectrogram annotations:
- Enable add-mode on the demo page to draw rectangles.
- Hover shows a popup with the label; click logs details to console.
- The component emits `add-annotation`, `hover-annotation`, and `click-annotation` events.

Fullscreen:
- The demo uses `SpectrogramContainer` which adds a fullscreen toggle and auto-sizes the spectrogram.

Spectrogram props (key):
- `data`: Float32Array | number[] — row-major (nTimes x nFreqs) in dB
- `nTimes`, `nFreqs`: matrix dimensions
- `minDb`, `maxDb`: dB range mapping to colors
- `dataVersion`: number — bump when mutating in place to force refresh
- `colormap`: viridis | magma | plasma | inferno
- `vite.config.js` — Vite + Vuetify plugin config
- `package.json` — Scripts and deps

## Customize
- Update layout icons, links, and branding in `src/layouts/DefaultLayout.vue`.
- Add new pages by creating a view under `src/views/` and registering a route in `src/router/index.js`.
- Replace sample table data with real API calls in `src/views/TableView.vue`.
- Hook the form submit to your backend in `src/views/FormView.vue`.

## Notes
- Roboto fonts are self-hosted from `public/fonts/roboto` and loaded via `src/styles/roboto.css`.
- Material Design Icons are provided via `@mdi/font` and imported in `src/main.js`.

Enjoy building!
