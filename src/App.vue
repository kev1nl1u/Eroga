<script setup>
import { onMounted, ref } from 'vue'
import { RouterView } from 'vue-router'

const showDemoPopup = ref(false)

function closeDemoPopup() {
  showDemoPopup.value = false
}

onMounted(() => {
  showDemoPopup.value = true
  setTimeout(() => {
    showDemoPopup.value = false
  }, 7000)
})
</script>

<template>
  <transition name="demo-popup-fade">
    <aside v-if="showDemoPopup" class="demo-popup" role="status" aria-live="polite">
      <p>Questa applicazione e in versione demo. Contattami su Instagram <a href="https://www.instagram.com/kev1nl1u/" target="_blank" rel="noopener noreferrer">@kev1nl1u</a> per informazioni o suggerimenti.</p>
      <button type="button" @click="closeDemoPopup">Chiudi</button>
    </aside>
  </transition>
  <RouterView />
</template>

<style scoped>
.demo-popup {
  font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
  position: fixed;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 3000;
  width: min(92vw, 460px);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid #e6a40f;
  background: #fff5d4;
  color: #4a3510;
  box-shadow: 0 8px 18px rgb(0 0 0 / 0.14);
}

.demo-popup p {
  margin: 0;
  font-size: 0.94rem;
  font-weight: 600;
}

.demo-popup a {
  color: #c18a0d;
  font-weight: 700;
  text-decoration: none;
}

.demo-popup button {
  border: 1px solid #c18a0d;
  background: #fff;
  color: #664500;
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 0.85rem;
  font-weight: 700;
  cursor: pointer;
}

.demo-popup-fade-enter-active,
.demo-popup-fade-leave-active {
  transition: opacity 0.22s ease, transform 0.22s ease;
}

.demo-popup-fade-enter-from,
.demo-popup-fade-leave-to {
  opacity: 0;
  transform: translate(-50%, -8px);
}
</style>
