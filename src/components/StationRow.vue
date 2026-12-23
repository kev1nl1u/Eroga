<script setup>
import { computed } from 'vue'
import BrandLogo from './BrandLogo.vue'
import PriceTag from './PriceTag.vue'
import { formatAge, formatKm } from '../lib/format'

const props = defineProps({
  entry: { type: Object, required: true },
  tier: { type: Number, default: 2 },
  mode: { type: String, default: 'area' },
  selected: { type: Boolean, default: false },
  showServed: { type: Boolean, default: false },
})
defineEmits(['select', 'hover'])

const STALE_MS = 3 * 24 * 60 * 60 * 1000
const station = computed(() => props.entry.station)
const stale = computed(() => Date.now() - station.value.updated > STALE_MS)
const tierClass = computed(() => ['is-best', 'is-low', 'is-mid', 'is-high'][props.tier] ?? 'is-mid')
</script>

<template>
  <li class="row-item">
    <button
      type="button"
      class="row"
      :class="[tierClass, { 'is-selected': selected }]"
      :aria-current="selected ? 'true' : undefined"
      @click="$emit('select', station.id)"
      @mouseenter="$emit('hover', station.id)"
      @mouseleave="$emit('hover', null)"
      @focus="$emit('hover', station.id)"
      @blur="$emit('hover', null)"
    >
      <BrandLogo :brand-key="station.brandKey" :label="station.brand" />
      <span class="row-main">
        <span class="row-title">{{ station.brand }}</span>
        <span class="row-meta">
          <span v-if="mode === 'route'" class="km-tag">km {{ Math.round(entry.along) }}</span>
          <span class="row-name">{{ station.name }}</span>
        </span>
      </span>
      <span class="row-side">
        <PriceTag class="row-price" :price="entry.price" />
        <span class="row-note">
          <template v-if="mode === 'route'">{{
            entry.off < 0.15 ? 'sul percorso' : `+${formatKm(entry.off)}`
          }}</template>
          <template v-else-if="entry.km !== null">{{ formatKm(entry.km) }}</template>
        </span>
        <span v-if="showServed && entry.served" class="row-flag">servito</span>
        <span
          v-else-if="stale"
          class="row-flag is-stale"
          :title="`Prezzo comunicato ${formatAge(station.updated)}`"
          >{{ formatAge(station.updated) }}</span
        >
      </span>
    </button>
  </li>
</template>

<style scoped>
.row-item {
  list-style: none;
  content-visibility: auto;
  contain-intrinsic-size: auto 68px;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 68px;
  padding: 10px 16px;
  text-align: left;
  border-radius: var(--radius-m);
  transition: background-color 0.14s var(--ease-out);
}

@media (hover: hover) {
  .row:hover {
    background: var(--surface-2);
  }
}

.row:active {
  background: var(--surface-2);
}

.row.is-selected {
  background: var(--accent-soft);
}

.row-main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}

.row-title {
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 17px;
  line-height: 1.15;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13.5px;
  color: var(--text-2);
}

.row-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Kilometre marker, like the stones along Italian roads. */
.km-tag {
  flex: none;
  padding: 1px 6px 0;
  border-radius: 5px;
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--text);
  background: var(--surface);
  box-shadow: inset 0 0 0 1px var(--line-strong);
}

.row-side {
  flex: none;
  display: grid;
  justify-items: end;
  gap: 3px;
  min-width: 64px;
}

.row-price {
  font-size: 23px;
}

.is-best .row-price {
  color: var(--best-ink);
  background: var(--best);
  padding: 3px 7px 2px;
  margin: -3px -7px -2px 0;
  border-radius: 8px;
}

.is-low .row-price {
  color: var(--low-text);
}

.is-high .row-price {
  color: var(--high-text);
}

.row-note {
  font-size: 13px;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.row-flag {
  font-size: 12px;
  line-height: 1.2;
  padding: 1px 6px;
  border-radius: 5px;
  color: var(--text-2);
  background: var(--surface-2);
}

.row-flag.is-stale {
  color: var(--warn-text);
  background: var(--warn-soft);
}
</style>
