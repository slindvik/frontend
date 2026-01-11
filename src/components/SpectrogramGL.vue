<template>
  <div class="spectrogram" :style="{ width: width + 'px', height: height + 'px', position: 'relative' }">
    <canvas ref="glCanvas" :width="width" :height="height" style="width: 100%; height: 100%; display:block" />
    <canvas ref="axisCanvas" :width="width" :height="height" style="position:absolute; inset:0; pointer-events:none" />
    <canvas ref="overlayCanvas" :width="width" :height="height" :style="overlayStyle" />
    <div v-if="tooltip.visible" :style="tooltipStyle" class="sg-tooltip">{{ tooltip.text }}</div>
    <div v-if="readoutPanel && probe.has" class="sg-readout">
      <div><strong>{{ probe.tStr }}</strong></div>
      <div>{{ probe.fStr }}</div>
      <div>{{ probe.dbStr }}</div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, watch, computed } from 'vue'

const props = defineProps({
  data: { type: [Float32Array, Array], required: true }, // row-major (nTimes x nFreqs)
  nTimes: { type: Number, required: true },
  nFreqs: { type: Number, required: true },
  width: { type: Number, required: true },
  height: { type: Number, required: true },
  minDb: { type: Number, default: -120 },
  maxDb: { type: Number, default: 0 },
  colormap: { type: String, default: 'viridis' },
  fStartHz: { type: Number, default: 0 },
  fStopHz: { type: Number, default: 1 },
  tStartSec: { type: Number, default: 0 },
  tStopSec: { type: Number, default: 1 },
  dataVersion: { type: Number, default: 0 },
  annotations: { type: Array, default: () => [] }, // { id?, u0,u1,v0,v1,label? }
  enableAdd: { type: Boolean, default: false },
  readoutPanel: { type: Boolean, default: true },
})

const glCanvas = ref(null)
const axisCanvas = ref(null)
const overlayCanvas = ref(null)

let gl = null
let program = null
let vao = null
let dataTexture = null
let cmapTexture = null

// View window in texture UV space [0,1], supports panning/zooming
let view = { u0: 0, u1: 1, v0: 0, v1: 1 }
let dragging = false
let last = { x: 0, y: 0 }
let selecting = false
let selStart = { x: 0, y: 0 }
let selEnd = { x: 0, y: 0 }

const emit = defineEmits(['add-annotation','hover-annotation','click-annotation'])

const overlayStyle = computed(() => ({
  position: 'absolute', inset: 0, cursor: props.enableAdd ? 'crosshair' : 'default',
  // If not adding, let interactions fall through to glCanvas for pan/zoom
  'pointer-events': props.enableAdd ? 'auto' : 'none'
}))

const tooltip = ref({ visible: false, x: 0, y: 0, text: '' })
const tooltipStyle = computed(() => ({
  position: 'absolute', left: tooltip.value.x + 8 + 'px', top: tooltip.value.y + 8 + 'px',
  background: 'rgba(0,0,0,0.85)', color: '#fff', padding: '6px 8px', borderRadius: '4px',
  fontSize: '12px', pointerEvents: 'none', zIndex: 2
}))
const probe = ref({ has: false, tStr: '', fStr: '', dbStr: '' })

function makeShader(gl, type, source) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error('Shader compile failed: ' + info)
  }
  return shader
}

function makeProgram(gl, vsSrc, fsSrc) {
  const vs = makeShader(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = makeShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  const prog = gl.createProgram()
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog)
    gl.deleteProgram(prog)
    throw new Error('Program link failed: ' + info)
  }
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  return prog
}

function buildColormap(name) {
  const stops = {
    viridis: [[68,1,84],[71,44,122],[59,81,139],[44,113,142],[33,144,141],[39,173,129],[92,200,99],[170,220,50],[253,231,37]],
    magma: [[0,0,3],[28,16,68],[79,18,123],[129,37,129],[181,54,122],[229,80,100],[251,135,97],[252,194,135],[252,253,191]],
    plasma: [[13,8,135],[75,3,161],[125,3,168],[168,34,150],[203,70,121],[229,107,93],[248,148,65],[253,195,40],[240,249,33]],
    inferno: [[0,0,4],[31,12,72],[85,15,109],[136,34,106],[186,54,85],[227,89,51],[249,140,10],[249,201,50],[252,255,164]],
  }
  const key = stops[name] || stops.viridis
  const out = new Uint8Array(256 * 4)
  for (let i = 0; i < 256; i++) {
    const t = i / 255
    const seg = Math.min(key.length - 2, Math.floor(t * (key.length - 1)))
    const lt = (t * (key.length - 1)) - seg
    const a = key[seg]
    const b = key[seg + 1]
    out[i*4+0] = Math.round(a[0] + (b[0]-a[0])*lt)
    out[i*4+1] = Math.round(a[1] + (b[1]-a[1])*lt)
    out[i*4+2] = Math.round(a[2] + (b[2]-a[2])*lt)
    out[i*4+3] = 255
  }
  return out
}

function toUint8(data, minDb, maxDb) {
  const n = data.length
  const out = new Uint8Array(n)
  const inv = 1 / (maxDb - minDb)
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, Math.min(1, ((data[i]) - minDb) * inv))
    out[i] = Math.round(v * 255)
  }
  return out
}

function initGL() {
  if (!glCanvas.value) return
  gl = glCanvas.value.getContext('webgl2', { preserveDrawingBuffer: true })
  if (!gl) { console.warn('WebGL2 not available'); return }

  const vs = `#version 300 es\nlayout(location=0) in vec2 aPos; layout(location=1) in vec2 aUV; out vec2 vUV; uniform vec4 uView; void main(){ vUV = vec2(mix(uView.x, uView.y, aUV.x), mix(uView.z, uView.w, aUV.y)); gl_Position = vec4(aPos,0.0,1.0);} `
  const fs = `#version 300 es\nprecision highp float; in vec2 vUV; uniform sampler2D uData; uniform sampler2D uCmap; out vec4 frag; void main(){ float v = texture(uData, vUV).r; frag = texture(uCmap, vec2(v, 0.5)); } `
  program = makeProgram(gl, vs, fs)

  vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  const vbo = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  const verts = new Float32Array([
    -1, -1, 0, 1,
    1, -1, 1, 1,
    -1, 1, 0, 0,
    1, 1, 1, 0,
  ])
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8)

  // Colormap
  cmapTexture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, cmapTexture)
  const cmap = buildColormap(props.colormap)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, cmap)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  uploadDataTexture()
  draw()
  drawAxes()
  drawOverlay()
  attachInteractions()
}

function uploadDataTexture() {
  if (!gl) return
  const bytes = toUint8(props.data, props.minDb, props.maxDb)
  if (!dataTexture) dataTexture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, dataTexture)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, props.nFreqs, props.nTimes, 0, gl.RED, gl.UNSIGNED_BYTE, bytes)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
}

function draw() {
  if (!gl || !program) return
  if (props.width <= 0 || props.height <= 0) return
  gl.viewport(0, 0, props.width, props.height)
  gl.clearColor(0, 0, 0, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.useProgram(program)
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, dataTexture)
  gl.uniform1i(gl.getUniformLocation(program, 'uData'), 0)
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D, cmapTexture)
  gl.uniform1i(gl.getUniformLocation(program, 'uCmap'), 1)
  gl.uniform4f(gl.getUniformLocation(program, 'uView'), view.u0, view.u1, view.v0, view.v1)
  gl.bindVertexArray(vao)
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
}

function drawAxes() {
  if (!axisCanvas.value) return
  const ctx = axisCanvas.value.getContext('2d')
  const w = props.width
  const h = props.height
  ctx.clearRect(0, 0, w, h)
  ctx.strokeStyle = 'rgba(255,255,255,0.3)'
  ctx.lineWidth = 1
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1)
  const ticks = 5
  ctx.fillStyle = 'rgba(255,255,255,0.75)'
  ctx.font = '12px Roboto, sans-serif'
  // Frequency (X), bottom
  ctx.textAlign = 'center'; ctx.textBaseline = 'top'
  for (let i = 0; i <= ticks; i++) {
    const ux = view.u0 + (i / ticks) * (view.u1 - view.u0)
    const x = Math.round(ux * (w - 1)) + 0.5
    ctx.beginPath(); ctx.moveTo(x, h - 14); ctx.lineTo(x, h - 1); ctx.stroke()
    const f = props.fStartHz + (props.fStopHz - props.fStartHz) * ux
    const label = f >= 1000 ? (f/1000).toFixed(1) + ' kHz' : Math.round(f) + ' Hz'
    ctx.fillText(label, x, h - 14)
  }
  // Time (Y), left
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle'
  for (let i = 0; i <= ticks; i++) {
    const vy = view.v0 + (i / ticks) * (view.v1 - view.v0)
    const y = Math.round(vy * (h - 1)) + 0.5
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(8, y); ctx.stroke()
    const t = props.tStartSec + (props.tStopSec - props.tStartSec) * vy
    ctx.fillText(t.toFixed(2) + ' s', 36, y)
  }
}

function drawOverlay() {
  if (!overlayCanvas.value) return
  const ctx = overlayCanvas.value.getContext('2d')
  const w = props.width, h = props.height
  ctx.clearRect(0, 0, w, h)

  // Draw annotations
  const anns = props.annotations || []
  ctx.lineWidth = 2
  for (const a of anns) {
    const x0 = Math.round((a.u0 - view.u0) / (view.u1 - view.u0) * (w - 1)) + 0.5
    const x1 = Math.round((a.u1 - view.u0) / (view.u1 - view.u0) * (w - 1)) + 0.5
    const y0 = Math.round((a.v0 - view.v0) / (view.v1 - view.v0) * (h - 1)) + 0.5
    const y1 = Math.round((a.v1 - view.v0) / (view.v1 - view.v0) * (h - 1)) + 0.5
    const rx = Math.min(x0, x1), ry = Math.min(y0, y1)
    const rw = Math.abs(x1 - x0), rh = Math.abs(y1 - y0)
    // fill
    ctx.fillStyle = 'rgba(255, 193, 7, 0.18)'
    ctx.fillRect(rx, ry, rw, rh)
    // stroke
    ctx.strokeStyle = 'rgba(255, 193, 7, 0.9)'
    ctx.strokeRect(rx, ry, rw, rh)
    // label
    if (a.label) {
      ctx.fillStyle = 'rgba(0,0,0,0.7)'
      ctx.fillRect(rx, ry - 18, Math.min(rw, ctx.measureText(a.label).width + 10), 16)
      ctx.fillStyle = '#ffc107'
      ctx.font = '12px Roboto, sans-serif'
      ctx.textBaseline = 'top'
      ctx.fillText(a.label, rx + 5, ry - 16)
    }
  }

  // Selection rectangle when adding
  if (selecting) {
    const rx = Math.min(selStart.x, selEnd.x)
    const ry = Math.min(selStart.y, selEnd.y)
    const rw = Math.abs(selEnd.x - selStart.x)
    const rh = Math.abs(selEnd.y - selStart.y)
    ctx.fillStyle = 'rgba(33, 150, 243, 0.18)'
    ctx.fillRect(rx, ry, rw, rh)
    ctx.strokeStyle = 'rgba(33, 150, 243, 0.9)'
    ctx.strokeRect(rx, ry, rw, rh)
  }
}

function attachInteractions() {
  const el = glCanvas.value
  const ov = overlayCanvas.value
  if (!el) return
  el.addEventListener('mousedown', (e) => { dragging = true; last.x = e.offsetX; last.y = e.offsetY })
  window.addEventListener('mouseup', () => dragging = false)
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return
    const rect = el.getBoundingClientRect()
    const dx = e.clientX - rect.left - last.x
    const dy = e.clientY - rect.top - last.y
    last.x += dx; last.y += dy
    const du = dx / props.width * (view.u1 - view.u0)
    const dv = dy / props.height * (view.v1 - view.v0)
    view.u0 = Math.max(0, Math.min(1 - (view.u1 - view.u0), view.u0 - du))
    view.u1 = view.u0 + (view.u1 - view.u0)
    view.v0 = Math.max(0, Math.min(1 - (view.v1 - view.v0), view.v0 - dv))
    view.v1 = view.v0 + (view.v1 - view.v0)
  draw(); drawAxes(); drawOverlay()
  })
  el.addEventListener('wheel', (e) => {
    e.preventDefault()
    const factor = e.deltaY < 0 ? 0.9 : 1.1
    // zoom centered
    const cx = 0.5, cy = 0.5
    const uSpan = (view.u1 - view.u0) * factor
    const vSpan = (view.v1 - view.v0) * factor
    let u0 = cx - uSpan/2, u1 = cx + uSpan/2
    let v0 = cy - vSpan/2, v1 = cy + vSpan/2
    // clamp
    u0 = Math.max(0, u0); u1 = Math.min(1, u1)
    v0 = Math.max(0, v0); v1 = Math.min(1, v1)
    // keep size if clamped shrinks incorrectly
    if (u1 - u0 < 0.01) { u0 = view.u0; u1 = view.u1 }
    if (v1 - v0 < 0.01) { v0 = view.v0; v1 = view.v1 }
    view.u0 = u0; view.u1 = u1; view.v0 = v0; view.v1 = v1
    draw(); drawAxes(); drawOverlay()
  }, { passive: false })

  if (ov) {
    // Add-mode interactions on overlay
    ov.addEventListener('mousedown', (e) => {
      if (!props.enableAdd) return
      selecting = true
      selStart.x = e.offsetX; selStart.y = e.offsetY
      selEnd.x = e.offsetX; selEnd.y = e.offsetY
      drawOverlay()
    })
    ov.addEventListener('mouseleave', () => { tooltip.value.visible = false; probe.value.has = false })
    window.addEventListener('mousemove', (e) => {
      if (selecting) {
        const rect = ov.getBoundingClientRect()
        selEnd.x = Math.max(0, Math.min(props.width, e.clientX - rect.left))
        selEnd.y = Math.max(0, Math.min(props.height, e.clientY - rect.top))
        drawOverlay()
      } else {
        // Hover detection
        const rect = ov.getBoundingClientRect()
        const x = e.clientX - rect.left
        const y = e.clientY - rect.top
        // Compute data probe
        updateProbeTooltip(x, y, true)
        const ann = hitTest(x, y)
        if (ann) emit('hover-annotation', ann)
      }
    })
    window.addEventListener('mouseup', () => {
      if (!selecting) return
      selecting = false
      // Convert pixel selection to UV
      const x0 = Math.min(selStart.x, selEnd.x) / (props.width - 1)
      const x1 = Math.max(selStart.x, selEnd.x) / (props.width - 1)
      const y0 = Math.min(selStart.y, selEnd.y) / (props.height - 1)
      const y1 = Math.max(selStart.y, selEnd.y) / (props.height - 1)
      const u0 = view.u0 + (view.u1 - view.u0) * x0
      const u1 = view.u0 + (view.u1 - view.u0) * x1
      const v0 = view.v0 + (view.v1 - view.v0) * y0
      const v1 = view.v0 + (view.v1 - view.v0) * y1
      drawOverlay()
      emit('add-annotation', { u0, u1, v0, v1 })
    })
    ov.addEventListener('click', (e) => {
      const rect = ov.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      const ann = hitTest(x, y)
      if (ann) emit('click-annotation', ann)
    })
  }
  // Show probe tooltip when not in add-mode as well (mouse over GL canvas)
  el.addEventListener('mousemove', (e) => {
    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    updateProbeTooltip(x, y, !props.enableAdd)
  })
  el.addEventListener('mouseleave', () => { probe.value.has = false; tooltip.value.visible = false })
}

function hitTest(px, py) {
  const w = props.width, h = props.height
  const anns = props.annotations || []
  for (const a of anns) {
    const x0 = (a.u0 - view.u0) / (view.u1 - view.u0) * (w - 1)
    const x1 = (a.u1 - view.u0) / (view.u1 - view.u0) * (w - 1)
    const y0 = (a.v0 - view.v0) / (view.v1 - view.v0) * (h - 1)
    const y1 = (a.v1 - view.v0) / (view.v1 - view.v0) * (h - 1)
    const rx = Math.min(x0, x1), ry = Math.min(y0, y1)
    const rw = Math.abs(x1 - x0), rh = Math.abs(y1 - y0)
    if (px >= rx && px <= rx + rw && py >= ry && py <= ry + rh) return a
  }
  return null
}

function updateProbeTooltip(px, py, show) {
  if (!show) { tooltip.value.visible = false; probe.value.has = false; return }
  // Compute UV under cursor, map to data index, and build tooltip text
  const w = props.width, h = props.height
  if (w <= 0 || h <= 0) { tooltip.value.visible = false; return }
  const u = view.u0 + (px / Math.max(1, (w - 1))) * (view.u1 - view.u0)
  const v = view.v0 + (py / Math.max(1, (h - 1))) * (view.v1 - view.v0)
  const col = Math.max(0, Math.min(props.nFreqs - 1, Math.round(u * (props.nFreqs - 1))))
  const row = Math.max(0, Math.min(props.nTimes - 1, Math.round(v * (props.nTimes - 1))))
  const idx = row * props.nFreqs + col
  const arr = props.data || []
  const db = typeof arr[idx] === 'number' ? arr[idx].toFixed(1) : '—'
  const f0 = props.fStartHz, f1 = props.fStopHz
  const t0 = props.tStartSec, t1 = props.tStopSec
  const fHz = f0 + u * (f1 - f0)
  const tSec = t0 + v * (t1 - t0)
  const fStr = fHz >= 1000 ? (fHz / 1000).toFixed(2) + ' kHz' : Math.round(fHz) + ' Hz'
  const tStr = tSec.toFixed(2) + ' s'
  tooltip.value = { visible: true, x: px, y: py, text: `${tStr}, ${fStr}, ${db} dB` }
  probe.value = { has: true, tStr, fStr, dbStr: `${db} dB` }
}

onMounted(() => { initGL(); requestAnimationFrame(() => draw()); setTimeout(draw, 60) })
onMounted(() => {
  if (!glCanvas.value) return
  // Handle WebGL context loss during fullscreen or resize
  const onLost = (e) => { e.preventDefault() }
  const onRestored = () => { initGL() }
  glCanvas.value.addEventListener('webglcontextlost', onLost, false)
  glCanvas.value.addEventListener('webglcontextrestored', onRestored, false)
})
onBeforeUnmount(() => {
  if (gl && program) gl.deleteProgram(program)
  if (gl && vao) gl.deleteVertexArray(vao)
  if (gl && dataTexture) gl.deleteTexture(dataTexture)
  if (gl && cmapTexture) gl.deleteTexture(cmapTexture)
})

watch(() => [props.data, props.dataVersion, props.nTimes, props.nFreqs, props.minDb, props.maxDb, props.colormap], () => {
  if (!gl) return
  gl.bindTexture(gl.TEXTURE_2D, cmapTexture)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, buildColormap(props.colormap))
  uploadDataTexture(); draw(); drawAxes(); drawOverlay()
})

watch(() => [props.width, props.height, props.fStartHz, props.fStopHz, props.tStartSec, props.tStopSec], () => {
  draw(); drawAxes(); drawOverlay()
})
</script>

<style scoped>
.spectrogram { background: #111; }
.sg-tooltip { box-shadow: 0 2px 8px rgba(0,0,0,0.35); }
.sg-readout {
  position: absolute;
  right: 8px;
  top: 8px;
  z-index: 2;
  background: rgba(0,0,0,0.7);
  color: #fff;
  padding: 8px 10px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.2;
  pointer-events: none;
}
</style>
