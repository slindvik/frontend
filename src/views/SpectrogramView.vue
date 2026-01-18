<template>
  <v-card>
    <v-card-title class="text-h6 d-flex align-center">
      <v-select v-model="selectedFeed" :items="feedOptions" label="Feed" density="compact" hide-details />
      <v-spacer></v-spacer>
      <v-select v-model="cmap" :items="cmaps" label="Colormap" style="max-width: 180px" density="compact"
        hide-details />
      <v-text-field v-model.number="minDb" label="Min dB" type="number" density="compact" hide-details
        style="max-width: 120px" class="ms-2" />
      <v-text-field v-model.number="maxDb" label="Max dB" type="number" density="compact" hide-details
        style="max-width: 120px" class="ms-2" />
      <v-btn size="small" class="ms-2" variant="tonal" @click="autoScale">
        Auto scale
      </v-btn>
      <v-btn size="small" class="ms-2" variant="tonal" :color="enableMarkers ? 'primary' : undefined"
        @click="enableMarkers = !enableMarkers">
        Markers
      </v-btn>
      <v-btn size="small" class="ms-2" variant="text" :disabled="!markers.length" @click="markers = []">
        Clear markers
      </v-btn>
      <v-chip v-if="markerDeltaText" size="small" class="ms-2" variant="tonal">
        Δ {{ markerDeltaText }}
      </v-chip>
      <v-chip size="small" class="ms-2" variant="tonal">
        Max texture {{ maxTextureSize ?? '—' }}
      </v-chip>
      <v-btn
        size="small"
        class="ms-auto"
        variant="tonal"
        :icon="isFullscreen ? 'mdi-fullscreen-exit' : 'mdi-fullscreen'"
        :title="isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'"
        @click="spectrogramRef?.toggleFs?.()"
      />
    </v-card-title>
    <v-divider />
    <v-card-text>
      <ScanLineGraph
        class="mb-4"
        :data="previewData"
        :minDb="minDb"
        :maxDb="maxDb"
        :fStartHz="fStartHz"
        :fStopHz="fStopHz"
        :height="previewHeight"
      />
      <!-- Interactive spectrogram demo -->
      <SpectrogramContainer ref="spectrogramRef" :data="data" :nTimes="nTimes" :nFreqs="nFreqs" :minDb="minDb" :maxDb="maxDb"
        :colormap="cmap" :fStartHz="fStartHz" :fStopHz="fStopHz" :tStartSec="tStartSec" :tStopSec="tStopSec"
        :tStartTimestampMs="tStartTimestampMs" :tStepSec="tStepSec" :tTimestampsMs="tTimestampsMs" :annotations="annotations"
        :markers="markers" :enableMarkers="enableMarkers" :enableAdd="enableAdd" :initialHeight="height"
        @add-annotation="onAdd" @click-annotation="onClick" @click-spectrogram="onSpectrogramClick" />
    </v-card-text>
  </v-card>
</template>

<script setup>
import { ref, onMounted, computed } from 'vue'
import SpectrogramContainer from '../components/SpectrogramContainer.vue'
import ScanLineGraph from '../components/ScanLineGraph.vue'

const nFreqs = ref(1)
const nTimes = ref(1)
const height = 'calc(100vh - 350px)'
const previewHeight = 160
const minDb = ref(-100)
const maxDb = ref(0)
const cmaps = ['viridis', 'magma', 'plasma', 'inferno']
const cmap = ref('viridis')
const maxTextureSize = ref(null)
const feedOptions = ref([])
const selectedFeed = ref(null)
const FEEDS_ENDPOINT = ''

const fStartHz = ref(0)
const fStopHz = ref(1)
const tStartSec = ref(0)
const tStopSec = ref(1)
const tStartTimestampMs = ref(null)
const tStepSec = ref(1)
const tTimestampsMs = ref([])

const data = ref(new Float32Array(1))
const annotations = ref([])
const enableAdd = ref(false)
const enableMarkers = ref(false)
const markers = ref([])
const newLabel = ref('Region')
const spectrogramRef = ref(null)
const isFullscreen = computed(() => Boolean(spectrogramRef.value?.isFs?.value))

const previewRowIndex = computed(() => {
  return 0
})

const previewData = computed(() => {
  const freqs = nFreqs.value
  const times = nTimes.value
  const arr = data.value
  if (!arr || !freqs || !times) return new Float32Array(1)
  const row = Math.max(0, Math.min(times - 1, previewRowIndex.value))
  const start = row * freqs
  if (typeof arr.subarray === 'function') {
    return arr.subarray(start, start + freqs)
  }
  const out = new Float32Array(freqs)
  for (let i = 0; i < freqs; i++) {
    const v = arr[start + i]
    out[i] = Number.isFinite(v) ? v : minDb.value
  }
  return out
})

const previewTimestampMs = computed(() => {
  const row = Math.max(0, Math.min(nTimes.value - 1, previewRowIndex.value))
  const ts = tTimestampsMs.value
  if (Array.isArray(ts) && ts.length) {
    const tMs = ts[row]
    return Number.isFinite(tMs) ? tMs : null
  }
  if (Number.isFinite(tStartTimestampMs.value)) {
    return tStartTimestampMs.value + row * tStepSec.value * 1000
  }
  return null
})

const markerDeltaText = computed(() => {
  if (markers.value.length < 2) return ''
  const a = markers.value[markers.value.length - 2]
  const b = markers.value[markers.value.length - 1]
  const delta = Math.abs(b.fHz - a.fHz)
  if (!Number.isFinite(delta)) return ''
  return delta >= 1000 ? `${(delta / 1000).toFixed(2)} kHz` : `${Math.round(delta)} Hz`
})

onMounted(() => {
  maxTextureSize.value = getMaxTextureSize()
  fetchFeeds()
  fetchScan()
})

function getMaxTextureSize() {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
  if (!gl) return null
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE)
  return Number.isFinite(max) ? max : null
}

async function fetchFeeds() {
  if (!FEEDS_ENDPOINT) {
    feedOptions.value = [1,2,3]
    selectedFeed.value = null
    return
  }
  try {
    const res = await fetch(FEEDS_ENDPOINT)
    if (!res.ok) throw new Error(`Feed request failed: ${res.status}`)
    const payload = await res.json()
    const feeds = Array.isArray(payload?.feeds) ? payload.feeds : (Array.isArray(payload) ? payload : [])
    const options = []
    const byName = {}
    for (const feed of feeds) {
      const name = typeof feed === 'string' ? feed : (feed?.name ?? feed?.id ?? null)
      if (!name) continue
      options.push({ title: name, value: name })
      byName[name] = feed
    }
    feedOptions.value = options
    if (!options.length) {
      selectedFeed.value = null
      return
    }
    if (!selectedFeed.value || !byName[selectedFeed.value]) {
      selectedFeed.value = options[0].value
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Failed to load feeds:', err)
  }
}

async function fetchScan() {
  try {
    const res = await fetch('http://localhost:3000/scans')
    if (!res.ok) throw new Error(`Scan request failed: ${res.status}`)
    const payload = await res.json()
    const scan = payload?.scans ?? payload
    // eslint-disable-next-line no-console
    console.log('Fetched scan payload:', scan)
    const frequency = Array.isArray(scan?.frequency) ? scan.frequency : []
    const powerRaw = Array.isArray(scan?.power) ? scan.power : []
    const rows = Array.isArray(powerRaw[0]) ? powerRaw : [powerRaw]
    if (!frequency.length || !rows.length) return

    const orderedRows = rows.slice().reverse()
    const times = orderedRows.length
    const freqs = frequency.length
    const flat = new Float32Array(times * freqs)
    for (let t = 0; t < times; t++) {
      const row = Array.isArray(orderedRows[t]) ? orderedRows[t] : []
      for (let f = 0; f < freqs; f++) {
        const v = row[f]
        const num = typeof v === 'number' ? v : Number(v)
        flat[t * freqs + f] = Number.isFinite(num) ? num : minDb.value
      }
    }

    const timestampRaw = scan?.timestamp
    const timestamps = Array.isArray(timestampRaw) ? timestampRaw : []
    const parseTimestampMs = (value) => {
      if (typeof value === 'number') return Number.isFinite(value) ? value : null
      const ms = Date.parse(value)
      return Number.isFinite(ms) ? ms : null
    }
    const parsedTimestamps = timestamps.map(parseTimestampMs)
    const orderedTimestamps = parsedTimestamps.slice().reverse()
    const parsedTimestamp = Array.isArray(timestampRaw) ? null : parseTimestampMs(timestampRaw)
    const timeStep = Number.isFinite(scan?.timeStepSec) ? scan.timeStepSec : 1
    const timeSpan = Math.max(0, times - 1)
    const spanSec = Math.max(1, timeSpan)
    data.value = flat
    nTimes.value = times
    nFreqs.value = freqs
    fStartHz.value = frequency[0]
    fStopHz.value = frequency[freqs - 1]
    tStartSec.value = spanSec
    tStopSec.value = 0
    tTimestampsMs.value = orderedTimestamps
    const firstTimestamp = orderedTimestamps.find((ms) => Number.isFinite(ms))
    const step = Number.isFinite(timeStep) ? timeStep : 1
    let startTimestamp = null
    if (Number.isFinite(firstTimestamp)) {
      startTimestamp = firstTimestamp
    } else if (Number.isFinite(parsedTimestamp)) {
      startTimestamp = parsedTimestamp + timeSpan * step * 1000
    }
    tStartTimestampMs.value = startTimestamp
    tStepSec.value = -Math.abs(step)
    autoScale()
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Failed to load scan:', err)
  }
}

function autoScale() {
  const arr = data.value
  if (!arr || !arr.length) return
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i]
    if (!Number.isFinite(v)) continue
    if (v < min) min = v
    if (v > max) max = v
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) return
  minDb.value = Math.floor(min)
  maxDb.value = Math.ceil(max)
}

function formatTimestampLabel(ms) {
  if (!Number.isFinite(ms)) return '—'
  const dt = new Date(ms)
  if (Number.isNaN(dt.getTime())) return '—'
  const yyyy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  const hh = String(dt.getUTCHours()).padStart(2, '0')
  const mi = String(dt.getUTCMinutes()).padStart(2, '0')
  const ss = String(dt.getUTCSeconds()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`
}

function getTimestampMsForV(v) {
  const ts = tTimestampsMs.value
  if (ts.length) {
    const maxIdx = ts.length - 1
    const idx = Math.max(0, Math.min(maxIdx, Math.round(v * maxIdx)))
    const tMs = ts[idx]
    return Number.isFinite(tMs) ? tMs : null
  }
  if (Number.isFinite(tStartTimestampMs.value)) {
    const rows = Math.max(1, nTimes.value - 1)
    return tStartTimestampMs.value + v * rows * tStepSec.value * 1000
  }
  return null
}

function onAdd(a) {
  // a: {u0,u1,v0,v1} in normalized texture space from the overlay selection.
  const id = Math.random().toString(36).slice(2)
  annotations.value.push({ id, ...a, label: newLabel.value })
}

function onClick(a) {
  // Example: convert from UV box to Hz/sec for logging.
  const f0 = fStartHz.value, f1 = fStopHz.value, t0 = tStartSec.value, t1 = tStopSec.value
  const info = {
    id: a.id,
    fHz: [Math.round(f0 + a.u0 * (f1 - f0)), Math.round(f0 + a.u1 * (f1 - f0))],
    tSec: [(t0 + a.v0 * (t1 - t0)).toFixed(2), (t0 + a.v1 * (t1 - t0)).toFixed(2)],
    label: a.label || ''
  }
  if (tTimestampsMs.value.length || Number.isFinite(tStartTimestampMs.value)) {
    const tMs0 = getTimestampMsForV(a.v0)
    const tMs1 = getTimestampMsForV(a.v1)
    info.tTimestamp = [formatTimestampLabel(tMs0), formatTimestampLabel(tMs1)]
  }
  // eslint-disable-next-line no-console
  console.log('Annotation clicked:', info)
}

function onSpectrogramClick(p) {
  if (!enableMarkers.value) return
  const span = fStopHz.value - fStartHz.value
  if (!Number.isFinite(span) || span === 0) return
  const u = Math.max(0, Math.min(1, p.u))
  const fHz = fStartHz.value + u * span
  const id = Math.random().toString(36).slice(2)
  const next = markers.value.slice(-1)
  next.push({ id, fHz })
  markers.value = next
}

</script>
