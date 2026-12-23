<script setup>
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { Clock, LoaderCircle, LocateFixed, MapPin, X } from '@lucide/vue'
import { searchPlaces } from '../lib/geocode'
import { isGoogleMapsLink, extractUrl } from '../lib/gmapsLink'
import { usePrefs } from '../composables/usePrefs'

const props = defineProps({
  modelValue: { type: Object, default: null },
  placeholder: { type: String, required: true },
  label: { type: String, required: true },
  near: { type: Object, default: null },
  offerMe: { type: Boolean, default: false },
  /** Shown under the suggestions while the field is empty. */
  hint: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue', 'me', 'link', 'focus', 'blur'])

const prefs = usePrefs()
const id = useId()
const input = ref(null)
const text = ref(props.modelValue?.title ?? '')
const open = ref(false)
const results = ref([])
const loading = ref(false)
const failed = ref(false)
const active = ref(-1)
let timer = null
let controller = null

watch(
  () => props.modelValue,
  (place) => {
    if (document.activeElement !== input.value) text.value = place?.title ?? ''
  },
)

const query = computed(() => text.value.trim())
const showingRecents = computed(() => query.value.length < 2)

const options = computed(() => {
  const list = []
  if (props.offerMe && showingRecents.value) {
    list.push({ kind: 'me', id: 'me', title: 'La mia posizione' })
  }
  const places = showingRecents.value ? prefs.recents : results.value
  for (const place of places)
    list.push({ kind: showingRecents.value ? 'recent' : 'place', ...place })
  return list
})

function search() {
  clearTimeout(timer)
  controller?.abort()
  failed.value = false
  if (showingRecents.value) {
    results.value = []
    loading.value = false
    return
  }
  loading.value = true
  timer = setTimeout(async () => {
    controller = new AbortController()
    try {
      results.value = await searchPlaces(query.value, {
        near: props.near,
        signal: controller.signal,
      })
      active.value = results.value.length ? 0 : -1
    } catch (error) {
      if (error.name !== 'AbortError') {
        results.value = []
        failed.value = true
      }
    } finally {
      if (!controller.signal.aborted) loading.value = false
    }
  }, 160)
}

function onInput() {
  const url = extractUrl(text.value)
  if (url && isGoogleMapsLink(url)) {
    emit('link', text.value)
    text.value = props.modelValue?.title ?? ''
    input.value?.blur()
    return
  }
  open.value = true
  active.value = -1
  search()
}

function onFocus(event) {
  open.value = true
  active.value = -1
  event.target.select()
  emit('focus')
}

function onBlur() {
  // Let a click on an option land before the list disappears.
  setTimeout(() => {
    open.value = false
    if (document.activeElement !== input.value) text.value = props.modelValue?.title ?? ''
    emit('blur')
  }, 120)
}

function choose(option) {
  open.value = false
  controller?.abort()
  loading.value = false
  if (option.kind === 'me') {
    emit('me')
  } else {
    const place = { ...option }
    delete place.kind
    text.value = place.title
    emit('update:modelValue', place)
  }
  input.value?.blur()
}

function onKeydown(event) {
  const count = options.value.length
  if (event.key === 'ArrowDown' && count) {
    event.preventDefault()
    open.value = true
    active.value = (active.value + 1) % count
  } else if (event.key === 'ArrowUp' && count) {
    event.preventDefault()
    active.value = (active.value - 1 + count) % count
  } else if (event.key === 'Enter') {
    const option = options.value[active.value >= 0 ? active.value : 0]
    if (option && (open.value || !showingRecents.value)) {
      event.preventDefault()
      choose(option)
    }
  } else if (event.key === 'Escape') {
    // Handled here: the app's own Escape (close the station) must not fire as well.
    event.preventDefault()
    open.value = false
    input.value?.blur()
  }
}

function clear() {
  text.value = ''
  results.value = []
  emit('update:modelValue', null)
  input.value?.focus()
}

onBeforeUnmount(() => {
  clearTimeout(timer)
  controller?.abort()
})

defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <div class="place">
    <slot name="icon" />
    <input
      :id="`${id}-input`"
      ref="input"
      v-model="text"
      class="place-input"
      type="search"
      enterkeyhint="search"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      role="combobox"
      :aria-label="label"
      :aria-expanded="open && options.length > 0"
      :aria-controls="`${id}-list`"
      aria-autocomplete="list"
      :aria-activedescendant="active >= 0 ? `${id}-opt-${active}` : undefined"
      :placeholder="placeholder"
      @input="onInput"
      @focus="onFocus"
      @blur="onBlur"
      @keydown="onKeydown"
    />
    <LoaderCircle v-if="loading" class="place-spin" :size="18" aria-hidden="true" />
    <button
      v-else-if="text"
      type="button"
      class="place-clear"
      aria-label="Cancella"
      @mousedown.prevent
      @click="clear"
    >
      <X :size="18" />
    </button>
    <slot name="trailing" />

    <ul
      v-show="open && (options.length || failed || (hint && showingRecents))"
      :id="`${id}-list`"
      class="place-list"
      role="listbox"
      :aria-label="label"
    >
      <li
        v-for="(option, index) in options"
        :id="`${id}-opt-${index}`"
        :key="option.id"
        role="option"
        class="place-option"
        :class="{ 'is-active': index === active, 'is-me': option.kind === 'me' }"
        :aria-selected="index === active"
        @mousedown.prevent
        @click="choose(option)"
      >
        <LocateFixed v-if="option.kind === 'me'" :size="18" aria-hidden="true" />
        <Clock v-else-if="option.kind === 'recent'" :size="18" aria-hidden="true" />
        <MapPin v-else :size="18" aria-hidden="true" />
        <span class="place-option-text">
          <span class="place-option-title">{{ option.title }}</span>
          <span v-if="option.detail" class="place-option-detail">{{ option.detail }}</span>
        </span>
      </li>
      <li v-if="failed" class="place-note" role="presentation">Ricerca non disponibile, riprova</li>
      <li v-else-if="hint && showingRecents" class="place-note" role="presentation">{{ hint }}</li>
    </ul>
  </div>
</template>

<style scoped>
/* The suggestion list anchors to the nearest positioned ancestor: the card the field sits in. */
.place {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.place-input {
  flex: 1;
  min-width: 0;
  height: 44px;
  border: 0;
  background: transparent;
  font-size: 16px; /* below 16px iOS zooms the page on focus */
  outline: none;
  text-overflow: ellipsis;
}

/* The card around the field shows focus; a ring on the bare input would cut through it. */
.place-input:focus-visible {
  box-shadow: none;
}

.place-input::-webkit-search-cancel-button {
  display: none;
}

.place-clear {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  margin-right: -6px;
  border-radius: 50%;
  color: var(--text-3);
}

.place-clear:hover {
  color: var(--text);
  background: var(--surface-2);
}

.place-spin {
  color: var(--text-3);
  animation: spin 0.8s linear infinite;
}

.place-list {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 20;
  margin: 0;
  padding: 6px;
  list-style: none;
  background: var(--surface);
  border-radius: var(--radius-m);
  box-shadow:
    var(--shadow-float),
    0 0 0 1px var(--line);
  max-height: min(60dvh, 360px);
  overflow-y: auto;
}

.place-option {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 10px;
  border-radius: var(--radius-s);
  cursor: pointer;
  color: var(--text-2);
}

.place-option.is-active,
.place-option:hover {
  background: var(--surface-2);
}

.place-option.is-me {
  color: var(--accent-text);
}

.place-option-text {
  display: grid;
  min-width: 0;
}

.place-option-title {
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.place-option.is-me .place-option-title {
  color: var(--accent-text);
}

.place-option-detail {
  font-size: 13px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.place-note {
  padding: 10px;
  font-size: 14px;
  color: var(--text-3);
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
