<script setup>
import { computed, ref, watch } from 'vue'
import { brandInitials, brandLogoUrl } from '../lib/brands'

const props = defineProps({
  brandKey: { type: String, default: '' },
  label: { type: String, default: '' },
  size: { type: Number, default: 36 },
})

const failed = ref(false)
watch(
  () => props.brandKey,
  () => (failed.value = false),
)
const src = computed(() => (failed.value ? '' : brandLogoUrl(props.brandKey)))
</script>

<template>
  <span class="logo" :style="{ '--size': `${size}px` }" aria-hidden="true">
    <img
      v-if="src"
      :src="src"
      alt=""
      :width="size"
      :height="size"
      loading="lazy"
      decoding="async"
      @error="failed = true"
    />
    <span v-else class="logo-initials">{{ brandInitials(label) }}</span>
  </span>
</template>

<style scoped>
.logo {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size);
  height: var(--size);
  border-radius: calc(var(--size) * 0.28);
  background: #fff;
  box-shadow: inset 0 0 0 1px var(--line);
  overflow: hidden;
}

.logo img {
  width: 78%;
  height: 78%;
  object-fit: contain;
}

.logo-initials {
  font-family: var(--font-numeric);
  font-weight: 700;
  font-size: calc(var(--size) * 0.36);
  letter-spacing: 0.02em;
  color: var(--text-2);
}

[data-theme='dark'] .logo-initials {
  color: #4a535c;
}
</style>
