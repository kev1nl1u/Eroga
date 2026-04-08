<script setup>
const props = defineProps({
  lat: {
    type: Number,
    required: true,
  },
  lng: {
    type: Number,
    required: true,
  },
  title: {
    type: String,
    default: 'Ottieni indicazioni stradali',
  },
})
</script>

<template>
  <a
    :href="`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`"
    target="_blank"
    rel="noopener noreferrer"
    class="maps-quick-btn"
    @click.stop
    :title="title"
  >
    <span class="material-symbols-rounded">directions_car</span>
  </a>
</template>
