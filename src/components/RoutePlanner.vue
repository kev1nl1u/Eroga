<script setup>
import { computed, ref } from 'vue'
import { ArrowLeft, ArrowUpDown, X } from '@lucide/vue'
import PlaceInput from './PlaceInput.vue'
import { DETOURS } from '../composables/usePrefs'

const props = defineProps({
  from: { type: Object, default: null },
  to: { type: Object, default: null },
  via: { type: Array, default: () => [] },
  near: { type: Object, default: null },
  detour: { type: Number, required: true },
  collapsed: { type: Boolean, default: false },
  hint: { type: String, default: '' },
})
const emit = defineEmits([
  'update:from',
  'update:to',
  'update:detour',
  'from-me',
  'link',
  'swap',
  'exit',
  'expand',
  'clear-via',
])

const fromInput = ref(null)
const toInput = ref(null)
defineExpose({
  focus(which) {
    ;(which === 'to' ? toInput : fromInput).value?.focus()
  },
})

const summary = computed(
  () => [props.from?.title, props.to?.title].filter(Boolean).join(' → ') || 'Percorso',
)
</script>

<template>
  <div class="planner" :class="{ 'is-collapsed': collapsed }">
    <div class="planner-top">
      <button
        type="button"
        class="planner-back"
        aria-label="Torna alla ricerca in zona"
        @click="emit('exit')"
      >
        <ArrowLeft :size="20" />
      </button>

      <button v-if="collapsed" type="button" class="planner-summary" @click="emit('expand')">
        <span class="planner-summary-text">{{ summary }}</span>
        <span class="planner-summary-detour">±{{ detour }} km</span>
      </button>

      <template v-else>
        <div class="planner-fields">
          <PlaceInput
            ref="fromInput"
            :model-value="from"
            placeholder="Partenza"
            label="Partenza"
            :near="near"
            offer-me
            @update:model-value="emit('update:from', $event)"
            @me="emit('from-me')"
            @link="emit('link', $event)"
          >
            <template #icon><span class="pin pin-from" aria-hidden="true" /></template>
          </PlaceInput>
          <PlaceInput
            ref="toInput"
            :model-value="to"
            placeholder="Destinazione"
            label="Destinazione"
            :near="near"
            :hint="hint"
            @update:model-value="emit('update:to', $event)"
            @link="emit('link', $event)"
          >
            <template #icon><span class="pin pin-to" aria-hidden="true" /></template>
          </PlaceInput>
        </div>
        <button
          type="button"
          class="planner-swap"
          aria-label="Inverti partenza e destinazione"
          :disabled="!from && !to"
          @click="emit('swap')"
        >
          <ArrowUpDown :size="20" />
        </button>
      </template>
    </div>

    <template v-if="!collapsed">
      <p v-if="via.length" class="planner-via">
        <span>Via {{ via.map((stop) => stop.title).join(', ') }}</span>
        <button type="button" aria-label="Togli le tappe intermedie" @click="emit('clear-via')">
          <X :size="16" />
        </button>
      </p>
      <div class="planner-detour" role="radiogroup" aria-label="Deviazione massima dal percorso">
        <span class="planner-detour-label" aria-hidden="true">Deviazione</span>
        <button
          v-for="km in DETOURS"
          :key="km"
          type="button"
          role="radio"
          :aria-checked="detour === km"
          :aria-label="`${km} chilometri`"
          @click="emit('update:detour', km)"
        >
          {{ km }} km
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.planner {
  position: relative;
  border-radius: var(--radius-l);
  background: var(--surface);
  box-shadow: var(--shadow-float);
  padding: 6px 6px 10px;
}

.planner.is-collapsed {
  padding-bottom: 6px;
}

.planner-top {
  display: flex;
  align-items: flex-start;
  gap: 2px;
}

.planner-back,
.planner-swap {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: var(--text-2);
}

.planner-swap {
  align-self: center;
}

.planner-back:hover,
.planner-swap:hover:not(:disabled) {
  color: var(--text);
  background: var(--surface-2);
}

.planner-swap:disabled {
  opacity: 0.4;
}

.planner-fields {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 6px;
  padding: 2px 0;
}

/* Two separate fields, each its own box: the one being typed in gets a full ring. */
.planner-fields > .place {
  padding: 0 4px 0 12px;
  border-radius: var(--radius-m);
  background: var(--surface-2);
  transition:
    background-color 0.14s var(--ease-out),
    box-shadow 0.14s var(--ease-out);
}

.planner-fields > .place:focus-within {
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--accent);
}

.planner-fields :deep(.place-input) {
  height: 42px;
}

.pin {
  flex: none;
  width: 12px;
  height: 12px;
  margin: 0 2px;
  border-radius: 50%;
}

.pin-from {
  box-shadow: inset 0 0 0 3px var(--accent);
}

.pin-to {
  background: var(--accent);
}

.planner-summary {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 44px;
  padding: 0 10px 0 4px;
  text-align: left;
}

.planner-summary-text {
  flex: 1;
  min-width: 0;
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 16px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.planner-summary-detour {
  flex: none;
  font-size: 13px;
  color: var(--text-3);
}

.planner-via {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 2px 8px 6px 48px;
  font-size: 13px;
  color: var(--text-2);
}

.planner-via span {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.planner-via button {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  color: var(--text-3);
}

.planner-detour {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 4px 6px 0 48px;
}

.planner-detour-label {
  margin-right: auto;
  font-size: 13px;
  color: var(--text-3);
}

.planner-detour button {
  height: 32px;
  padding: 0 10px;
  border-radius: 999px;
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 14px;
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
  transition:
    background-color 0.14s var(--ease-out),
    color 0.14s var(--ease-out);
}

.planner-detour button:hover {
  background: var(--surface-2);
}

.planner-detour button[aria-checked='true'] {
  background: var(--ink);
  color: var(--ink-text);
}
</style>
