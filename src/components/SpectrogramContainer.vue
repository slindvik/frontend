<template>
  <div ref="container" class="sgc-container" :style="containerStyle">
    <!-- GL renderer sized to the container -->
    <SpectrogramGL
      :key="fsKey"
      v-bind="passThroughProps"
      :width="cw"
      :height="ch"
    />
    <v-btn
      size="small"
      class="sgc-fs-btn"
      variant="flat"
      color="primary"
      :icon="isFs ? 'mdi-fullscreen-exit' : 'mdi-fullscreen'"
      @click="toggleFs"
      :title="isFs ? 'Exit fullscreen' : 'Enter fullscreen'"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import SpectrogramGL from './SpectrogramGL.vue'

const props = defineProps({
  data: { type: [Float32Array, Array], required: true },
  nTimes: { type: Number, required: true },
  nFreqs: { type: Number, required: true },
  minDb: { type: Number, default: -120 },
  maxDb: { type: Number, default: 0 },
  colormap: { type: String, default: 'viridis' },
  fStartHz: { type: Number, default: 0 },
  fStopHz: { type: Number, default: 1 },
  tStartSec: { type: Number, default: 0 },
  tStopSec: { type: Number, default: 1 },
  tStartTimestampMs: { type: Number, default: null },
  tStepSec: { type: Number, default: 1 },
  dataVersion: { type: Number, default: 0 },
  annotations: { type: Array, default: () => [] },
  markers: { type: Array, default: () => [] },
  enableMarkers: { type: Boolean, default: false },
  enableAdd: { type: Boolean, default: false },
  initialHeight: { type: Number, default: 450 }
})

const emit = defineEmits(['add-annotation','hover-annotation','click-annotation','click-spectrogram'])

const container = ref(null)
const cw = ref(0)
const ch = ref(0)
const isFs = ref(false)
// Increment to force remount of the GL component after fullscreen transitions.
const fsKey = ref(0)
let ro

// Container controls layout and fullscreen sizing for the WebGL view.
const containerStyle = computed(() => ({
  position: 'relative',
  width: '100%',
  height: isFs.value ? '100vh' : props.initialHeight + 'px',
}))

// Proxy props/events to the WebGL renderer while keeping this container focused on layout.
const passThroughProps = computed(() => ({
  data: props.data,
  nTimes: props.nTimes,
  nFreqs: props.nFreqs,
  minDb: props.minDb,
  maxDb: props.maxDb,
  colormap: props.colormap,
  fStartHz: props.fStartHz,
  fStopHz: props.fStopHz,
  tStartSec: props.tStartSec,
  tStopSec: props.tStopSec,
  tStartTimestampMs: props.tStartTimestampMs,
  tStepSec: props.tStepSec,
  dataVersion: props.dataVersion,
  annotations: props.annotations,
  markers: props.markers,
  enableMarkers: props.enableMarkers,
  enableAdd: props.enableAdd,
  onAddAnnotation: (a) => emit('add-annotation', a),
  onHoverAnnotation: (a) => emit('hover-annotation', a),
  onClickAnnotation: (a) => emit('click-annotation', a),
  onClickSpectrogram: (p) => emit('click-spectrogram', p),
}))

// Measure container and clamp to positive integers for WebGL sizing.
function updateSize() {
  if (!container.value) return
  const rect = container.value.getBoundingClientRect()
  cw.value = Math.max(1, Math.floor(rect.width))
  ch.value = Math.max(1, Math.floor(rect.height))
}

// Fullscreen transitions can be jittery; re-measure a few times and remount GL.
function onFsChange() {
  isFs.value = !!document.fullscreenElement
  // Give layout time to settle and then measure a few times
  updateSize()
  requestAnimationFrame(() => updateSize())
  setTimeout(updateSize, 50)
  setTimeout(updateSize, 200)
  // Force remount of WebGL component after settling to avoid black frames
  setTimeout(() => { fsKey.value++ }, 210)
}

// Request fullscreen on the container element.
async function enterFs() {
  if (!container.value) return
  try { await container.value.requestFullscreen() } catch {}
}

// Exit fullscreen if supported.
async function exitFs() {
  try { await document.exitFullscreen() } catch {}
}

// Toggle fullscreen based on current state.
function toggleFs() {
  if (isFs.value) exitFs(); else enterFs()
}

onMounted(() => {
  updateSize()
  // Track container size changes from layout and window resize.
  ro = new ResizeObserver(updateSize)
  if (container.value) ro.observe(container.value)
  document.addEventListener('fullscreenchange', onFsChange)
  window.addEventListener('resize', updateSize)
})

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', onFsChange)
  if (ro && container.value) ro.unobserve(container.value)
  window.removeEventListener('resize', updateSize)
})
</script>

<style scoped>
.sgc-container { background: #111; }
.sgc-fs-btn {
  position: absolute;
  right: 8px;
  top: 8px;
  z-index: 3;
}
:fullscreen.sgc-container {
  width: 100vw;
  height: 100vh;
}
:fullscreen .sgc-fs-btn { right: 12px; top: 12px; }
</style>
