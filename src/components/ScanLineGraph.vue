<template>
  <div ref="container" class="scan-line" :style="containerStyle">
    <canvas ref="canvas" :width="cw" :height="ch" />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'

const props = defineProps({
  data: { type: [Float32Array, Array], required: true },
  minDb: { type: Number, default: -120 },
  maxDb: { type: Number, default: 0 },
  fStartHz: { type: Number, default: 0 },
  fStopHz: { type: Number, default: 1 },
  height: { type: [Number, String], default: 160 },
})

const container = ref(null)
const canvas = ref(null)
const cw = ref(0)
const ch = ref(0)
let ro
let drawRaf = 0

const containerStyle = computed(() => ({
  position: 'relative',
  width: '100%',
  height: typeof props.height === 'number' ? props.height + 'px' : props.height,
}))

function updateSize() {
  if (!container.value) return
  const rect = container.value.getBoundingClientRect()
  const w = Math.max(1, Math.floor(rect.width))
  const h = Math.max(1, Math.floor(rect.height))
  if (w === cw.value && h === ch.value) return
  cw.value = w
  ch.value = h
  scheduleDraw()
}

function formatHz(value) {
  if (!Number.isFinite(value)) return 'n/a'
  if (Math.abs(value) >= 1e6) return (value / 1e6).toFixed(2) + ' MHz'
  if (Math.abs(value) >= 1e3) return (value / 1e3).toFixed(1) + ' kHz'
  return Math.round(value) + ' Hz'
}

function draw() {
  if (!canvas.value) return
  const w = cw.value
  const h = ch.value
  if (w <= 0 || h <= 0) return
  const ctx = canvas.value.getContext('2d')
  if (canvas.value.width !== w) canvas.value.width = w
  if (canvas.value.height !== h) canvas.value.height = h

  ctx.clearRect(0, 0, w, h)
  ctx.fillStyle = '#0f1f2e'
  ctx.fillRect(0, 0, w, h)

  const padL = 0
  const padR = 0
  const padT = 10
  const padB = 22
  const plotW = Math.max(1, w - padL - padR)
  const plotH = Math.max(1, h - padT - padB)
  const left = padL
  const top = padT
  const right = left + plotW
  const bottom = top + plotH

  // Grid and border removed for a clean strip.

  const arr = props.data || []
  const n = arr.length || 0
  const maxDb = Number.isFinite(props.maxDb) ? props.maxDb : 0
  const minDb = Number.isFinite(props.minDb) ? props.minDb : -120
  const range = Math.max(1e-6, maxDb - minDb)

  if (n > 0) {
    ctx.beginPath()
    for (let i = 0; i < n; i++) {
      const raw = arr[i]
      const v = Number.isFinite(raw) ? raw : minDb
      const t = (v - minDb) / range
      const x = left + (i / Math.max(1, n - 1)) * plotW
      const y = top + (1 - Math.max(0, Math.min(1, t))) * plotH
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.strokeStyle = '#00e0ff'
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.lineTo(right, bottom)
    ctx.lineTo(left, bottom)
    ctx.closePath()
    ctx.fillStyle = 'rgba(0,224,255,0.12)'
    ctx.fill()
  }

  // Labels removed for clean alignment with the spectrogram below.

}

function scheduleDraw() {
  if (drawRaf) return
  drawRaf = requestAnimationFrame(() => {
    drawRaf = 0
    draw()
  })
}

onMounted(() => {
  updateSize()
  ro = new ResizeObserver(updateSize)
  if (container.value) ro.observe(container.value)
})

onBeforeUnmount(() => {
  if (ro && container.value) ro.unobserve(container.value)
  if (drawRaf) cancelAnimationFrame(drawRaf)
})

watch(
  () => [props.data, props.minDb, props.maxDb, props.fStartHz, props.fStopHz, cw.value, ch.value],
  () => scheduleDraw()
)
</script>

<style scoped>
.scan-line { background: #0f1f2e; }
canvas { display: block; width: 100%; height: 100%; }
</style>
