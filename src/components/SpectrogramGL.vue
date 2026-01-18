<template>
  <div class="spectrogram" :style="{ width: width + 'px', height: height + 'px', position: 'relative' }">
    <!-- Layered canvases: GL image, axes, and interaction overlay -->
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
  // Flattened row-major matrix (nTimes x nFreqs) with time on rows, frequency on cols.
  data: { type: [Float32Array, Array], required: true },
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
  tStartTimestampMs: { type: Number, default: null },
  tStepSec: { type: Number, default: 1 },
  tTimestampsMs: { type: Array, default: () => [] },
  dataVersion: { type: Number, default: 0 },
  annotations: { type: Array, default: () => [] }, // { id?, u0,u1,v0,v1,label? }
  markers: { type: Array, default: () => [] }, // { id?, fHz }
  enableMarkers: { type: Boolean, default: false },
  enableAdd: { type: Boolean, default: false },
  readoutPanel: { type: Boolean, default: true },
})

const glCanvas = ref(null)
const axisCanvas = ref(null)
const overlayCanvas = ref(null)

// WebGL objects are stored here so we can recreate/cleanup on resize/fullscreen or context loss.
let gl = null
let program = null
let vao = null
let dataTextures = []
let tileRanges = []
let cmapTexture = null
let maxTextureSize = 0

// View window in texture UV space [0,1], supports panning/zooming within the data.
let view = { u0: 0, u1: 1, v0: 0, v1: 1 }
let dragging = false
let last = { x: 0, y: 0 }
let selecting = false
let selStart = { x: 0, y: 0 }
let selEnd = { x: 0, y: 0 }
let detachInteractions = null

const emit = defineEmits(['add-annotation','hover-annotation','click-annotation','click-spectrogram'])

const overlayStyle = computed(() => ({
  position: 'absolute', inset: 0, cursor: props.enableAdd ? 'crosshair' : 'default',
  // If not adding/zooming, let interactions fall through to glCanvas for pan/zoom
  'pointer-events': props.enableAdd ? 'auto' : 'none'
}))

const tooltip = ref({ visible: false, x: 0, y: 0, text: '' })
const tooltipStyle = computed(() => ({
  position: 'absolute', left: tooltip.value.x + 8 + 'px', top: tooltip.value.y + 8 + 'px',
  background: 'rgba(0,0,0,0.85)', color: '#fff', padding: '6px 8px', borderRadius: '4px',
  fontSize: '12px', pointerEvents: 'none', zIndex: 2
}))
const probe = ref({ has: false, tStr: '', fStr: '', dbStr: '' })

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

function hasTimestampAxis() {
  return (Array.isArray(props.tTimestampsMs) && props.tTimestampsMs.length) || Number.isFinite(props.tStartTimestampMs)
}

function getTimestampMsForRow(row) {
  const ts = Array.isArray(props.tTimestampsMs) ? props.tTimestampsMs : []
  if (ts.length) {
    const maxIdx = ts.length - 1
    const idx = Math.max(0, Math.min(maxIdx, Math.round(row)))
    const tMs = ts[idx]
    return Number.isFinite(tMs) ? tMs : null
  }
  if (Number.isFinite(props.tStartTimestampMs)) {
    return props.tStartTimestampMs + row * props.tStepSec * 1000
  }
  return null
}

// Compile a single shader and throw on errors with the info log.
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

// Link vertex + fragment shaders into a program.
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

// Build a 256-step RGBA colormap texture from key stops.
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

// Normalize dB values into 0-255 range for an 8-bit texture.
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

// Initialize GL resources, upload textures, and wire up interactions.
function initGL() {
  if (!glCanvas.value) return
  gl = glCanvas.value.getContext('webgl2', { preserveDrawingBuffer: true })
  if (!gl) { console.warn('WebGL2 not available'); return }

  const vs = `#version 300 es\nlayout(location=0) in vec2 aPos; layout(location=1) in vec2 aUV; out vec2 vUV; uniform vec4 uView; void main(){ vUV = vec2(mix(uView.x, uView.y, aUV.x), mix(uView.z, uView.w, aUV.y)); gl_Position = vec4(aPos,0.0,1.0);} `
  const fs = `#version 300 es\nprecision highp float; in vec2 vUV; uniform sampler2D uData; uniform sampler2D uCmap; uniform vec2 uTile; out vec4 frag; void main(){ if (vUV.x < uTile.x || vUV.x > uTile.y) { discard; } float u = (vUV.x - uTile.x) / max(1e-6, (uTile.y - uTile.x)); float v = texture(uData, vec2(u, vUV.y)).r; frag = texture(uCmap, vec2(v, 0.5)); } `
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

  // Colormap lookup texture (1x256 RGBA).
  cmapTexture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, cmapTexture)
  const cmap = buildColormap(props.colormap)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, cmap)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  maxTextureSize = Math.max(1, gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0)
  uploadDataTextures()
  draw()
  drawAxes()
  drawOverlay()
  attachInteractions()
}

function clearDataTextures() {
  for (const tex of dataTextures) {
    if (tex) gl.deleteTexture(tex)
  }
  dataTextures = []
  tileRanges = []
}

// Upload current spectrogram data as tiled single-channel textures.
function uploadDataTextures() {
  if (!gl) return
  clearDataTextures()
  const bytes = toUint8(props.data, props.minDb, props.maxDb)
  const maxSize = Math.max(1, maxTextureSize || props.nFreqs)
  const tileCount = Math.max(1, Math.ceil(props.nFreqs / maxSize))
  for (let t = 0; t < tileCount; t++) {
    const start = t * maxSize
    const end = Math.min(props.nFreqs, start + maxSize)
    const width = end - start
    const tileBytes = new Uint8Array(props.nTimes * width)
    for (let row = 0; row < props.nTimes; row++) {
      const srcOffset = row * props.nFreqs + start
      const dstOffset = row * width
      tileBytes.set(bytes.subarray(srcOffset, srcOffset + width), dstOffset)
    }
    const tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, props.nTimes, 0, gl.RED, gl.UNSIGNED_BYTE, tileBytes)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    dataTextures.push(tex)
    tileRanges.push({ start, end })
  }
}

// Render the spectrogram quad with the current view window.
function draw() {
  if (!gl || !program) return
  const w = gl.drawingBufferWidth || props.width
  const h = gl.drawingBufferHeight || props.height
  if (w <= 0 || h <= 0) return
  gl.viewport(0, 0, w, h)
  gl.clearColor(0, 0, 0, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.useProgram(program)
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D, cmapTexture)
  gl.uniform1i(gl.getUniformLocation(program, 'uCmap'), 1)
  gl.uniform4f(gl.getUniformLocation(program, 'uView'), view.u0, view.u1, view.v0, view.v1)
  gl.bindVertexArray(vao)
  const uDataLoc = gl.getUniformLocation(program, 'uData')
  const uTileLoc = gl.getUniformLocation(program, 'uTile')
  const denom = Math.max(1, props.nFreqs - 1)
  for (let t = 0; t < dataTextures.length; t++) {
    const range = tileRanges[t]
    if (!range) continue
    const u0 = range.start / denom
    const u1 = Math.min(1, range.end / denom)
    if (u1 < view.u0 || u0 > view.u1) continue
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, dataTextures[t])
    gl.uniform1i(uDataLoc, 0)
    gl.uniform2f(uTileLoc, u0, u1)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }
}

// Draw axes/ticks using a 2D canvas overlay.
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
    const s = i / ticks
    const ux = view.u0 + s * (view.u1 - view.u0)
    const x = Math.round(s * (w - 1)) + 0.5
    ctx.beginPath(); ctx.moveTo(x, h - 14); ctx.lineTo(x, h - 1); ctx.stroke()
    const f = props.fStartHz + (props.fStopHz - props.fStartHz) * ux
    const label = f >= 1000 ? (f/1000).toFixed(1) + ' kHz' : Math.round(f) + ' Hz'
    ctx.fillText(label, x, h - 14)
  }
  // Time (Y), left
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle'
  const timeLabels = []
  let maxLabelWidth = 0
  for (let i = 0; i <= ticks; i++) {
    const s = i / ticks
    const vy = view.v0 + s * (view.v1 - view.v0)
    let label = ''
    if (hasTimestampAxis()) {
      const row = (props.nTimes - 1) * vy
      const tMs = getTimestampMsForRow(row)
      label = Number.isFinite(tMs) ? formatTimestampLabel(tMs) : '—'
    } else {
      const t = props.tStartSec + (props.tStopSec - props.tStartSec) * vy
      label = t.toFixed(2) + ' s'
    }
    timeLabels.push({ s, label })
    maxLabelWidth = Math.max(maxLabelWidth, ctx.measureText(label).width)
  }
  const labelX = Math.min(w - 4, Math.max(36, Math.ceil(maxLabelWidth) + 10))
  for (const { s, label } of timeLabels) {
    const y = Math.round(s * (h - 1)) + 0.5
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(8, y); ctx.stroke()
    ctx.fillText(label, labelX, y)
  }
}

// Draw annotation rectangles and active selection.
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

  // Draw marker lines
  const markers = props.markers || []
  const fSpan = props.fStopHz - props.fStartHz
  if (markers.length && Number.isFinite(fSpan) && fSpan !== 0) {
    ctx.save()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = 'rgba(255, 82, 82, 0.9)'
    ctx.setLineDash([6, 4])
    for (const m of markers) {
      const u = (m.fHz - props.fStartHz) / fSpan
      const x = Math.round((u - view.u0) / (view.u1 - view.u0) * (w - 1)) + 0.5
      if (x < 0 || x > w) continue
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
      ctx.stroke()
    }
    ctx.restore()
  }
}

// Mouse interactions for pan/zoom, add-rectangle selection, and hover tooltip.
function attachInteractions() {
  if (detachInteractions) detachInteractions()
  const el = glCanvas.value
  const ov = overlayCanvas.value
  if (!el) return
  let downPos = null
  let moved = false
  const disposers = []
  const on = (target, event, handler, options) => {
    target.addEventListener(event, handler, options)
    disposers.push(() => target.removeEventListener(event, handler, options))
  }
  const onPointerDown = (e) => {
    if (props.enableAdd || e.button !== 0) return
    dragging = true
    last.x = e.clientX
    last.y = e.clientY
    downPos = { x: e.clientX, y: e.clientY }
    moved = false
    if (el.setPointerCapture) el.setPointerCapture(e.pointerId)
    e.preventDefault()
  }
  const onPointerUp = (e) => {
    if (!dragging) return
    dragging = false
    if (el.releasePointerCapture) el.releasePointerCapture(e.pointerId)
    if (!props.enableAdd && !selecting && !moved && downPos) {
      const rect = el.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      const ann = hitTest(x, y)
      if (ann) {
        emit('click-annotation', ann)
      } else if (props.enableMarkers) {
        const u = view.u0 + (x / Math.max(1, (props.width - 1))) * (view.u1 - view.u0)
        const v = view.v0 + (y / Math.max(1, (props.height - 1))) * (view.v1 - view.v0)
        emit('click-spectrogram', { u, v })
      }
    }
    downPos = null
  }
  const onPointerCancel = (e) => {
    dragging = false
    if (el.releasePointerCapture) el.releasePointerCapture(e.pointerId)
    downPos = null
  }
  const onPointerMove = (e) => {
    if (!dragging) return
    const dx = e.clientX - last.x
    const dy = e.clientY - last.y
    last.x = e.clientX
    last.y = e.clientY
    if (!moved && downPos) {
      const mx = e.clientX - downPos.x
      const my = e.clientY - downPos.y
      moved = (mx * mx + my * my) > 9
    }
    const spanU = view.u1 - view.u0
    const spanV = view.v1 - view.v0
    const du = dx / props.width * spanU
    const dv = dy / props.height * spanV
    view.u0 = Math.max(0, Math.min(1 - spanU, view.u0 - du))
    view.u1 = view.u0 + spanU
    view.v0 = Math.max(0, Math.min(1 - spanV, view.v0 - dv))
    view.v1 = view.v0 + spanV
    draw(); drawAxes(); drawOverlay()
  }
  const onWheel = (e) => {
    e.preventDefault()
    if (dragging || selecting) return
    const w = props.width
    const h = props.height
    if (w <= 0 || h <= 0) return
    const factor = e.deltaY < 0 ? 0.9 : 1.1
    const rect = el.getBoundingClientRect()
    const x = Math.max(0, Math.min(w - 1, e.clientX - rect.left))
    const y = Math.max(0, Math.min(h - 1, e.clientY - rect.top))
    const tu = x / Math.max(1, (w - 1))
    const tv = y / Math.max(1, (h - 1))
    const uSpan0 = view.u1 - view.u0
    const vSpan0 = view.v1 - view.v0
    const minSpan = 0.01
    const uSpan1 = Math.max(minSpan, Math.min(1, uSpan0 * factor))
    const vSpan1 = Math.max(minSpan, Math.min(1, vSpan0 * factor))
    const u = view.u0 + tu * uSpan0
    const v = view.v0 + tv * vSpan0
    let u0 = u - tu * uSpan1
    let v0 = v - tv * vSpan1
    u0 = Math.max(0, Math.min(1 - uSpan1, u0))
    v0 = Math.max(0, Math.min(1 - vSpan1, v0))
    view.u0 = u0; view.u1 = u0 + uSpan1
    view.v0 = v0; view.v1 = v0 + vSpan1
    draw(); drawAxes(); drawOverlay()
  }
  on(el, 'pointerdown', onPointerDown)
  on(el, 'pointerup', onPointerUp)
  on(el, 'pointercancel', onPointerCancel)
  on(el, 'pointermove', onPointerMove)
  on(el, 'wheel', onWheel, { passive: false })

  if (ov) {
    const onOverlayMouseDown = (e) => {
      if (!props.enableAdd) return
      selecting = true
      selStart.x = e.offsetX; selStart.y = e.offsetY
      selEnd.x = e.offsetX; selEnd.y = e.offsetY
      drawOverlay()
    }
    const onOverlayMouseLeave = () => { tooltip.value.visible = false; probe.value.has = false }
    const onOverlayMouseMove = (e) => {
      if (selecting) {
        const rect = ov.getBoundingClientRect()
        selEnd.x = Math.max(0, Math.min(props.width, e.clientX - rect.left))
        selEnd.y = Math.max(0, Math.min(props.height, e.clientY - rect.top))
        drawOverlay()
      } else {
        const rect = ov.getBoundingClientRect()
        const x = e.clientX - rect.left
        const y = e.clientY - rect.top
        updateProbeTooltip(x, y, true)
        const ann = hitTest(x, y)
        if (ann) emit('hover-annotation', ann)
      }
    }
    const onOverlayMouseUp = () => {
      if (!selecting) return
      selecting = false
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
    }
    const onOverlayClick = (e) => {
      const rect = ov.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      const ann = hitTest(x, y)
      if (ann) emit('click-annotation', ann)
    }
    on(ov, 'mousedown', onOverlayMouseDown)
    on(ov, 'mouseleave', onOverlayMouseLeave)
    on(window, 'mousemove', onOverlayMouseMove)
    on(window, 'mouseup', onOverlayMouseUp)
    on(ov, 'click', onOverlayClick)
  }

  const onElMouseMove = (e) => {
    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    updateProbeTooltip(x, y, !props.enableAdd)
  }
  const onElMouseLeave = () => { probe.value.has = false; tooltip.value.visible = false }
  on(el, 'mousemove', onElMouseMove)
  on(el, 'mouseleave', onElMouseLeave)

  detachInteractions = () => {
    for (const dispose of disposers) dispose()
    disposers.length = 0
  }
}

// Hit-test annotations in screen pixels.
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

// Map cursor to data indices and update the tooltip + readout panel.
function updateProbeTooltip(px, py, show) {
  if (!show) {
    tooltip.value.visible = false
    probe.value.has = false
    return
  }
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
  const fStr = fHz >= 1e6 ? (fHz / 1e6).toFixed(2) + ' MHz' : Math.round(fHz) + ' Hz'
  let tStr = ''
  if (hasTimestampAxis()) {
    const tMs = getTimestampMsForRow(row)
    tStr = Number.isFinite(tMs) ? formatTimestampLabel(tMs) : '—'
  } else {
    const tSec = t0 + v * (t1 - t0)
    tStr = tSec.toFixed(2) + ' s'
  }
  tooltip.value = { visible: true, x: px, y: py, text: `${tStr}, ${fStr}, ${db} dB` }
  probe.value = { has: true, tStr, fStr, dbStr: `${db} dB` }
}

// Initialize GL and draw a couple of frames to ensure textures are ready.
onMounted(() => { initGL(); requestAnimationFrame(() => draw()); setTimeout(draw, 60) })
onMounted(() => {
  if (!glCanvas.value) return
  // Handle WebGL context loss during fullscreen or resize.
  const onLost = (e) => { e.preventDefault() }
  const onRestored = () => { initGL() }
  glCanvas.value.addEventListener('webglcontextlost', onLost, false)
  glCanvas.value.addEventListener('webglcontextrestored', onRestored, false)
})
onBeforeUnmount(() => {
  if (detachInteractions) detachInteractions()
  if (gl && program) gl.deleteProgram(program)
  if (gl && vao) gl.deleteVertexArray(vao)
  if (gl && dataTextures.length) clearDataTextures()
  if (gl && cmapTexture) gl.deleteTexture(cmapTexture)
  program = null
  vao = null
  dataTextures = []
  cmapTexture = null
  gl = null
})

// Rebuild textures and redraw when data or colormap changes.
watch(() => [props.data, props.dataVersion, props.nTimes, props.nFreqs, props.minDb, props.maxDb, props.colormap], () => {
  if (!gl) return
  gl.bindTexture(gl.TEXTURE_2D, cmapTexture)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, buildColormap(props.colormap))
  uploadDataTextures(); draw(); drawAxes(); drawOverlay()
})

// Redraw overlays if dimensions or axis scales change.
watch(
  () => [props.width, props.height, props.fStartHz, props.fStopHz, props.tStartSec, props.tStopSec, props.tStartTimestampMs, props.tStepSec, props.tTimestampsMs],
  () => { draw(); drawAxes(); drawOverlay() },
  // Run after DOM updates so canvas resize doesn't wipe freshly drawn axes.
  { flush: 'post' }
)

// Redraw overlay when annotations update.
watch(
  () => props.annotations,
  () => { drawOverlay() },
  { deep: true, flush: 'post' }
)

watch(
  () => props.markers,
  () => { drawOverlay() },
  { deep: true, flush: 'post' }
)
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
