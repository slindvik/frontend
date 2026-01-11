<template>
  <div class="spectrogram" :style="{ width: width + 'px', height: height + 'px', position: 'relative' }">
    <!-- Layered canvases: GL image, axes, and interaction overlay -->
    <canvas ref="glCanvas" :width="width" :height="height" style="width: 100%; height: 100%; display:block" />
    <canvas ref="axisCanvas" :width="width" :height="height" style="position:absolute; inset:0; pointer-events:none" />
    <canvas ref="overlayCanvas" :width="width" :height="height" :style="overlayStyle" />
    <div v-if="tooltip.visible" :style="tooltipStyle" class="sg-tooltip">{{ tooltip.text }}</div>
    <div v-if="(props.readoutPanel ?? true) && probe.has" class="sg-readout">
      <div><strong>{{ probe.tStr }}</strong></div>
      <div>{{ probe.fStr }}</div>
      <div>{{ probe.dbStr }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, watch, ref, computed } from 'vue'

type ColormapName = 'viridis' | 'magma' | 'plasma' | 'inferno'

const props = defineProps<{ 
  // Flattened row-major array of size (nTimes * nFreqs); time is rows, frequency is columns.
  data: Float32Array | number[]
  nTimes: number
  nFreqs: number
  width: number
  height: number
  minDb?: number
  maxDb?: number
  colormap?: ColormapName
  // optional axes
  fStartHz?: number
  fStopHz?: number
  tStartSec?: number
  tStopSec?: number
  dataVersion?: number
  annotations?: Array<{ id?: string, u0: number, u1: number, v0: number, v1: number, label?: string }>
  enableAdd?: boolean
  readoutPanel?: boolean
}>()

const glCanvas = ref<HTMLCanvasElement | null>(null)
const axisCanvas = ref<HTMLCanvasElement | null>(null)
const overlayCanvas = ref<HTMLCanvasElement | null>(null)

// WebGL objects are stored here so we can recreate/cleanup on resize/fullscreen or context loss.
let gl: WebGL2RenderingContext | null = null
let program: WebGLProgram | null = null
let vao: WebGLVertexArrayObject | null = null
let dataTexture: WebGLTexture | null = null
let cmapTexture: WebGLTexture | null = null
let selecting = false
let selStart = { x: 0, y: 0 }
let selEnd = { x: 0, y: 0 }
// View window in texture UV space [0,1], supports panning/zooming within the data.
let view = { u0: 0, u1: 1, v0: 0, v1: 1 }
let dragging = false
let last = { x: 0, y: 0 }
let detachInteractions: (() => void) | null = null

const emit = defineEmits<{
  (e: 'add-annotation', box: { u0: number, u1: number, v0: number, v1: number }): void
  (e: 'hover-annotation', a: any): void
  (e: 'click-annotation', a: any): void
}>()

const overlayStyle = computed(() => ({
  position: 'absolute', inset: 0 as any, cursor: props.enableAdd ? 'crosshair' : 'default',
  ['pointer-events' as any]: props.enableAdd ? 'auto' : 'none'
}))

const tooltip = ref({ visible: false, x: 0, y: 0, text: '' })
const probe = ref<{ has: boolean, tStr: string, fStr: string, dbStr: string }>({ has: false, tStr: '', fStr: '', dbStr: '' })
const tooltipStyle = computed(() => ({
  position: 'absolute', left: tooltip.value.x + 8 + 'px', top: tooltip.value.y + 8 + 'px',
  background: 'rgba(0,0,0,0.85)', color: '#fff', padding: '6px 8px', borderRadius: '4px',
  fontSize: '12px', pointerEvents: 'none', zIndex: 2
}))

const defaultMin = -120
const defaultMax = 0

// Compile a single shader and throw on errors with the info log.
function makeShader(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)!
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
function makeProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string) {
  const vs = makeShader(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = makeShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  const prog = gl.createProgram()!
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
function buildColormap(name: ColormapName): Uint8Array {
  // Small hardcoded 256-step colormaps (viridis default). Values are RGBA.
  // To keep size reasonable, generate via interpolation between key stops.
  const stops: Record<ColormapName, number[][]> = {
    viridis: [
      [68, 1, 84], [71, 44, 122], [59, 81, 139], [44, 113, 142], [33, 144, 141], [39, 173, 129], [92, 200, 99], [170, 220, 50], [253, 231, 37]
    ],
    magma: [
      [0, 0, 3], [28, 16, 68], [79, 18, 123], [129, 37, 129], [181, 54, 122], [229, 80, 100], [251, 135, 97], [252, 194, 135], [252, 253, 191]
    ],
    plasma: [
      [13, 8, 135], [75, 3, 161], [125, 3, 168], [168, 34, 150], [203, 70, 121], [229, 107, 93], [248, 148, 65], [253, 195, 40], [240, 249, 33]
    ],
    inferno: [
      [0, 0, 4], [31, 12, 72], [85, 15, 109], [136, 34, 106], [186, 54, 85], [227, 89, 51], [249, 140, 10], [249, 201, 50], [252, 255, 164]
    ],
  }
  const key = stops[name]
  const out = new Uint8Array(256 * 4)
  for (let i = 0; i < 256; i++) {
    const t = i / 255
    const seg = Math.min(key.length - 2, Math.floor(t * (key.length - 1)))
    const lt = (t * (key.length - 1)) - seg
    const a = key[seg]
    const b = key[seg + 1]
    const r = Math.round(a[0] + (b[0] - a[0]) * lt)
    const g = Math.round(a[1] + (b[1] - a[1]) * lt)
    const bl = Math.round(a[2] + (b[2] - a[2]) * lt)
    out[i * 4 + 0] = r
    out[i * 4 + 1] = g
    out[i * 4 + 2] = bl
    out[i * 4 + 3] = 255
  }
  return out
}

// Normalize dB values into 0-255 range for an 8-bit texture.
function toUint8(data: Float32Array | number[], minDb: number, maxDb: number): { bytes: Uint8Array } {
  const n = data.length
  const out = new Uint8Array(n)
  const inv = 1 / (maxDb - minDb)
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, Math.min(1, ((data[i] as number) - minDb) * inv))
    out[i] = Math.round(v * 255)
  }
  return { bytes: out }
}

// Initialize GL resources, upload textures, and draw initial frame.
function initGL() {
  if (!glCanvas.value) return
  gl = glCanvas.value.getContext('webgl2', { preserveDrawingBuffer: true }) as WebGL2RenderingContext
  if (!gl) {
    console.warn('WebGL2 not available; spectrogram will not render')
    return
  }

  const vs = `#version 300 es\nlayout(location=0) in vec2 aPos; layout(location=1) in vec2 aUV; uniform vec4 uView; out vec2 vUV; void main(){ vUV = vec2(mix(uView.x, uView.y, aUV.x), mix(uView.z, uView.w, aUV.y)); gl_Position=vec4(aPos,0.0,1.0);} `
  const fs = `#version 300 es\nprecision highp float; in vec2 vUV; uniform sampler2D uData; uniform sampler2D uCmap; out vec4 frag; void main(){ float v = texture(uData, vUV).r; frag = texture(uCmap, vec2(v, 0.5)); } `
  program = makeProgram(gl, vs, fs)

  // Fullscreen quad
  vao = gl.createVertexArray()!
  gl.bindVertexArray(vao)
  const vbo = gl.createBuffer()!
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  const verts = new Float32Array([
    // x, y, u, v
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

  // Colormap lookup texture (256x1 RGBA).
  cmapTexture = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, cmapTexture)
  const cmap = buildColormap((props.colormap ?? 'viridis') as ColormapName)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, cmap)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  uploadDataTexture()
  draw()
  drawAxes()
  drawOverlay()
}

// Upload current spectrogram data as a single-channel texture.
function uploadDataTexture() {
  if (!gl) return
  const minDb = props.minDb ?? defaultMin
  const maxDb = props.maxDb ?? defaultMax
  const { bytes } = toUint8(props.data, minDb, maxDb)

  if (!dataTexture) dataTexture = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, dataTexture)
  // WebGL2 single-channel R8 texture
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, props.nFreqs, props.nTimes, 0, gl.RED, gl.UNSIGNED_BYTE, bytes)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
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
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, dataTexture)
  const locData = gl.getUniformLocation(program, 'uData')
  gl.uniform1i(locData, 0)
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D, cmapTexture)
  const locCmap = gl.getUniformLocation(program, 'uCmap')
  gl.uniform1i(locCmap, 1)
  const locView = gl.getUniformLocation(program, 'uView')
  gl.uniform4f(locView, view.u0, view.u1, view.v0, view.v1)
  gl.bindVertexArray(vao)
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
}

// Draw axes/ticks using a 2D canvas overlay.
function drawAxes() {
  if (!axisCanvas.value) return
  const ctx = axisCanvas.value.getContext('2d')!
  const w = props.width
  const h = props.height
  ctx.clearRect(0, 0, w, h)

  // simple outer border
  ctx.strokeStyle = 'rgba(255,255,255,0.3)'
  ctx.lineWidth = 1
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1)

  // ticks: 5 per axis
  const ticks = 5
  ctx.fillStyle = 'rgba(255,255,255,0.75)'
  ctx.font = '12px Roboto, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'

  const f0 = props.fStartHz ?? 0
  const f1 = props.fStopHz ?? 1
  const t0 = props.tStartSec ?? 0
  const t1 = props.tStopSec ?? 1

  // X axis: frequency (bottom)
  for (let i = 0; i <= ticks; i++) {
    const s = i / ticks
    const ux = view.u0 + s * (view.u1 - view.u0)
    const x = Math.round(s * (w - 1)) + 0.5
    ctx.beginPath()
    ctx.moveTo(x, h - 14)
    ctx.lineTo(x, h - 1)
    ctx.stroke()
    const f = f0 + (f1 - f0) * ((ux - 0) / 1.0)
    let label: string
    if (f >= 1000) label = (f / 1000).toFixed(1) + ' kHz'
    else label = Math.round(f).toString() + ' Hz'
    ctx.fillText(label, x, h - 14)
  }

  // Y axis: time (left)
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  for (let i = 0; i <= ticks; i++) {
    const s = i / ticks
    const vy = view.v0 + s * (view.v1 - view.v0)
    const y = Math.round(s * (h - 1)) + 0.5
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(8, y)
    ctx.stroke()
    const t = t0 + (t1 - t0) * ((vy - 0) / 1.0)
    const label = t.toFixed(2) + ' s'
    ctx.fillText(label, 36, y)
  }

  // Axis titles
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillText('Frequency', w / 2, h - 32)
  ctx.translate(14, h / 2)
  ctx.rotate(-Math.PI / 2)
  ctx.textBaseline = 'bottom'
  ctx.fillText('Time', 0, 0)
  ctx.restore()
}

// Draw annotation rectangles and active selection.
function drawOverlay() {
  if (!overlayCanvas.value) return
  const ctx = overlayCanvas.value.getContext('2d')!
  const w = props.width
  const h = props.height
  ctx.clearRect(0, 0, w, h)
  const anns = props.annotations ?? []
  ctx.lineWidth = 2
  for (const a of anns) {
    const x0 = Math.round(((a.u0 - view.u0) / (view.u1 - view.u0)) * (w - 1)) + 0.5
    const x1 = Math.round(((a.u1 - view.u0) / (view.u1 - view.u0)) * (w - 1)) + 0.5
    const y0 = Math.round(((a.v0 - view.v0) / (view.v1 - view.v0)) * (h - 1)) + 0.5
    const y1 = Math.round(((a.v1 - view.v0) / (view.v1 - view.v0)) * (h - 1)) + 0.5
    const rx = Math.min(x0, x1), ry = Math.min(y0, y1)
    const rw = Math.abs(x1 - x0), rh = Math.abs(y1 - y0)
    ctx.fillStyle = 'rgba(255, 193, 7, 0.18)'
    ctx.fillRect(rx, ry, rw, rh)
    ctx.strokeStyle = 'rgba(255, 193, 7, 0.9)'
    ctx.strokeRect(rx, ry, rw, rh)
    if (a.label) {
      ctx.fillStyle = 'rgba(0,0,0,0.7)'
      ctx.fillRect(rx, ry - 18, Math.min(rw, ctx.measureText(a.label).width + 10), 16)
      ctx.fillStyle = '#ffc107'
      ctx.font = '12px Roboto, sans-serif'
      ctx.textBaseline = 'top'
      ctx.fillText(a.label, rx + 5, ry - 16)
    }
  }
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

// Initialize GL and draw a couple of frames to ensure textures are ready.
onMounted(() => {
  initGL()
  requestAnimationFrame(() => draw())
  setTimeout(() => draw(), 60)
  const disposers: Array<() => void> = []
  const on = (
    target: EventTarget,
    event: string,
    handler: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) => {
    target.addEventListener(event, handler, options)
    disposers.push(() => target.removeEventListener(event, handler, options))
  }

  // Handle WebGL context loss during fullscreen or resize.
  if (glCanvas.value) {
    const onLost = (e: Event) => { e.preventDefault() }
    const onRestored = () => { initGL() }
    on(glCanvas.value, 'webglcontextlost', onLost as any, false)
    on(glCanvas.value, 'webglcontextrestored', onRestored as any, false)
  }
  // Add-mode interactions on the overlay canvas.
  const ov = overlayCanvas.value
  if (ov) {
    const onOverlayMouseDown = (e: MouseEvent) => {
      if (!props.enableAdd) return
      selecting = true
      selStart.x = e.offsetX; selStart.y = e.offsetY
      selEnd.x = e.offsetX; selEnd.y = e.offsetY
      drawOverlay()
    }
    const onOverlayMouseMove = (e: MouseEvent) => {
      if (selecting) {
        const rect = ov.getBoundingClientRect()
        selEnd.x = Math.max(0, Math.min(props.width, e.clientX - rect.left))
        selEnd.y = Math.max(0, Math.min(props.height, e.clientY - rect.top))
        drawOverlay()
      } else {
        // Hover detection for annotations and data probe.
        const rect = ov.getBoundingClientRect()
        const x = e.clientX - rect.left
        const y = e.clientY - rect.top
        updateProbeTooltip(x, y, true)
        const ann = hitTest(x, y)
        if (ann) emit('hover-annotation', ann as any)
      }
    }
    const onOverlayMouseUp = () => {
      if (!selecting) return
      selecting = false
      // Convert pixel selection to UV space and emit.
      const x0 = Math.min(selStart.x, selEnd.x) / (props.width - 1)
      const x1 = Math.max(selStart.x, selEnd.x) / (props.width - 1)
      const y0 = Math.min(selStart.y, selEnd.y) / (props.height - 1)
      const y1 = Math.max(selStart.y, selEnd.y) / (props.height - 1)
      emit('add-annotation', { u0: x0, u1: x1, v0: y0, v1: y1 })
      drawOverlay()
    }
    const onOverlayClick = (e: MouseEvent) => {
      const rect = ov.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      const ann = hitTest(x, y)
      if (ann) emit('click-annotation', ann as any)
    }
    const onOverlayMouseLeave = () => { tooltip.value.visible = false; probe.value.has = false }
    on(ov, 'mousedown', onOverlayMouseDown)
    on(window, 'mousemove', onOverlayMouseMove)
    on(window, 'mouseup', onOverlayMouseUp)
    on(ov, 'click', onOverlayClick)
    on(ov, 'mouseleave', onOverlayMouseLeave)
  }
  // Pan/zoom interactions on the GL canvas.
  if (glCanvas.value) {
    const el = glCanvas.value
    let downPos: { x: number, y: number } | null = null
    let moved = false
    const onPointerDown = (e: PointerEvent) => {
      if (props.enableAdd || e.button !== 0) return
      dragging = true
      last.x = e.clientX
      last.y = e.clientY
      downPos = { x: e.clientX, y: e.clientY }
      moved = false
      if (el.setPointerCapture) el.setPointerCapture(e.pointerId)
      e.preventDefault()
    }
    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return
      dragging = false
      if (el.releasePointerCapture) el.releasePointerCapture(e.pointerId)
      if (!props.enableAdd && !selecting && !moved && downPos) {
        const rect = el.getBoundingClientRect()
        const x = e.clientX - rect.left
        const y = e.clientY - rect.top
        const ann = hitTest(x, y)
        if (ann) emit('click-annotation', ann as any)
      }
      downPos = null
    }
    const onPointerCancel = (e: PointerEvent) => {
      dragging = false
      if (el.releasePointerCapture) el.releasePointerCapture(e.pointerId)
      downPos = null
    }
    const onPointerMove = (e: PointerEvent) => {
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
    const onWheel = (e: WheelEvent) => {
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
  }
  if (glCanvas.value) {
    // Show probe tooltip when not in add-mode as well.
    const onElMouseMove = (e: MouseEvent) => {
      const rect = (glCanvas.value as HTMLCanvasElement).getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      updateProbeTooltip(x, y, !(props.enableAdd ?? false))
    }
    on(glCanvas.value, 'mousemove', onElMouseMove)
  }

  detachInteractions = () => {
    for (const dispose of disposers) dispose()
    disposers.length = 0
  }
})

onBeforeUnmount(() => {
  if (detachInteractions) detachInteractions()
  // cleanup
  if (gl && program) gl.deleteProgram(program)
  if (gl && vao) gl.deleteVertexArray(vao)
  if (gl && dataTexture) gl.deleteTexture(dataTexture)
  if (gl && cmapTexture) gl.deleteTexture(cmapTexture)
  program = null
  vao = null
  dataTexture = null
  cmapTexture = null
  gl = null
})

// Rebuild textures and redraw when data or colormap changes.
watch(() => [props.data, props.dataVersion, props.nTimes, props.nFreqs, props.minDb, props.maxDb, props.colormap], () => {
  if (!gl) return
  // Rebuild colormap if changed
  if (cmapTexture) {
    gl.bindTexture(gl.TEXTURE_2D, cmapTexture)
    const cmap = buildColormap((props.colormap ?? 'viridis') as ColormapName)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, cmap)
  }
  uploadDataTexture()
  draw()
  drawAxes()
  drawOverlay()
})

watch(
  () => [props.width, props.height, props.fStartHz, props.fStopHz, props.tStartSec, props.tStopSec],
  () => {
    // Resize + redraw axes if dimensions or scales change.
    draw()
    drawAxes()
    drawOverlay()
  },
  // Run after DOM updates so canvas resize doesn't wipe freshly drawn axes.
  { flush: 'post' }
)

// Redraw overlay when annotations update.
watch(
  () => props.annotations,
  () => { drawOverlay() },
  { deep: true, flush: 'post' }
)

// Hit-test annotations in screen pixels.
function hitTest(px: number, py: number) {
  const w = props.width, h = props.height
  const anns = props.annotations ?? []
  for (const a of anns) {
    const x0 = ((a.u0 - view.u0) / (view.u1 - view.u0)) * (w - 1)
    const x1 = ((a.u1 - view.u0) / (view.u1 - view.u0)) * (w - 1)
    const y0 = ((a.v0 - view.v0) / (view.v1 - view.v0)) * (h - 1)
    const y1 = ((a.v1 - view.v0) / (view.v1 - view.v0)) * (h - 1)
    const rx = Math.min(x0, x1), ry = Math.min(y0, y1)
    const rw = Math.abs(x1 - x0), rh = Math.abs(y1 - y0)
    if (px >= rx && px <= rx + rw && py >= ry && py <= ry + rh) return a
  }
  return null
}

// Map cursor to data indices and update the tooltip + readout panel.
function updateProbeTooltip(px: number, py: number, show: boolean) {
  if (!show) { tooltip.value.visible = false; probe.value.has = false; return }
  const w = props.width, h = props.height
  if (w <= 0 || h <= 0) { tooltip.value.visible = false; return }
  const u = view.u0 + (px / Math.max(1, (w - 1))) * (view.u1 - view.u0)
  const v = view.v0 + (py / Math.max(1, (h - 1))) * (view.v1 - view.v0)
  const col = Math.max(0, Math.min(props.nFreqs - 1, Math.round(u * (props.nFreqs - 1))))
  const row = Math.max(0, Math.min(props.nTimes - 1, Math.round(v * (props.nTimes - 1))))
  const idx = row * props.nFreqs + col
  const arr = props.data || []
  const val = (arr as any)[idx]
  const db = typeof val === 'number' ? val.toFixed(1) : '—'
  const f0 = props.fStartHz ?? 0, f1 = props.fStopHz ?? 1
  const t0 = props.tStartSec ?? 0, t1 = props.tStopSec ?? 1
  const fHz = f0 + u * (f1 - f0)
  const tSec = t0 + v * (t1 - t0)
  const fStr = fHz >= 1000 ? (fHz / 1000).toFixed(2) + ' kHz' : Math.round(fHz) + ' Hz'
  const tStr = tSec.toFixed(2) + ' s'
  tooltip.value = { visible: true, x: px, y: py, text: `${tStr}, ${fStr}, ${db} dB` }
  probe.value = { has: true, tStr, fStr, dbStr: `${db} dB` }
}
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
