import { computed, onScopeDispose, ref, watchEffect } from 'vue'

const THEME_COLOR = { light: '#f3f5f7', dark: '#0d1013' }

/** Resolved theme: the user's explicit choice, otherwise the system's. */
export function useTheme(prefs) {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const systemDark = ref(media.matches)
  const sync = (event) => (systemDark.value = event.matches)
  media.addEventListener('change', sync)
  onScopeDispose(() => media.removeEventListener('change', sync))

  const dark = computed(() => (prefs.theme === 'auto' ? systemDark.value : prefs.theme === 'dark'))

  watchEffect(() => {
    const name = dark.value ? 'dark' : 'light'
    document.documentElement.dataset.theme = name
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[name])
  })

  function toggle() {
    // Explicit choice; going back to "follow the system" happens when it matches the system again.
    const next = dark.value ? 'light' : 'dark'
    prefs.theme = (next === 'dark') === systemDark.value ? 'auto' : next
  }

  return { dark, toggle }
}
