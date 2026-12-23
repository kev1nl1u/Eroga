<script setup>
import { useId } from 'vue'
import { FUELS } from '../lib/fuels'

// Native radios, visually chips: arrow keys, grouping and form semantics come for free, and the
// chips can wrap as siblings of the service toggle on wide screens.

defineProps({
  fuel: { type: String, required: true },
  service: { type: String, required: true },
})
const emit = defineEmits(['update:fuel', 'update:service'])
const id = useId()
const SERVICES = [
  { id: 'self', label: 'Self' },
  { id: 'servito', label: 'Servito' },
]
</script>

<template>
  <div class="fuelbar">
    <div class="service">
      <label v-for="option in SERVICES" :key="option.id" class="service-option">
        <input
          class="visually-hidden"
          type="radio"
          :name="`${id}-service`"
          :value="option.id"
          :checked="service === option.id"
          :aria-label="option.id === 'self' ? 'Self service' : 'Servito'"
          @change="emit('update:service', option.id)"
        />
        {{ option.label }}
      </label>
    </div>
    <label v-for="item in FUELS" :key="item.id" class="chip" :title="item.title">
      <input
        class="visually-hidden"
        type="radio"
        :name="`${id}-fuel`"
        :value="item.id"
        :checked="fuel === item.id"
        @change="emit('update:fuel', item.id)"
      />
      {{ item.label }}
    </label>
  </div>
</template>

<style scoped>
.fuelbar {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
  /* Room for focus rings and shadows; the negative margin keeps the row aligned. */
  padding: 4px;
  margin: -4px;
  mask-image: linear-gradient(90deg, #000 calc(100% - 24px), transparent);
}

.fuelbar::-webkit-scrollbar {
  display: none;
}

.service {
  flex: none;
  display: flex;
  margin-right: 2px;
  padding: 3px;
  border-radius: 999px;
  background: var(--surface-2);
  box-shadow: inset 0 0 0 1px var(--line);
}

.service-option {
  display: grid;
  place-items: center;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 14px;
  color: var(--text-2);
  cursor: pointer;
  user-select: none;
  transition:
    background-color 0.16s var(--ease-out),
    color 0.16s var(--ease-out);
}

.service-option:has(:checked) {
  background: var(--surface);
  color: var(--text);
  box-shadow: 0 1px 2px rgb(16 24 32 / 0.16);
}

[data-theme='dark'] .service-option:has(:checked) {
  background: var(--surface-3);
}

.chip {
  flex: none;
  display: grid;
  place-items: center;
  height: 36px;
  padding: 0 14px;
  border-radius: 999px;
  background: var(--surface);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 15px;
  color: var(--text);
  cursor: pointer;
  user-select: none;
  transition:
    background-color 0.16s var(--ease-out),
    color 0.16s var(--ease-out),
    box-shadow 0.16s var(--ease-out),
    scale 0.12s var(--ease-out);
}

@media (hover: hover) {
  .chip:hover {
    background: var(--surface-2);
  }
}

.chip:active {
  scale: 0.97;
}

.chip:has(:checked) {
  background: var(--ink);
  color: var(--ink-text);
  box-shadow: none;
}

.chip:has(:focus-visible),
.service-option:has(:focus-visible) {
  box-shadow: var(--focus-ring);
}

/* With a pointer there is no swipe: on wide screens every fuel stays in view. */
@media (min-width: 768px) {
  .fuelbar {
    flex-wrap: wrap;
    row-gap: 8px;
    overflow: visible;
    mask-image: none;
  }
}
</style>
