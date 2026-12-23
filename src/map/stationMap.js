import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { PALETTE } from './palette'
import { PILL_FONT_FAMILY, drawPill } from './pills'
import { isPillId } from './tiers'

const STYLE_URL = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
}
const EMPTY = { type: 'FeatureCollection', features: [] }
const LABEL = ['coalesce', ['get', 'name:it'], ['get', 'name']]
const METERS_PER_PX_Z0 = 156543.03392
const STATION_LAYERS = ['station-focus', 'station-pills', 'station-hit']

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Italian names everywhere ("Svizzera", "Mar Ligure"), instead of the style's English ones. */
function localize(_previous, next) {
  for (const layer of next.layers) {
    const field = layer.layout?.['text-field']
    if (field && JSON.stringify(field).includes('"name')) layer.layout['text-field'] = LABEL
  }
  return next
}

/** Line width (px) of a band `widthKm` wide on the ground, as a zoom expression. */
function bandWidth(widthKm, lat) {
  const z0 = (widthKm * 1000) / (METERS_PER_PX_Z0 * Math.cos((lat * Math.PI) / 180))
  // Past ~4000px the band covers the screen anyway; capping keeps the GL line sane.
  const zMax = Math.max(6, Math.min(18, Math.log2(4000 / z0)))
  return ['interpolate', ['exponential', 2], ['zoom'], 0, z0, zMax, z0 * 2 ** zMax]
}

/**
 * Imperative wrapper around MapLibre. The Vue side pushes plain data in (stations, routes, focus)
 * and gets plain events out (select, view, route); everything GL-specific stays in this file.
 */
export function createStationMap(container, options) {
  const {
    dark: initialDark,
    view,
    onSelect,
    onView,
    onRouteSelect,
    onReady,
    onError,
    onGesture,
  } = options
  let dark = initialDark
  const state = {
    stations: EMPTY,
    routes: EMPTY,
    routePoints: EMPTY,
    me: EMPTY,
    place: EMPTY,
    focus: [],
    band: null,
  }

  const map = new maplibregl.Map({
    container,
    center: view?.center ?? [12.5, 42.2],
    zoom: view?.zoom ?? 5.2,
    minZoom: 4,
    maxZoom: 18,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    renderWorldCopies: false,
    fadeDuration: 120,
    attributionControl: { compact: true, customAttribution: 'Prezzi © MIMIT' },
    maxBounds: [
      [-2, 32],
      [27, 50],
    ],
  })
  map.setStyle(STYLE_URL[dark ? 'dark' : 'light'], { transformStyle: localize })
  map.touchZoomRotate.disableRotation()
  map.keyboard.disableRotation()
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')

  const fontsReady = document.fonts?.load
    ? Promise.all([
        document.fonts.load(`700 14px ${PILL_FONT_FAMILY}`),
        document.fonts.load(`700 18px ${PILL_FONT_FAMILY}`),
      ]).catch(() => {})
    : Promise.resolve()

  const BLANK = { width: 1, height: 1, data: new Uint8Array(4) }
  map.on('styleimagemissing', ({ id }) => {
    if (map.hasImage(id)) return
    // The basemap asks for a few patterns its sprite lacks: an empty image keeps the console quiet.
    if (!isPillId(id)) return map.addImage(id, BLANK)
    // Capped at 2: every distinct price is its own image, and at 3x the icon atlas gets heavy.
    const pixelRatio = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
    map.addImage(id, drawPill(id, pixelRatio), { pixelRatio })
  })

  function firstLabelLayer() {
    return map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id
  }

  // The corridor band sits on the land, under roads, buildings and labels.
  const ABOVE_BAND = new Set(['waterway', 'building', 'transportation', 'aeroway'])
  function firstRoadLayer() {
    return map.getStyle().layers.find((layer) => ABOVE_BAND.has(layer['source-layer']))?.id
  }

  function addAppLayers() {
    const colors = PALETTE[dark ? 'dark' : 'light']
    const beforeLabels = firstLabelLayer()
    const beforeRoads = firstRoadLayer() ?? beforeLabels

    map.addSource('routes', { type: 'geojson', data: state.routes })
    map.addSource('route-points', { type: 'geojson', data: state.routePoints })
    map.addSource('stations', { type: 'geojson', data: state.stations, buffer: 64, tolerance: 0 })
    map.addSource('me', { type: 'geojson', data: state.me })
    map.addSource('place', { type: 'geojson', data: state.place })

    const active = ['==', ['get', 'active'], true]
    const inactive = ['!=', ['get', 'active'], true]
    map.addLayer(
      {
        id: 'route-band',
        type: 'line',
        source: 'routes',
        filter: active,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': colors.band,
          'line-width': state.band ? bandWidth(state.band.widthKm, state.band.lat) : 0,
        },
      },
      beforeRoads,
    )
    map.addLayer(
      {
        id: 'route-alt',
        type: 'line',
        source: 'routes',
        filter: inactive,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': colors.routeAlt,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 3, 12, 6],
        },
      },
      beforeLabels,
    )
    map.addLayer(
      {
        id: 'route-casing',
        type: 'line',
        source: 'routes',
        filter: active,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': colors.routeCasing,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 5.5, 12, 10],
        },
      },
      beforeLabels,
    )
    map.addLayer(
      {
        id: 'route-line',
        type: 'line',
        source: 'routes',
        filter: active,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': colors.accent,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 3, 12, 6],
        },
      },
      beforeLabels,
    )

    map.addLayer({
      id: 'route-points',
      type: 'circle',
      source: 'route-points',
      paint: {
        'circle-radius': ['match', ['get', 'kind'], 'via', 4.5, 6.5],
        'circle-color': ['match', ['get', 'kind'], 'from', colors.routeCasing, colors.accent],
        'circle-stroke-color': [
          'match',
          ['get', 'kind'],
          'from',
          colors.accent,
          colors.routeCasing,
        ],
        'circle-stroke-width': 3,
      },
    })

    const dotColor = [
      'match',
      ['get', 't'],
      0,
      colors.dot[0],
      1,
      colors.dot[1],
      3,
      colors.dot[3],
      colors.dot[2],
    ]
    map.addLayer({
      id: 'station-dots',
      type: 'circle',
      source: 'stations',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 2.5, 10, 3.5, 14, 4.5, 17, 6],
        'circle-color': dotColor,
        'circle-stroke-color': colors.dotStroke,
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 12, 1.4],
      },
    })
    // Invisible, finger-sized targets: the dots alone are too small to tap.
    map.addLayer({
      id: 'station-hit',
      type: 'circle',
      source: 'stations',
      paint: { 'circle-radius': 14, 'circle-color': '#000', 'circle-opacity': 0 },
    })
    map.addLayer({
      id: 'station-pills',
      type: 'symbol',
      source: 'stations',
      layout: {
        'icon-image': ['get', 'img'],
        'icon-anchor': 'bottom',
        'icon-padding': 1,
        // Cheapest first: when pills collide, the cheaper one keeps its place.
        'symbol-sort-key': ['get', 'p'],
        'symbol-z-order': 'source',
      },
    })
    map.addLayer({
      id: 'station-focus-ring',
      type: 'circle',
      source: 'stations',
      filter: ['in', ['get', 'id'], ['literal', state.focus]],
      paint: {
        'circle-radius': 9,
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-color': colors.focus.fill,
        'circle-stroke-width': 3,
      },
    })
    map.addLayer({
      id: 'station-focus',
      type: 'symbol',
      source: 'stations',
      filter: ['in', ['get', 'id'], ['literal', state.focus]],
      layout: {
        'icon-image': ['concat', ['get', 'img'], '|f'],
        'icon-anchor': 'bottom',
        'icon-offset': [0, -5],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    })

    map.addLayer({
      id: 'place',
      type: 'circle',
      source: 'place',
      paint: {
        'circle-radius': 7,
        'circle-color': colors.routeCasing,
        'circle-stroke-color': colors.focus.fill,
        'circle-stroke-width': 3.5,
      },
    })
    map.addLayer({
      id: 'me-halo',
      type: 'circle',
      source: 'me',
      paint: { 'circle-radius': 16, 'circle-color': colors.me, 'circle-opacity': 0.16 },
    })
    map.addLayer({
      id: 'me',
      type: 'circle',
      source: 'me',
      paint: {
        'circle-radius': 7,
        'circle-color': colors.me,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2.5,
      },
    })
  }

  let ready = false
  map.on('style.load', async () => {
    await fontsReady
    addAppLayers()
    if (!ready) {
      ready = true
      // Compact attribution opens expanded; on a phone it would cover the map tools.
      if (container.clientWidth < 768) {
        container
          .querySelector('.maplibregl-compact-show')
          ?.classList.remove('maplibregl-compact-show')
      }
      onReady?.()
    }
  })

  map.on('error', (event) => {
    // Tile hiccups are routine; only a style that never loads is worth telling the user about.
    if (!ready && event?.error) onError?.(event.error)
  })

  function setData(id, data) {
    state[id === 'route-points' ? 'routePoints' : id] = data
    map.getSource(id)?.setData(data)
  }

  // --- interaction ------------------------------------------------------------------------------

  map.on('click', (event) => {
    const box = [
      [event.point.x - 4, event.point.y - 4],
      [event.point.x + 4, event.point.y + 4],
    ]
    const [station] = map.queryRenderedFeatures(box, { layers: STATION_LAYERS })
    if (station) {
      onSelect?.(station.properties.id)
      return
    }
    const [route] = map.queryRenderedFeatures(
      [
        [event.point.x - 8, event.point.y - 8],
        [event.point.x + 8, event.point.y + 8],
      ],
      { layers: ['route-alt'] },
    )
    if (route) onRouteSelect?.(route.properties.index)
    else onSelect?.(null)
  })

  const interactive = [...STATION_LAYERS, 'route-alt']
  map.on('mousemove', (event) => {
    if (!ready) return
    const hit = map.queryRenderedFeatures(event.point, { layers: interactive }).length > 0
    map.getCanvas().style.cursor = hit ? 'pointer' : ''
  })

  /** What the user can actually see: the canvas minus the panels drawn over it (the padding). */
  function currentView() {
    const canvas = map.getCanvas()
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    const { top, bottom, left, right } = map.getPadding()
    let bounds
    if (width - left - right > 40 && height - top - bottom > 40) {
      const nw = map.unproject([left, top])
      const se = map.unproject([width - right, height - bottom])
      bounds = { west: nw.lng, south: se.lat, east: se.lng, north: nw.lat }
    } else {
      const full = map.getBounds()
      bounds = {
        west: full.getWest(),
        south: full.getSouth(),
        east: full.getEast(),
        north: full.getNorth(),
      }
    }
    const center = map.getCenter()
    return { bounds, center: { lat: center.lat, lng: center.lng }, zoom: map.getZoom() }
  }
  let pendingPadding = null
  function applyPadding() {
    const padding = pendingPadding
    pendingPadding = null
    if (!padding) return
    const current = map.getPadding()
    const changed = ['top', 'bottom', 'left', 'right'].some(
      (side) => Math.abs((padding[side] ?? 0) - (current[side] ?? 0)) > 2,
    )
    if (!changed) return
    map.setPadding(padding)
    onView?.(currentView())
  }

  map.on('moveend', () => {
    if (pendingPadding) applyPadding()
    onView?.(currentView())
  })

  // Only the person's own pans and pinches: camera moves made by the app carry no originalEvent.
  map.on('movestart', (event) => {
    if (event.originalEvent) onGesture?.()
  })

  // --- API ----------------------------------------------------------------------------------------

  return {
    get ready() {
      return ready
    },
    view: currentView,
    gl: map,

    setTheme(nextDark) {
      if (nextDark === dark) return
      dark = nextDark
      map.setStyle(STYLE_URL[dark ? 'dark' : 'light'], { diff: false, transformStyle: localize })
    },

    setStations(collection) {
      setData('stations', collection)
    },

    setFocus(ids) {
      state.focus = ids.filter((id) => id !== null && id !== undefined)
      const filter = ['in', ['get', 'id'], ['literal', state.focus]]
      if (map.getLayer('station-focus')) {
        map.setFilter('station-focus', filter)
        map.setFilter('station-focus-ring', filter)
      }
    },

    /** routes: [{coords, active, index}], band: {widthKm, lat} | null */
    setRoutes(routes, points, band) {
      state.band = band
      setData('routes', {
        type: 'FeatureCollection',
        features: routes
          .map((route) => ({
            type: 'Feature',
            properties: { index: route.index, active: route.active },
            geometry: {
              type: 'LineString',
              coordinates: route.coords.map(([lat, lng]) => [lng, lat]),
            },
          }))
          // Active route drawn last so it sits on top of the alternatives.
          .sort((a, b) => Number(a.properties.active) - Number(b.properties.active)),
      })
      setData('route-points', {
        type: 'FeatureCollection',
        features: points.map((point) => ({
          type: 'Feature',
          properties: { kind: point.kind },
          geometry: { type: 'Point', coordinates: [point.lng, point.lat] },
        })),
      })
      if (map.getLayer('route-band')) {
        map.setPaintProperty(
          'route-band',
          'line-width',
          band ? bandWidth(band.widthKm, band.lat) : 0,
        )
      }
    },

    setMe(position) {
      setData('me', pointCollection(position))
    },

    setPlace(position) {
      setData('place', pointCollection(position))
    },

    setPadding(padding) {
      pendingPadding = padding
      // setPadding is a jumpTo: applied mid-flight it would cancel the camera animation.
      if (!map.isMoving()) applyPadding()
    },

    flyTo({ lat, lng }, zoom) {
      map.flyTo({
        center: [lng, lat],
        zoom: zoom ?? Math.max(map.getZoom(), 13),
        duration: reducedMotion() ? 0 : 900,
        essential: false,
      })
    },

    /** Zoom out around the current centre, to widen an area search. */
    zoomOut(by = 1) {
      map.easeTo({ zoom: map.getZoom() - by, duration: reducedMotion() ? 0 : 500 })
    },

    fitBounds(bounds, { maxZoom = 15 } = {}) {
      map.fitBounds(bounds, {
        padding: 48,
        maxZoom,
        duration: reducedMotion() ? 0 : 900,
      })
    },

    /**
     * Pan just enough to bring a point into the unobstructed part of the map. `bottom` is how much
     * of the canvas a raised sheet covers right now, which can be more than the resting padding.
     */
    reveal({ lat, lng }, { minZoom = 13, bottom } = {}) {
      const point = map.project([lng, lat])
      const padding = map.getPadding()
      const covered = Math.max(padding.bottom, bottom ?? 0)
      const canvas = map.getCanvas()
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      const margin = 64
      const inside =
        point.x > padding.left + margin &&
        point.x < width - padding.right - margin &&
        point.y > padding.top + margin + 24 &&
        point.y < height - covered - margin / 2
      if (inside && map.getZoom() >= minZoom - 1) return
      map.easeTo({
        center: [lng, lat],
        zoom: Math.max(map.getZoom(), minZoom),
        offset: [0, -(covered - padding.bottom) / 2],
        duration: reducedMotion() ? 0 : 600,
      })
    },

    resize() {
      map.resize()
    },

    destroy() {
      map.remove()
    },
  }
}

function pointCollection(position) {
  if (!position) return EMPTY
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: [position.lng, position.lat] },
      },
    ],
  }
}
