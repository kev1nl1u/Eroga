<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

// On phones the results live in a draggable sheet over the map (peek / half / full); on wider
// screens the same element is a plain side panel and none of this logic runs.

const props = defineProps({
  snap: { type: String, default: 'peek' },
  enabled: { type: Boolean, default: true },
  hidden: { type: Boolean, default: false },
  /** How much of the body the peek state shows, below the head. */
  peekExtra: { type: Number, default: 76 },
  label: { type: String, default: 'Risultati' },
})
const emit = defineEmits(['update:snap', 'metrics'])

const GRIP = 24
const SNAPS = ['peek', 'half', 'full']
const OVERDRAG = 48

const root = ref(null)
const head = ref(null)
const body = ref(null)
const height = ref(0)
const headHeight = ref(0)
const offset = ref(0)
const dragging = ref(false)

function visibleFor(name) {
  if (props.hidden) return 0
  const peek = Math.min(height.value, GRIP + headHeight.value + props.peekExtra)
  if (name === 'full') return height.value
  if (name === 'half') return Math.min(height.value, Math.max(peek + 96, height.value * 0.55))
  return peek
}
const offsetFor = (name) => Math.max(0, height.value - visibleFor(name)) + (props.hidden ? 24 : 0)

const style = computed(() =>
  props.enabled ? { transform: `translate3d(0, ${Math.round(offset.value)}px, 0)` } : null,
)

function settle() {
  if (dragging.value) return
  offset.value = offsetFor(props.snap)
  emit('metrics', {
    peek: props.enabled ? visibleFor('peek') : 0,
    visible: props.enabled ? visibleFor(props.snap) : 0,
  })
}

watch(() => [props.snap, props.peekExtra, props.enabled, props.hidden], settle)

let observer = null
onMounted(() => {
  observer = new ResizeObserver(() => {
    height.value = root.value?.offsetHeight ?? 0
    headHeight.value = head.value?.offsetHeight ?? 0
    settle()
  })
  observer.observe(root.value)
  observer.observe(head.value)
})
onBeforeUnmount(() => observer?.disconnect())

// --- dragging -------------------------------------------------------------------------------------

let start = null
let moved = false

function begin(y, time, id) {
  start = { y, offset: offset.value, samples: [{ y, t: time }], id }
  moved = false
}

function onPointerDown(event) {
  if (!props.enabled || event.button > 0) return
  // In the full state the list scrolls natively; only the head drags the sheet.
  if (props.snap === 'full' && body.value?.contains(event.target)) return
  begin(event.clientY, event.timeStamp, event.pointerId)
}

function onPointerMove(event) {
  if (!start || event.pointerId !== start.id) return
  const dy = event.clientY - start.y
  if (!dragging.value) {
    if (Math.abs(dy) < 6) return
    dragging.value = true
    moved = true
    if (typeof event.pointerId === 'number') root.value.setPointerCapture?.(event.pointerId)
  }
  const min = offsetFor('full')
  const max = offsetFor('peek')
  let next = start.offset + dy
  // Rubber band past either end.
  if (next < min) next = min - Math.min(OVERDRAG, (min - next) * 0.35)
  if (next > max) next = max + Math.min(OVERDRAG, (next - max) * 0.35)
  offset.value = next
  start.samples.push({ y: event.clientY, t: event.timeStamp })
  if (start.samples.length > 6) start.samples.shift()
}

function onPointerUp(event) {
  if (!start || event.pointerId !== start.id) return
  const { samples } = start
  start = null
  if (!dragging.value) return
  dragging.value = false

  const first = samples[0]
  const last = samples.at(-1)
  const velocity = (last.y - first.y) / Math.max(16, last.t - first.t) // px per ms, + is down
  // Project where a flick would carry the sheet, then settle on the nearest stop.
  const projected = offset.value + velocity * 240
  let target = SNAPS[0]
  let best = Infinity
  for (const name of SNAPS) {
    const distance = Math.abs(offsetFor(name) - projected)
    if (distance < best) {
      best = distance
      target = name
    }
  }
  if (target === props.snap) settle()
  else emit('update:snap', target)
}

// A drag must not also click the row it started on.
function onClickCapture(event) {
  if (!moved) return
  event.stopPropagation()
  event.preventDefault()
  moved = false
}

// Pulling down on a list already scrolled to the top hands the gesture back to the sheet.
let touch = null
function onBodyTouchStart(event) {
  if (!props.enabled || props.snap !== 'full') return
  touch = { y: event.touches[0].clientY, top: body.value.scrollTop }
}
function onTouchMove(event) {
  const y = event.touches[0].clientY
  if (start?.id === 'touch') {
    event.preventDefault()
    onPointerMove({ clientY: y, pointerId: 'touch', timeStamp: event.timeStamp })
    return
  }
  if (!touch || start) return
  if (touch.top <= 0 && body.value.scrollTop <= 0 && y - touch.y > 8) {
    event.preventDefault()
    begin(touch.y, event.timeStamp, 'touch')
    onPointerMove({ clientY: y, pointerId: 'touch', timeStamp: event.timeStamp })
  }
}
function onTouchEnd(event) {
  touch = null
  if (start?.id === 'touch') onPointerUp({ pointerId: 'touch', timeStamp: event.timeStamp })
}

function onWheel(event) {
  if (!props.enabled || props.snap === 'full' || Math.abs(event.deltaY) < 12) return
  if (event.deltaY > 0) emit('update:snap', props.snap === 'peek' ? 'half' : 'full')
  else if (props.snap === 'half') emit('update:snap', 'peek')
}

function toggle() {
  emit('update:snap', props.snap === 'peek' ? 'half' : props.snap === 'half' ? 'full' : 'peek')
}

function scrollTop() {
  nextTick(() => body.value?.scrollTo({ top: 0 }))
}

defineExpose({ scrollTop })
</script>

<template>
  <section
    ref="root"
    class="sheet"
    :class="{
      'is-sheet': enabled,
      'is-dragging': dragging,
      'is-hidden': enabled && hidden,
      [`is-${snap}`]: enabled,
    }"
    :style="style"
    :aria-label="label"
    :aria-hidden="enabled && hidden ? 'true' : undefined"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @click.capture="onClickCapture"
    @touchmove="onTouchMove"
    @touchend="onTouchEnd"
    @touchcancel="onTouchEnd"
    @wheel.passive="onWheel"
  >
    <button
      v-if="enabled"
      type="button"
      class="sheet-grip"
      :aria-label="snap === 'full' ? 'Riduci elenco' : 'Espandi elenco'"
      :aria-expanded="snap !== 'peek'"
      @click="toggle"
    >
      <span />
    </button>
    <div ref="head" class="sheet-head">
      <slot name="head" />
    </div>
    <div ref="body" class="sheet-body" @touchstart.passive="onBodyTouchStart">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.sheet {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--surface);
}

.sheet.is-sheet {
  border-radius: var(--radius-xl) var(--radius-xl) 0 0;
  box-shadow: var(--shadow-sheet);
  transition: transform 0.42s var(--ease-out);
  will-change: transform;
  touch-action: none;
}

.sheet.is-hidden {
  visibility: hidden;
  transition:
    transform 0.32s var(--ease-out),
    visibility 0s linear 0.32s;
}

.sheet.is-dragging {
  transition: none;
  user-select: none;
}

.sheet-grip {
  flex: none;
  display: grid;
  place-items: center;
  height: 24px;
  width: 100%;
  border-radius: var(--radius-xl) var(--radius-xl) 0 0;
}

.sheet-grip span {
  width: 40px;
  height: 5px;
  border-radius: 999px;
  background: var(--line-strong);
}

.sheet-head {
  flex: none;
}

.sheet-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.sheet.is-sheet:not(.is-full) .sheet-body {
  overflow-y: hidden;
  touch-action: none;
}

.sheet.is-sheet.is-full .sheet-body {
  touch-action: pan-y;
}
</style>
