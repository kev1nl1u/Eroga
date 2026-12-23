<script setup>
import { computed, ref } from 'vue'
import { splitPrice } from '../lib/format'

// The whole trip as one line, each station a tick at its kilometre, coloured by price: where along
// the way the cheap fuel is, at a glance, and a tap away.

const props = defineProps({
  entries: { type: Array, required: true },
  lengthKm: { type: Number, required: true },
  tierOf: { type: Function, required: true },
  selectedId: { type: [Number, String], default: null },
})
const emit = defineEmits(['select'])

const track = ref(null)
const TIERS = ['best', 'low', 'mid', 'high']

const ticks = computed(() =>
  props.entries
    .map((entry) => ({
      id: entry.station.id,
      x: Math.min(100, Math.max(0, (entry.along / props.lengthKm) * 100)),
      tier: props.tierOf(entry.price),
      price: entry.price,
    }))
    // Expensive first, so cheap ticks are drawn on top where they overlap.
    .sort((a, b) => b.price - a.price),
)

const best = computed(() => {
  let found = null
  for (const tick of ticks.value) if (!found || tick.price < found.price) found = tick
  return found
})
const bestLabel = computed(() => (best.value ? splitPrice(best.value.price) : null))
const selected = computed(() => ticks.value.find((tick) => tick.id === props.selectedId) ?? null)

function pick(event) {
  const rect = track.value.getBoundingClientRect()
  const x = ((event.clientX - rect.left) / rect.width) * 100
  let nearest = null
  let distance = Infinity
  for (const tick of ticks.value) {
    const d = Math.abs(tick.x - x) + (tick.tier === 0 ? -0.6 : 0)
    if (d < distance) {
      distance = d
      nearest = tick
    }
  }
  if (nearest && distance < 6) emit('select', nearest.id)
}
</script>

<template>
  <div class="strip">
    <div
      ref="track"
      class="strip-track"
      role="img"
      :aria-label="`Distributori lungo ${Math.round(lengthKm)} km di percorso, colorati per prezzo`"
      @click="pick"
    >
      <span class="strip-line" />
      <span class="strip-end strip-start" />
      <span class="strip-end strip-finish" />
      <span
        v-for="tick in ticks"
        :key="tick.id"
        class="tick"
        :class="`is-${TIERS[tick.tier]}`"
        :style="{ left: `${tick.x}%` }"
      />
      <span v-if="selected" class="tick-selected" :style="{ left: `${selected.x}%` }" />
      <span
        v-if="best"
        class="strip-best"
        :style="{ left: `clamp(24px, ${best.x}%, calc(100% - 24px))` }"
        aria-hidden="true"
        >{{ bestLabel[0] }}<small>{{ bestLabel[1] }}</small></span
      >
    </div>
    <div class="strip-scale" aria-hidden="true">
      <span>0</span><span>{{ Math.round(lengthKm / 2) }}</span
      ><span>{{ Math.round(lengthKm) }} km</span>
    </div>
  </div>
</template>

<style scoped>
.strip {
  padding: 0 20px 8px;
  user-select: none;
}

.strip-track {
  position: relative;
  height: 46px;
  cursor: pointer;
}

.strip-line {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 10px;
  height: 4px;
  border-radius: 2px;
  background: var(--surface-3);
}

.strip-end {
  position: absolute;
  bottom: 7px;
  width: 10px;
  height: 10px;
  margin-left: -5px;
  border-radius: 50%;
}

.strip-start {
  left: 0;
  background: var(--surface);
  box-shadow: inset 0 0 0 3px var(--accent);
}

.strip-finish {
  left: 100%;
  background: var(--accent);
}

.tick {
  position: absolute;
  bottom: 8px;
  width: 4px;
  height: 14px;
  margin-left: -2px;
  border-radius: 2px;
  background: var(--text-3);
  opacity: 0.55;
}

.tick.is-low {
  background: var(--low-text);
  opacity: 0.8;
}

.tick.is-high {
  background: var(--high-text);
  opacity: 0.6;
}

.tick.is-best {
  height: 20px;
  width: 6px;
  margin-left: -3px;
  background: var(--best);
  opacity: 1;
}

.tick-selected {
  position: absolute;
  bottom: 4px;
  width: 14px;
  height: 14px;
  margin-left: -7px;
  border-radius: 50%;
  background: var(--ink);
  box-shadow: 0 0 0 3px var(--surface);
}

.strip-best {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  padding: 1px 6px 0;
  border-radius: 6px;
  font-family: var(--font-numeric);
  font-weight: 700;
  font-size: 14px;
  line-height: 18px;
  color: var(--best-ink);
  background: var(--best);
  pointer-events: none;
  white-space: nowrap;
}

.strip-best small {
  font-size: 0.7em;
  vertical-align: 0.38em;
}

.strip-scale {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
</style>
