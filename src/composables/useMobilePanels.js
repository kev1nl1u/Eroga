import { computed, onMounted, onUnmounted, ref } from 'vue'
import { clamp } from '../utils/geo'

const MOBILE_BREAKPOINT = 960
const COLLAPSED_RESULTS_HEIGHT = 60
const FALLBACK_GRIP_HEIGHT = 22
const OVERSCROLL_PX = 15
const OVERSCROLL_FRICTION = 0.2
const FLICK_VELOCITY = 0.4
const TOGGLE_LOCK_MS = 250

/**
 * Drawer mobili (filtri in alto, risultati in basso) con fisica di trascinamento:
 * resistenza oltre il bordo, apertura decisa dalla velocità del flick o dalla
 * posizione raggiunta, e un solo pannello aperto per volta.
 */
export function useMobilePanels({ filtersPanelElement, resultsPanelElement, onViewportChange }) {
  const isMobileViewport = ref(false)
  const mobileFiltersOpen = ref(false)
  const mobileResultsOpen = ref(false)
  const mobileFiltersDragOffset = ref(null)
  const mobileResultsDragOffset = ref(null)
  const draggingPanel = ref(null)

  const activePanelDrag = ref({ panel: null, startY: 0, baseOffset: 0, moved: false })
  let viewportMediaQuery = null
  let ignoreToggleUntil = { filters: 0, results: 0 }

  const mobileFiltersPanelStyle = computed(() =>
    isMobileViewport.value && mobileFiltersDragOffset.value !== null
      ? { transform: `translateY(${mobileFiltersDragOffset.value}px)` }
      : null,
  )

  const mobileResultsPanelStyle = computed(() =>
    isMobileViewport.value && mobileResultsDragOffset.value !== null
      ? { transform: `translateY(${mobileResultsDragOffset.value}px)` }
      : null,
  )

  const forceFiltersMinimization = computed(() => isMobileViewport.value && mobileResultsOpen.value)
  const forceResultsMinimization = computed(() => isMobileViewport.value && mobileFiltersOpen.value)

  function filtersClosedOffset() {
    const drawer = filtersPanelElement.value
    if (!drawer) return 0
    const grip = drawer.querySelector('.panel-grip-drawer')
    return -(drawer.offsetHeight - (grip ? grip.offsetHeight : FALLBACK_GRIP_HEIGHT))
  }

  function resultsClosedOffset() {
    const panelHeight = resultsPanelElement.value?.offsetHeight ?? 0
    return Math.max(0, panelHeight - COLLAPSED_RESULTS_HEIGHT)
  }

  function closedOffsetFor(panel) {
    return panel === 'filters' ? filtersClosedOffset() : resultsClosedOffset()
  }

  function openPanel(panel, open) {
    if (panel === 'filters') {
      mobileFiltersOpen.value = open
      mobileFiltersDragOffset.value = null
      if (open) {
        mobileResultsOpen.value = false
        mobileResultsDragOffset.value = null
      }
      return
    }
    mobileResultsOpen.value = open
    mobileResultsDragOffset.value = null
    if (open) {
      mobileFiltersOpen.value = false
      mobileFiltersDragOffset.value = null
    }
  }

  function syncViewportMode() {
    isMobileViewport.value = viewportMediaQuery
      ? viewportMediaQuery.matches
      : window.innerWidth <= MOBILE_BREAKPOINT

    // Su desktop i pannelli sono colonne fisse, quindi entrambi "aperti".
    mobileFiltersOpen.value = !isMobileViewport.value
    mobileResultsOpen.value = !isMobileViewport.value
    mobileFiltersDragOffset.value = null
    mobileResultsDragOffset.value = null

    onViewportChange?.()
  }

  function startMobileSwipe(panel, event) {
    if (!isMobileViewport.value) return
    const touch = event.touches?.[0]
    if (!touch) return

    const isOpen = panel === 'filters' ? mobileFiltersOpen.value : mobileResultsOpen.value
    const baseOffset = isOpen ? 0 : closedOffsetFor(panel)

    activePanelDrag.value = {
      panel,
      startY: touch.clientY,
      baseOffset,
      moved: false,
      startTime: Date.now(),
      lastY: touch.clientY,
    }
    draggingPanel.value = panel

    if (panel === 'filters') mobileFiltersDragOffset.value = baseOffset
    else mobileResultsDragOffset.value = baseOffset
  }

  function moveMobileSwipe(panel, event) {
    const touch = event.touches?.[0]
    if (!touch) return

    const dragState = activePanelDrag.value
    if (dragState.panel !== panel) return

    const deltaY = touch.clientY - dragState.startY
    activePanelDrag.value = {
      ...dragState,
      moved: dragState.moved || Math.abs(deltaY) > 2,
      lastY: touch.clientY,
    }

    let nextOffset = dragState.baseOffset + deltaY

    if (panel === 'filters') {
      // Oltre il bordo il pannello segue il dito con attrito, non si blocca netto.
      if (nextOffset > 0) nextOffset *= OVERSCROLL_FRICTION
      mobileFiltersDragOffset.value = clamp(nextOffset, filtersClosedOffset(), OVERSCROLL_PX)
      return
    }

    if (nextOffset < 0) nextOffset *= OVERSCROLL_FRICTION
    mobileResultsDragOffset.value = clamp(nextOffset, -OVERSCROLL_PX, resultsClosedOffset())
  }

  function endMobileSwipe(panel) {
    const dragState = activePanelDrag.value
    draggingPanel.value = null
    if (dragState.panel !== panel) return

    const elapsed = Date.now() - (dragState.startTime ?? Date.now())
    const velocity = ((dragState.lastY ?? dragState.startY) - dragState.startY) / (elapsed || 1)
    const isFlick = Math.abs(velocity) > FLICK_VELOCITY

    const closedOffset = closedOffsetFor(panel)
    const isFilters = panel === 'filters'
    const finalOffset =
      (isFilters ? mobileFiltersDragOffset.value : mobileResultsDragOffset.value) ??
      dragState.baseOffset

    // Un flick decide per direzione, un trascinamento lento per posizione.
    let shouldOpen = isFilters ? finalOffset > closedOffset / 2 : finalOffset < closedOffset / 2
    if (isFlick) shouldOpen = isFilters ? velocity > 0 : velocity < 0

    openPanel(panel, shouldOpen)

    // Il tap finale di uno swipe non deve anche invertire il pannello.
    if (dragState.moved) {
      ignoreToggleUntil = { ...ignoreToggleUntil, [panel]: Date.now() + TOGGLE_LOCK_MS }
    }
    activePanelDrag.value = { panel: null, startY: 0, baseOffset: 0, moved: false }
  }

  function toggleMobilePanel(panel) {
    if (Date.now() < (ignoreToggleUntil[panel] ?? 0)) return
    openPanel(panel, !(panel === 'filters' ? mobileFiltersOpen.value : mobileResultsOpen.value))
  }

  onMounted(() => {
    viewportMediaQuery = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`)
    syncViewportMode()
    viewportMediaQuery.addEventListener('change', syncViewportMode)
  })

  onUnmounted(() => {
    viewportMediaQuery?.removeEventListener('change', syncViewportMode)
  })

  return {
    isMobileViewport,
    mobileFiltersOpen,
    mobileResultsOpen,
    mobileFiltersDragOffset,
    mobileResultsDragOffset,
    mobileFiltersPanelStyle,
    mobileResultsPanelStyle,
    forceFiltersMinimization,
    forceResultsMinimization,
    draggingPanel,
    startMobileSwipe,
    moveMobileSwipe,
    endMobileSwipe,
    toggleMobilePanel,
    syncViewportMode,
  }
}
