<script setup>
import { formatDuration, formatKm } from '../lib/format'

defineProps({
  routes: { type: Array, required: true },
  active: { type: Number, required: true },
})
const emit = defineEmits(['select'])
</script>

<template>
  <div class="options" role="radiogroup" aria-label="Percorsi alternativi">
    <button
      v-for="(route, index) in routes"
      :key="route.id"
      type="button"
      role="radio"
      class="option"
      :aria-checked="index === active"
      @click="emit('select', index)"
    >
      <span class="option-time">{{ formatDuration(route.minutes) }}</span>
      <span class="option-meta">
        {{ formatKm(route.km) }}<template v-if="route.toll === false"> · senza pedaggi</template
        ><template v-else-if="route.toll"> · pedaggi</template>
      </span>
    </button>
  </div>
</template>

<style scoped>
.options {
  display: flex;
  gap: 8px;
  padding: 2px 16px 10px;
  overflow-x: auto;
  scrollbar-width: none;
  touch-action: pan-x;
}

.options::-webkit-scrollbar {
  display: none;
}

.option {
  flex: none;
  display: grid;
  justify-items: start;
  gap: 1px;
  padding: 7px 14px 8px;
  border-radius: var(--radius-m);
  background: var(--surface);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  text-align: left;
  transition:
    background-color 0.14s var(--ease-out),
    box-shadow 0.14s var(--ease-out);
}

.option:hover {
  background: var(--surface-2);
}

.option[aria-checked='true'] {
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 2px var(--accent);
}

.option-time {
  font-family: var(--font-numeric);
  font-weight: 700;
  font-size: 17px;
  line-height: 1.1;
}

.option-meta {
  font-size: 13px;
  color: var(--text-2);
  white-space: nowrap;
}
</style>
