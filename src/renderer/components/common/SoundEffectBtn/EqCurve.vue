<template>
  <svg
    ref="svgRef"
    :class="$style.curve"
    :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
    role="group"
    :aria-label="$t('player__sound_effect_eq_curve_label')"
    ignore-tip
    @pointermove="handlePointerMove"
    @pointerup="handlePointerUp"
    @pointercancel="handlePointerUp"
    @lostpointercapture="handlePointerUp"
  >
    <rect :class="$style.background" x="0" y="0" :width="WIDTH" :height="HEIGHT" data-role="background" @pointerdown="handleBackgroundDown" @dblclick="handleDblclick" />
    <g :class="$style.grid">
      <line v-for="line in freqGrid" :key="`f${line.label}`" :x1="line.x" :x2="line.x" y1="0" :y2="HEIGHT" />
      <line v-for="line in gainGrid" :key="`g${line.label}`" :class="{ [$style.zero]: line.gain == 0 }" x1="0" :x2="WIDTH" :y1="line.y" :y2="line.y" />
    </g>
    <g :class="$style.labels">
      <text v-for="line in freqGrid" :key="`ft${line.label}`" :x="line.x + 3" :y="HEIGHT - 4">{{ line.label }}</text>
      <text v-for="line in gainGrid" :key="`gt${line.label}`" x="4" :y="line.y - 3">{{ line.label }}</text>
    </g>
    <path :class="$style.fill" :d="fillPath" />
    <path v-if="totalPath" :class="$style.total" :d="totalPath" data-curve="total" />
    <path :class="$style.scene" :d="scenePath" data-curve="scene" />
    <g
      v-for="(band, index) in bands"
      :key="index"
      :ref="el => { nodeEls[index] = el }"
      :class="[$style.node, { [$style.selected]: index == selected }]"
      :transform="`translate(${nodeX(band).toFixed(1)} ${nodeY(band).toFixed(1)})`"
      tabindex="0"
      role="button"
      :data-band="index"
      :aria-label="nodeLabel(band, index)"
      @pointerdown="handleNodeDown($event, index)"
      @focus="emit('select', index)"
      @keydown="handleKeydown($event, index)"
      @keyup="handleKeyup"
      @wheel="handleWheel($event, index)"
      @contextmenu="handleContextmenu($event, index)"
    >
      <circle :class="$style.hit" r="11" />
      <circle :class="$style.dot" r="5" />
    </g>
  </svg>
</template>

<script setup>
import { computed, ref, watch } from '@common/utils/vueTools'
import { combinedResponseDb, logFrequencies } from '@common/soundEffect/eqMath'
import { EQ_LIMITS } from '@common/soundEffect/types'
import { freqToX, gainToY, nudgeQ, stepFreq, xToFreq, yToGain } from '@renderer/core/soundEffect/curveGeometry'
import { useI18n } from '@renderer/plugins/i18n'

const props = defineProps({
  bands: { type: Array, required: true },
  /** Correction + scene bands; drawn as a faint dashed total curve when given */
  totalBands: { type: Array, default: null },
  selected: { type: Number, default: null },
  /** Changes when the bands start belonging to another device; any drag in progress is dropped */
  session: { type: String, default: '' },
})
const emit = defineEmits(['select', 'change', 'commit', 'add', 'remove'])

const t = useI18n()

const WIDTH = 600
/** In a taller window the panel has room for a taller curve. */
const HEIGHT = globalThis.innerHeight > 700 ? 270 : 180
/** The curve is drawn for display only, so a fixed rate is fine. */
const SAMPLE_RATE = 48000
const GAIN_STEP = 0.5
/** Pointer travel (CSS px) before a press on a node becomes a drag; less is a click that only selects */
const DRAG_THRESHOLD = 3
/** Keys a focused node acts on; they are marked so the app's global hotkeys skip them */
const NODE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Delete', 'Backspace'])
/** Backspace is the Mac delete key */
const DELETE_KEYS = new Set(['Delete', 'Backspace'])
const FREQS = logFrequencies(240)

const svgRef = ref(null)
const nodeEls = []

const formatFreq = freq => freq >= 1000 ? `${Number((freq / 1000).toFixed(freq >= 10000 ? 1 : 2))}k` : `${Math.round(freq)}`
const formatGain = gain => `${gain > 0 ? '+' : gain < 0 ? '−' : ''}${Math.abs(gain).toFixed(1)}`
const roundFreq = freq => Math.round(freq)
const roundGain = gain => Math.round(gain * 10) / 10
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

const freqGrid = [50, 100, 200, 500, 1000, 2000, 5000, 10000].map(freq => ({ x: freqToX(freq, WIDTH), label: formatFreq(freq) }))
const gainGrid = [12, 6, 0, -6, -12].map(gain => ({ gain, y: gainToY(gain, HEIGHT), label: gain > 0 ? `+${gain}` : gain < 0 ? `−${-gain}` : '0 dB' }))

const toPath = bands => combinedResponseDb(bands, FREQS, SAMPLE_RATE)
  .map((db, i) => {
    const y = gainToY(clamp(db, EQ_LIMITS.minGain, EQ_LIMITS.maxGain), HEIGHT)
    return `${i ? 'L' : 'M'}${freqToX(FREQS[i], WIDTH).toFixed(1)},${y.toFixed(1)}`
  })
  .join('')

const scenePath = computed(() => toPath(props.bands))
const fillPath = computed(() => `${scenePath.value}L${WIDTH},${HEIGHT / 2}L0,${HEIGHT / 2}Z`)
const totalPath = computed(() => props.totalBands ? toPath(props.totalBands) : '')

const nodeX = band => freqToX(band.freq, WIDTH)
const nodeY = band => gainToY(band.gain, HEIGHT)
const nodeLabel = (band, index) => `${t('player__sound_effect_eq_band_label', { num: index + 1 })}: ${formatFreq(band.freq)} Hz ${formatGain(band.gain)} dB`

/** Client coordinates to (unclamped) view-box coordinates; the view box scales uniformly with the element. */
const toView = event => {
  const rect = svgRef.value?.getBoundingClientRect?.()
  if (!rect?.width || !rect.height) return null
  return {
    x: (event.clientX - rect.left) / rect.width * WIDTH,
    y: (event.clientY - rect.top) / rect.height * HEIGHT,
  }
}
const pointValues = (x, y) => ({
  freq: roundFreq(xToFreq(clamp(x, 0, WIDTH), WIDTH)),
  gain: roundGain(yToGain(clamp(y, 0, HEIGHT), HEIGHT)),
})

let drag = null

const handleNodeDown = (event, index) => {
  if (event.button != null && event.button !== 0) return
  const band = props.bands[index]
  if (!band) return
  emit('select', index)
  // Keep where the node was grabbed, so starting a drag never jumps the node to the pointer
  const point = toView(event)
  drag = {
    index,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    offsetX: point ? nodeX(band) - point.x : 0,
    offsetY: point ? nodeY(band) - point.y : 0,
    moved: false,
  }
  try {
    svgRef.value?.setPointerCapture?.(event.pointerId)
  } catch {}
}

const handlePointerMove = event => {
  if (!drag || event.pointerId !== drag.pointerId) return
  if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return
  const point = toView(event)
  if (!point) return
  drag.moved = true
  emit('change', drag.index, pointValues(point.x + drag.offsetX, point.y + drag.offsetY))
}

const handlePointerUp = event => {
  if (!drag || event.pointerId !== drag.pointerId) return
  const { moved, pointerId } = drag
  drag = null
  try {
    svgRef.value?.releasePointerCapture?.(pointerId)
  } catch {}
  if (moved) emit('commit')
}

// A drag belongs to the device it started on: drop it without committing when the device changes
watch(() => props.session, () => {
  if (!drag) return
  const { pointerId } = drag
  drag = null
  try {
    svgRef.value?.releasePointerCapture?.(pointerId)
  } catch {}
})

const handleBackgroundDown = event => {
  if (event.button != null && event.button !== 0) return
  emit('select', null)
}

const handleDblclick = event => {
  const point = toView(event)
  if (point) emit('add', pointValues(point.x, point.y))
}

// After a keyboard Delete the selection moves to a neighbour; keep the focus on it so the
// focused node and the visibly selected node stay the same one
let refocus = false
watch(() => [props.bands.length, props.selected], () => {
  if (!refocus) return
  refocus = false
  if (props.selected != null) nodeEls[props.selected]?.focus?.()
}, { flush: 'post' })

const handleKeyup = event => {
  if (NODE_KEYS.has(event.key)) event.lx_handled = true
}

const handleKeydown = (event, index) => {
  const band = props.bands[index]
  if (!band || !NODE_KEYS.has(event.key)) return
  event.preventDefault?.()
  event.lx_handled = true
  if (DELETE_KEYS.has(event.key)) {
    // Only the visibly selected node is ever removed
    if (index !== props.selected) {
      emit('select', index)
      return
    }
    refocus = true
    emit('remove', index)
    return
  }
  let patch
  switch (event.key) {
    case 'ArrowLeft': patch = { freq: roundFreq(stepFreq(band.freq, -1)) }; break
    case 'ArrowRight': patch = { freq: roundFreq(stepFreq(band.freq, 1)) }; break
    case 'ArrowUp': patch = { gain: roundGain(clamp(band.gain + GAIN_STEP, EQ_LIMITS.minGain, EQ_LIMITS.maxGain)) }; break
    case 'ArrowDown': patch = { gain: roundGain(clamp(band.gain - GAIN_STEP, EQ_LIMITS.minGain, EQ_LIMITS.maxGain)) }; break
  }
  emit('select', index)
  emit('change', index, patch)
}

const handleWheel = (event, index) => {
  const band = props.bands[index]
  if (!band || band.type != 'peaking') return
  event.preventDefault?.()
  emit('select', index)
  emit('change', index, { q: nudgeQ(band.q, event.deltaY) })
}

const handleContextmenu = (event, index) => {
  event.preventDefault?.()
  emit('remove', index)
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.curve {
  flex: none;
  display: block;
  width: 100%;
  height: auto;
  user-select: none;
  touch-action: none;
  border-radius: @radius-control;
  overflow: hidden;
}

.background {
  fill: var(--color-fill);
}

.grid {
  pointer-events: none;
  stroke: var(--color-line);
  stroke-width: 1;
  .zero {
    stroke: var(--color-line-strong);
  }
}

.labels {
  pointer-events: none;
  fill: var(--color-font-label);
  font-size: 10px;
}

.fill {
  pointer-events: none;
  fill: color-mix(in srgb, var(--color-accent) 14%, transparent);
}

.total {
  pointer-events: none;
  fill: none;
  stroke: color-mix(in srgb, var(--color-accent-font) 60%, transparent);
  stroke-width: 1.5;
  stroke-dasharray: 5 4;
}

.scene {
  pointer-events: none;
  fill: none;
  stroke: var(--color-accent-font);
  stroke-width: 2;
  stroke-linejoin: round;
}

.node {
  cursor: grab;
  outline: none;
  &:active {
    cursor: grabbing;
  }
  .hit {
    fill: transparent;
  }
  .dot {
    fill: var(--color-raised-background);
    stroke: var(--color-accent-font);
    stroke-width: 2;
  }
  &:hover .hit,
  &.selected .hit {
    fill: color-mix(in srgb, var(--color-accent) 22%, transparent);
  }
  &:focus-visible .hit {
    stroke: var(--color-accent-font);
    stroke-width: 1.5;
  }
  &.selected .dot {
    fill: var(--color-accent-font);
  }
}
</style>
