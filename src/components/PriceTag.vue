<script setup>
import { computed } from 'vue'
import { splitPrice } from '../lib/format'

const props = defineProps({
  price: { type: Number, default: null },
})

const parts = computed(() => (Number.isFinite(props.price) ? splitPrice(props.price) : null))
const spoken = computed(() =>
  parts.value ? `${parts.value[0]}${parts.value[1]} euro al litro` : 'prezzo non disponibile',
)
</script>

<template>
  <span class="price" :aria-label="spoken">
    <template v-if="parts"
      >{{ parts[0] }}<span class="price-milli" aria-hidden="true">{{ parts[1] }}</span></template
    >
    <span v-else class="price-none" aria-hidden="true">—</span>
  </span>
</template>

<style scoped>
.price {
  font-family: var(--font-numeric);
  font-weight: 700;
  font-variant-numeric: tabular-nums lining-nums;
  letter-spacing: -0.01em;
  white-space: nowrap;
  line-height: 1;
}

/* Italian price boards set the third decimal small and top-aligned. */
.price-milli {
  font-size: 0.68em;
  vertical-align: 0.42em;
  margin-left: 0.04em;
}

.price-none {
  color: var(--text-3);
  font-weight: 600;
}
</style>
