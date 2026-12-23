import { ref, shallowRef } from 'vue'

const position = shallowRef(null)
const locating = ref(false)
const permission = ref('prompt')

if (navigator.permissions?.query) {
  navigator.permissions
    .query({ name: 'geolocation' })
    .then((status) => {
      permission.value = status.state
      status.addEventListener('change', () => (permission.value = status.state))
    })
    .catch(() => {})
}

const MESSAGES = {
  1: 'Posizione non autorizzata: abilitala nelle impostazioni del browser',
  2: 'Posizione non disponibile',
  3: 'Posizione non trovata in tempo, riprova',
}

/** Last known position, shared by both modes. `locate()` resolves with a fresh fix or throws. */
export function useGeolocation() {
  function locate() {
    if (!navigator.geolocation) {
      return Promise.reject(new Error('Questo browser non fornisce la posizione'))
    }
    locating.value = true
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          locating.value = false
          position.value = {
            lat: coords.latitude,
            lng: coords.longitude,
            accuracy: coords.accuracy,
          }
          resolve(position.value)
        },
        (error) => {
          locating.value = false
          // Not every browser reports the change through the Permissions API.
          if (error.code === 1) permission.value = 'denied'
          reject(new Error(MESSAGES[error.code] ?? MESSAGES[2]))
        },
        { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
      )
    })
  }

  return { position, locating, permission, locate }
}
