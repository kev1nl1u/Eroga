<script setup>
const props = defineProps({
  dark: {
    type: Boolean,
    required: true,
  },
  titleDark: {
    type: String,
    default: 'Passa al tema chiaro',
  },
  titleLight: {
    type: String,
    default: 'Passa al tema scuro',
  },
})

const emit = defineEmits(['toggle'])
</script>

<template>
  <button
    class="theme-toggle icon-btn ghost"
    :title="dark ? titleDark : titleLight"
    @click="emit('toggle')"
  >
    <span class="material-symbols-rounded theme-toggle-icon" aria-hidden="true">
      {{ dark ? 'light_mode' : 'dark_mode' }}
    </span>
  </button>
</template>
