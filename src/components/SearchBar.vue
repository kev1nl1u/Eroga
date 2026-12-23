<script setup>
import { Route, Search } from '@lucide/vue'
import PlaceInput from './PlaceInput.vue'

defineProps({
  place: { type: Object, default: null },
  near: { type: Object, default: null },
})
const emit = defineEmits(['update:place', 'locate', 'link', 'route'])
</script>

<template>
  <div class="bar">
    <PlaceInput
      :model-value="place"
      placeholder="Cerca città, via o luogo"
      label="Cerca un luogo"
      :near="near"
      offer-me
      @update:model-value="emit('update:place', $event)"
      @me="emit('locate')"
      @link="emit('link', $event)"
    >
      <template #icon>
        <Search class="bar-icon" :size="20" aria-hidden="true" />
      </template>
    </PlaceInput>
    <button type="button" class="bar-route" @click="emit('route')">
      <Route :size="20" aria-hidden="true" />
      <span>Percorso</span>
    </button>
  </div>
</template>

<style scoped>
.bar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 52px;
  padding: 0 6px 0 16px;
  border-radius: var(--radius-l);
  background: var(--surface);
  box-shadow: var(--shadow-float);
}

.bar:focus-within {
  box-shadow:
    var(--shadow-float),
    0 0 0 2px var(--accent);
}

.bar-icon {
  color: var(--text-3);
}

.bar-route {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 14px 0 12px;
  border-radius: 999px;
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 15px;
  color: var(--accent-text);
  background: var(--accent-soft);
  transition:
    background-color 0.14s var(--ease-out),
    scale 0.12s var(--ease-out);
}

@media (hover: hover) {
  .bar-route:hover {
    background: color-mix(in srgb, var(--accent-soft) 80%, var(--accent));
  }
}

.bar-route:active {
  scale: 0.97;
}

@media (max-width: 380px) {
  .bar-route span {
    display: none;
  }
  .bar-route {
    width: 40px;
    padding: 0;
    justify-content: center;
  }
}
</style>
