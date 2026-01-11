<template>
  <v-card>
    <v-card-title class="text-h6 d-flex align-center">Spectrogram Demo
      <v-spacer />
      <v-select v-model="cmap" :items="cmaps" label="Colormap" style="max-width: 180px" density="compact" hide-details/>
      <v-text-field v-model.number="minDb" label="Min dB" type="number" density="compact" hide-details style="max-width: 120px" class="ms-2"/>
      <v-text-field v-model.number="maxDb" label="Max dB" type="number" density="compact" hide-details style="max-width: 120px" class="ms-2"/>
      <v-switch v-model="enableAdd" inset color="primary" label="Add rectangles" class="ms-4" />
      <v-text-field v-model="newLabel" label="New label" density="compact" hide-details style="max-width: 180px" class="ms-2" />
    </v-card-title>
    <v-divider />
    <v-card-text>
      <!-- Interactive spectrogram demo -->
      <SpectrogramContainer
        :data="data"
        :nTimes="nTimes"
        :nFreqs="nFreqs"
        :minDb="minDb"
        :maxDb="maxDb"
        :colormap="cmap"
        :fStartHz="0"
        :fStopHz="fs/2"
        :tStartSec="0"
        :tStopSec="duration"
        :annotations="annotations"
        :enableAdd="enableAdd"
        :initialHeight="height"
        @add-annotation="onAdd"
        @click-annotation="onClick"
      />
      <div class="text-caption text-medium-emphasis mt-2">
        Annotations: {{ annotations.length }} — click a rectangle to log it in console.
      </div>
    </v-card-text>
  </v-card>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import SpectrogramContainer from '~/components/SpectrogramContainer.vue'

// Demo resolution and display height.
const nFreqs = 2048
const nTimes = 1024
const width = 900
const height = 450
const minDb = ref(-100)
const maxDb = ref(0)
const cmaps = ['viridis', 'magma', 'plasma', 'inferno']
const cmap = ref('viridis')

// Fake signal parameters for axes labels.
const fs = 48000 // sample rate
const duration = 10 // seconds

const data = ref<Float32Array>(new Float32Array(nFreqs * nTimes))
const annotations = ref<Array<{id: string, u0:number, u1:number, v0:number, v1:number, label?: string}>>([])
const enableAdd = ref(false)
const newLabel = ref('Region')

onMounted(() => {
  // Generate synthetic spectrogram data with three moving peaks + noise.
  const arr = data.value
  function gauss(x: number, mu: number, sigma: number) { return Math.exp(-0.5 * Math.pow((x - mu) / sigma, 2)) }
  for (let t = 0; t < nTimes; t++) {
    const tt = t / (nTimes - 1)
    for (let f = 0; f < nFreqs; f++) {
      const ff = f / (nFreqs - 1)
      // Three moving peaks.
      const p1 = gauss(ff, 0.2 + 0.15 * tt, 0.01)
      const p2 = gauss(ff, 0.6 - 0.2 * tt, 0.02)
      const p3 = gauss(ff, 0.85, 0.03) * Math.sin(8 * Math.PI * tt) ** 2
      const noise = (Math.random() * 0.05)
      // Linear power -> dB.
      const power = 0.001 + 0.8 * (p1 + 0.8 * p2 + 0.6 * p3) + noise
      const db = 10 * Math.log10(power)
      arr[t * nFreqs + f] = db
    }
  }
  // Reassign to trigger spectrogram update (change reference).
  data.value = new Float32Array(arr)
})

function onAdd(a: {u0:number,u1:number,v0:number,v1:number}) {
  // a: {u0,u1,v0,v1} in normalized texture space from the overlay selection.
  const id = Math.random().toString(36).slice(2)
  annotations.value.push({ id, ...a, label: newLabel.value })
}

function onClick(a: any) {
  // Example: convert from UV box to Hz/sec for logging.
  const f0 = 0, f1 = fs/2, t0 = 0, t1 = duration
  const info = {
    id: a.id,
    fHz: [Math.round(f0 + a.u0 * (f1 - f0)), Math.round(f0 + a.u1 * (f1 - f0))],
    tSec: [ (t0 + a.v0 * (t1 - t0)).toFixed(2), (t0 + a.v1 * (t1 - t0)).toFixed(2) ],
    label: a.label || ''
  }
  // eslint-disable-next-line no-console
  console.log('Annotation clicked:', info)
}
</script>
