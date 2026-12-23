<script setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { Clock3, Navigation, Phone, Share2, TriangleAlert, X } from '@lucide/vue'
import BrandLogo from './BrandLogo.vue'
import PriceTag from './PriceTag.vue'
import { FUELS, fuelCategory } from '../lib/fuels'
import { formatAge, formatDateTime, formatKm } from '../lib/format'
import { checkPin } from '../lib/pinCheck'
import { stationDetail } from '../lib/stations'

const props = defineProps({
  station: { type: Object, required: true },
  entry: { type: Object, default: null },
  fuel: { type: String, required: true },
  mode: { type: String, default: 'area' },
  trip: { type: Object, default: null }, // { from, to, via } in route mode
})
const emit = defineEmits(['close', 'toast'])

const detail = shallowRef(null)
const loading = ref(false)
/** Verdict on the registry pin, checked against the registry's own address. */
const verdict = shallowRef(null)
// Already moved to its address by the app (props.station carries the verdict), or found wrong here.
const relocated = computed(() => props.station.moved ?? null)
const moved = computed(() => (!relocated.value && verdict.value?.moved ? verdict.value : null))
let controller = null

async function load(id) {
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  detail.value = null
  verdict.value = null
  loading.value = true
  try {
    detail.value = await stationDetail(id, { signal })
  } catch {
    // The list data is enough to act on; extra details are a bonus.
  } finally {
    if (!signal.aborted) loading.value = false
  }
  if (!detail.value?.address || signal.aborted || props.station.moved) return
  try {
    verdict.value = await checkPin(props.station, detail.value.address, { signal })
  } catch {
    // Unverified is the normal case: keep the pin.
  }
}
watch(() => props.station.id, load, { immediate: true })
onBeforeUnmount(() => controller?.abort())

const order = new Map(FUELS.map((fuel, index) => [fuel.id, index]))

const rows = computed(() => {
  const fuels = detail.value?.fuels?.length ? detail.value.fuels : props.station.fuels
  const byName = new Map()
  for (const fuel of fuels) {
    const category = fuelCategory(fuel.id, fuel.name)
    const row = byName.get(fuel.name) ?? { name: fuel.name, category, self: null, servito: null }
    const key = fuel.self ? 'self' : 'servito'
    if (row[key] === null || fuel.price < row[key]) row[key] = fuel.price
    byName.set(fuel.name, row)
  }
  return [...byName.values()].sort((a, b) => {
    const pa = a.category === props.fuel ? -1 : order.get(a.category)
    const pb = b.category === props.fuel ? -1 : order.get(b.category)
    return pa - pb || a.name.localeCompare(b.name, 'it')
  })
})

const updated = computed(() => detail.value?.updated || props.station.updated)
const coords = computed(() => `${props.station.lat},${props.station.lng}`)
// Where to send the driver: the pin, unless it is known to be wrong; then the address itself
// (Google geocodes it best) or, for a house-number match, the point found for it.
const target = computed(() => {
  if (!moved.value) return coords.value
  return moved.value.exact ? `${moved.value.lat},${moved.value.lng}` : detail.value.address
})
const point = (place) => `${place.lat},${place.lng}`

const directionsUrl = computed(() => {
  const params = new URLSearchParams({ api: '1', travelmode: 'driving' })
  if (props.mode === 'route' && props.trip?.from && props.trip?.to) {
    // Keep the trip, stop at the station: Google Maps takes it from here.
    if (!props.trip.from.isMe) params.set('origin', point(props.trip.from))
    params.set('destination', point(props.trip.to))
    params.set('waypoints', [target.value, ...props.trip.via.map(point)].join('|'))
  } else {
    params.set('destination', target.value)
  }
  return `https://www.google.com/maps/dir/?${params}`
})

const title = computed(() =>
  [props.station.brand, props.station.name || detail.value?.address].filter(Boolean).join(' · '),
)

async function share() {
  const label = title.value
  const url = `${location.origin}/?s=${props.station.id}&at=${props.station.lat.toFixed(5)},${props.station.lng.toFixed(5)}`
  try {
    if (navigator.share) {
      await navigator.share({ title: label, text: label, url })
    } else {
      await navigator.clipboard.writeText(url)
      emit('toast', 'Link copiato')
    }
  } catch (error) {
    if (error?.name !== 'AbortError') emit('toast', 'Impossibile condividere')
  }
}
</script>

<template>
  <article class="detail" :aria-label="title">
    <header class="detail-head">
      <BrandLogo :brand-key="station.brandKey" :label="station.brand" :size="48" />
      <div class="detail-titles">
        <h2 class="detail-brand">{{ station.brand }}</h2>
        <p v-if="station.name" class="detail-name">{{ station.name }}</p>
      </div>
      <button type="button" class="detail-close" aria-label="Chiudi" @click="emit('close')">
        <X :size="20" />
      </button>
    </header>

    <p class="detail-where">
      <span v-if="detail?.address">{{ detail.address }}</span>
      <span v-else-if="loading" class="detail-skel" aria-hidden="true" />
      <template v-if="!moved">
        <span v-if="mode === 'route' && entry" class="detail-trip">
          <span class="km-tag">km {{ Math.round(entry.along) }}</span>
          {{ entry.off < 0.15 ? 'sul percorso' : `${formatKm(entry.off)} dal percorso` }}
        </span>
        <span v-else-if="entry?.km != null" class="detail-trip">{{ formatKm(entry.km) }}</span>
      </template>
    </p>
    <p v-if="relocated" class="detail-moved">
      <TriangleAlert :size="16" aria-hidden="true" />
      <span
        >Posizione corretta in base all'indirizzo: nel registro era a
        {{ formatKm(relocated.km) }}.</span
      >
    </p>
    <p v-else-if="moved" class="detail-moved">
      <TriangleAlert :size="16" aria-hidden="true" />
      <span
        >Sulla mappa è a {{ formatKm(moved.km) }} dall'indirizzo: le indicazioni usano
        l'indirizzo.</span
      >
    </p>

    <div class="detail-actions">
      <a class="btn btn-primary" :href="directionsUrl" target="_blank" rel="noopener">
        <Navigation :size="18" aria-hidden="true" />
        {{ mode === 'route' ? 'Naviga con sosta qui' : 'Indicazioni' }}
      </a>
      <button type="button" class="btn btn-icon" aria-label="Condividi" @click="share">
        <Share2 :size="18" />
      </button>
    </div>

    <table class="prices">
      <thead>
        <tr>
          <th scope="col"><span class="visually-hidden">Carburante</span></th>
          <th scope="col">Self</th>
          <th scope="col">Servito</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.name" :class="{ 'is-current': row.category === fuel }">
          <th scope="row">{{ row.name }}</th>
          <td><PriceTag :price="row.self" /></td>
          <td><PriceTag :price="row.servito" /></td>
        </tr>
      </tbody>
    </table>
    <p class="detail-updated">
      <Clock3 :size="15" aria-hidden="true" />
      <span
        >Aggiornato {{ formatAge(updated) }}
        <span class="detail-date">· {{ formatDateTime(updated) }}</span></span
      >
    </p>

    <section v-if="detail?.services?.length" class="detail-section">
      <h3>Servizi</h3>
      <ul class="tags">
        <li v-for="service in detail.services" :key="service">{{ service }}</li>
      </ul>
    </section>

    <section v-if="detail?.hours" class="detail-section">
      <h3>Orari</h3>
      <dl class="hours">
        <template v-for="row in detail.hours" :key="row.day">
          <dt>{{ row.day }}</dt>
          <dd>{{ row.text }}</dd>
        </template>
      </dl>
    </section>

    <a v-if="detail?.phone" class="detail-phone" :href="`tel:${detail.phone.replace(/\s+/g, '')}`">
      <Phone :size="16" aria-hidden="true" />{{ detail.phone }}
    </a>
  </article>
</template>

<style scoped>
.detail {
  padding: 4px 20px 28px;
}

.detail-head {
  display: flex;
  align-items: center;
  gap: 14px;
}

.detail-titles {
  flex: 1;
  min-width: 0;
}

.detail-brand {
  margin: 0;
  font-family: var(--font-numeric);
  font-weight: 700;
  font-size: 24px;
  line-height: 1.1;
  letter-spacing: -0.01em;
}

.detail-name {
  margin: 2px 0 0;
  color: var(--text-2);
  font-size: 15px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.detail-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  margin-right: -8px;
  border-radius: 50%;
  color: var(--text-2);
  background: var(--surface-2);
}

.detail-close:hover {
  color: var(--text);
  background: var(--surface-3);
}

.detail-where {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin: 12px 0 0;
  min-height: 20px;
  font-size: 14px;
  color: var(--text-2);
}

.detail-skel {
  display: inline-block;
  width: 60%;
  height: 12px;
  border-radius: 6px;
  background: var(--surface-2);
}

.detail-moved {
  display: flex;
  gap: 8px;
  margin: 10px 0 0;
  padding: 8px 10px;
  border-radius: var(--radius-s);
  background: var(--warn-soft);
  color: var(--warn-text);
  font-size: 13.5px;
  line-height: 1.35;
}

.detail-moved svg {
  flex: none;
  margin-top: 1px;
}

.detail-trip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-2);
}

.km-tag {
  padding: 1px 6px 0;
  border-radius: 5px;
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 12.5px;
  color: var(--text);
  box-shadow: inset 0 0 0 1px var(--line-strong);
}

.detail-actions {
  display: flex;
  gap: 8px;
  margin: 16px 0 18px;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 44px;
  padding: 0 16px;
  border-radius: 999px;
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 16px;
  text-decoration: none;
  color: var(--text);
  background: var(--surface-2);
  box-shadow: inset 0 0 0 1px var(--line);
  transition:
    background-color 0.14s var(--ease-out),
    transform 0.14s var(--ease-out);
}

.btn:hover {
  background: var(--surface-3);
}

.btn:active {
  transform: scale(0.97);
}

.btn-primary {
  flex: 1;
  color: var(--accent-ink);
  background: var(--accent);
  box-shadow: none;
}

.btn-primary:hover {
  background: color-mix(in srgb, var(--accent) 88%, var(--text));
}

.btn-icon {
  width: 44px;
  padding: 0;
}

.prices {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

.prices thead th {
  padding: 0 4px 6px;
  font-size: 12px;
  font-weight: 500;
  text-align: right;
  color: var(--text-3);
  letter-spacing: 0.02em;
}

.prices tbody th {
  padding: 9px 4px;
  font-weight: 500;
  text-align: left;
  font-size: 15px;
}

.prices td {
  padding: 9px 4px;
  text-align: right;
  font-size: 19px;
  width: 76px;
}

.prices tbody tr + tr {
  box-shadow: inset 0 1px 0 var(--line);
}

.prices tr.is-current th,
.prices tr.is-current td {
  background: var(--surface-2);
}

.prices tr.is-current th {
  border-radius: 8px 0 0 8px;
  font-weight: 600;
  padding-left: 10px;
}

.prices tr.is-current td:last-child {
  border-radius: 0 8px 8px 0;
  padding-right: 10px;
}

.detail-updated {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--text-3);
}

.detail-date {
  white-space: nowrap;
}

.detail-section {
  margin-top: 22px;
}

.detail-section h3 {
  margin: 0 0 8px;
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 15px;
  color: var(--text-2);
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.tags li {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 13px;
  background: var(--surface-2);
  color: var(--text-2);
}

.hours {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 16px;
  margin: 0;
  font-size: 14px;
}

.hours dt {
  color: var(--text-3);
}

.hours dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}

.detail-phone {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 20px;
  font-size: 15px;
}
</style>
