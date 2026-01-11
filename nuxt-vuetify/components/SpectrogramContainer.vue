<template>
  <div ref="container" class="sgc-container" :style="containerStyle">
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

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import SpectrogramGL from './SpectrogramGL.vue'

const props = defineProps<{ 
  data: Float32Array | number[]
  nTimes: number
  nFreqs: number
  minDb?: number
  maxDb?: number
  colormap?: string
  fStartHz?: number
  fStopHz?: number
  tStartSec?: number
  tStopSec?: number
  dataVersion?: number
  annotations?: Array<any>
  enableAdd?: boolean
  initialHeight?: number
}>()

const emit = defineEmits(['add-annotation','hover-annotation','click-annotation'])

const container = ref<HTMLElement | null>(null)
const cw = ref(0)
const ch = ref(0)
const isFs = ref(false)
const fsKey = ref(0)
let ro: ResizeObserver | null = null

const containerStyle = computed(() => ({
  position: 'relative',
  width: '100%',
  height: (isFs.value ? '100vh' : ((props.initialHeight ?? 450) + 'px')),
}))

const passThroughProps = computed(() => ({
  data: props.data,
  nTimes: props.nTimes,
  nFreqs: props.nFreqs,
  minDb: props.minDb ?? -120,
  maxDb: props.maxDb ?? 0,
  colormap: props.colormap ?? 'viridis',
  fStartHz: props.fStartHz ?? 0,
  fStopHz: props.fStopHz ?? 1,
  tStartSec: props.tStartSec ?? 0,
  tStopSec: props.tStopSec ?? 1,
  dataVersion: props.dataVersion ?? 0,
  annotations: props.annotations ?? [],
  enableAdd: props.enableAdd ?? false,
  onAddAnnotation: (a: any) => emit('add-annotation', a),
  onHoverAnnotation: (a: any) => emit('hover-annotation', a),
  onClickAnnotation: (a: any) => emit('click-annotation', a),
}))

function updateSize() {
  if (!container.value) return
  const rect = container.value.getBoundingClientRect()
  cw.value = Math.max(1, Math.floor(rect.width))
  ch.value = Math.max(1, Math.floor(rect.height))
}

function onFsChange() {
  isFs.value = !!document.fullscreenElement
  updateSize()
  requestAnimationFrame(() => updateSize())
  setTimeout(updateSize, 50)
  setTimeout(updateSize, 200)
  setTimeout(() => { fsKey.value++ }, 210)
}

async function enterFs() { try { await container.value?.requestFullscreen() } catch {} }
async function exitFs() { try { await document.exitFullscreen() } catch {} }
function toggleFs() { isFs.value ? exitFs() : enterFs() }

onMounted(() => {
  updateSize()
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
