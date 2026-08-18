<script setup>
import { computed } from 'vue'

const props = defineProps({
  state: { type: Object, required: true },
  stacked: { type: Boolean, default: false },
})

const emit = defineEmits(['cycle'])

const priceLabel = computed(() => {
  if (props.state.price === null || props.state.price === undefined) return ''
  return Number(props.state.price).toLocaleString('it-IT', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  })
})
</script>

<template>
  <button
    type="button"
    class="fab-fuel"
    :class="{ 'is-stacked': stacked, 'is-active': state.name !== '' }"
    :title="
      state.name
        ? `Carburante: ${state.label}${priceLabel ? ` — da € ${priceLabel}` : ''} (tocca per cambiare)`
        : 'Tutti i carburanti (tocca per cambiare)'
    "
    :aria-label="`Carburante mostrato: ${state.label}. Tocca per cambiare.`"
    @click="emit('cycle')"
  >
    <span v-if="state.name" class="fab-fuel-copy">
      <span class="fab-fuel-label">{{ state.label }}</span>
      <span v-if="priceLabel" class="fab-fuel-price">{{ priceLabel }}</span>
      <span v-else class="fab-fuel-price fab-fuel-price-empty">n/d</span>
    </span>
    <span v-else class="fab-fuel-copy">
      <span class="material-symbols-rounded fab-fuel-icon" aria-hidden="true"
        >local_gas_station</span
      >
      <span class="fab-fuel-label">Tutti</span>
    </span>
  </button>
</template>

<style scoped>
.fab-fuel {
  position: absolute;
  bottom: 30px;
  right: 24px;
  z-index: 1000;
  width: 62px;
  height: 62px;
  border-radius: 50%;
  background: var(--panel-bg);
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  border: 1px solid var(--border-color);
  cursor: pointer;
  padding: 0;
  font-family: inherit;
  -webkit-tap-highlight-color: transparent;
  user-select: none;
  -webkit-user-select: none;
  touch-action: manipulation;
  outline: none;
  transition:
    transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    background-color 0.2s,
    border-color 0.2s,
    color 0.2s;
}

.fab-fuel.is-stacked {
  bottom: 100px;
}

.fab-fuel.is-active {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}

.fab-fuel:hover {
  transform: scale(1.05);
}

.fab-fuel:active {
  transform: scale(0.96);
}

.fab-fuel:focus-visible {
  outline: 2px solid var(--primary-light);
  outline-offset: 2px;
}

.fab-fuel-copy {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  max-width: 100%;
  padding: 0 4px;
  line-height: 1.05;
}

.fab-fuel-label {
  font-size: 0.6rem;
  font-weight: 600;
  letter-spacing: 0.01em;
  max-width: 54px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fab-fuel-price {
  font-size: 0.74rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.fab-fuel-price-empty {
  font-size: 0.62rem;
  font-weight: 500;
  opacity: 0.7;
}

.fab-fuel-icon {
  font-size: 22px;
  color: var(--primary);
  font-variation-settings:
    'FILL' 1,
    'wght' 500,
    'GRAD' 0,
    'opsz' 24;
}

@media (max-width: 960px) {
  .fab-fuel {
    bottom: 84px;
    right: 16px;
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.2);
  }

  .fab-fuel.is-stacked {
    bottom: 148px;
  }
}
</style>
