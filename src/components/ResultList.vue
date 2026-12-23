<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import StationRow from './StationRow.vue'

const props = defineProps({
  entries: { type: Array, required: true },
  tierOf: { type: Function, required: true },
  mode: { type: String, default: 'area' },
  selectedId: { type: [Number, String], default: null },
  showServed: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
})
defineEmits(['select', 'hover'])

// Rows are cheap but not free: render a page, add more as the end scrolls into view.
const PAGE = 40
const limit = ref(PAGE)
const visible = computed(() => props.entries.slice(0, limit.value))
watch(
  () => props.entries,
  (next, previous) => {
    if (!previous || next[0]?.station.id !== previous[0]?.station.id) limit.value = PAGE
  },
)

const sentinel = ref(null)
let observer = null
watch(sentinel, (element) => {
  observer?.disconnect()
  if (!element) return
  observer = new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting) limit.value += PAGE
    },
    { rootMargin: '400px' },
  )
  observer.observe(element)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <ol v-if="entries.length" class="list" aria-label="Distributori">
    <StationRow
      v-for="entry in visible"
      :key="entry.station.id"
      :entry="entry"
      :tier="tierOf(entry.price)"
      :mode="mode"
      :selected="entry.station.id === selectedId"
      :show-served="showServed"
      @select="$emit('select', $event)"
      @hover="$emit('hover', $event)"
    />
    <li
      v-if="visible.length < entries.length"
      ref="sentinel"
      class="list-more"
      aria-hidden="true"
    />
  </ol>
  <ol v-else-if="loading" class="list" aria-busy="true" aria-label="Caricamento">
    <li v-for="i in 6" :key="i" class="skeleton">
      <span class="sk sk-logo" />
      <span class="sk-lines"><span class="sk sk-title" /><span class="sk sk-meta" /></span>
      <span class="sk sk-price" />
    </li>
  </ol>
  <slot v-else name="empty" />
</template>

<style scoped>
.list {
  margin: 0;
  padding: 0 4px 24px;
}

.list-more {
  list-style: none;
  height: 1px;
}

.skeleton {
  list-style: none;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 68px;
  padding: 0 16px;
}

.sk {
  display: block;
  border-radius: 6px;
  background: linear-gradient(
    90deg,
    var(--surface-2) 30%,
    var(--surface-3) 50%,
    var(--surface-2) 70%
  );
  background-size: 300% 100%;
  animation: shimmer 1.4s ease-in-out infinite;
}

.sk-logo {
  width: 36px;
  height: 36px;
  border-radius: 10px;
}

.sk-lines {
  flex: 1;
  display: grid;
  gap: 7px;
}

.sk-title {
  width: 42%;
  height: 13px;
}

.sk-meta {
  width: 64%;
  height: 11px;
}

.sk-price {
  width: 58px;
  height: 20px;
}

.skeleton:nth-child(2n) .sk-title {
  width: 30%;
}

@keyframes shimmer {
  from {
    background-position: 100% 0;
  }
  to {
    background-position: 0 0;
  }
}
</style>
