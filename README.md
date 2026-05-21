# Eroga

Mappa interattiva dei distributori di carburante in Italia con prezzi aggiornati in tempo reale. I dati provengono direttamente dall'API ufficiale MIMIT (ex MISE) — nessun intermediario, nessuno scraping.

## Cosa la distingue

La maggior parte delle app di carburanti usa dati aggregati da terze parti, spesso con ritardi o con paywall. **Eroga interroga direttamente `carburanti.mise.gov.it`**, la fonte primaria obbligatoria per legge per tutti i gestori italiani. Questo significa:

- Prezzi alla fonte, senza filtraggio editoriale
- Nessuna registrazione, nessuna pubblicità
- Nessun dato venduto a terzi
- Codebase aperta e verificabile

## Funzionalità

**Mappa in zona** — Cerca distributori nel raggio scelto (1–10 km) attorno a una posizione. Supporta geolocalizzazione del browser, ricerca per città con autocompletamento, o coordinate manuali.

**Percorso stradale** — Inserisci partenza e destinazione: l'app calcola il tragitto reale (via OSRM) e trova tutti i distributori entro una deviazione massima configurabile dalla strada.

**Marker colorati per prezzo** — Quando si seleziona un tipo di carburante, i marker passano da verde (prezzo minimo) a rosso (prezzo massimo) in base alla distribuzione reale dei prezzi nella zona. L'occhio individua subito il distributore più conveniente.

**Filtri avanzati** — Filtra per tipo di carburante, modalità di erogazione (self/servito), prezzo massimo, brand. Ordina per distanza, prezzo minimo o prezzo del carburante selezionato.

**Dark mode** — Tema chiaro/scuro con preferenza persistente. La mappa cambia tile layer (OpenStreetMap in chiaro, CartoDB Dark Matter in scuro).

**Responsive mobile** — Pannelli laterali trasformati in drawer swipeable su touch. Fisica realistica: resistenza al bordo, velocità di flick, animazione cubic-bezier.

## Stack tecnico

| Layer            | Tecnologia                                |
| ---------------- | ----------------------------------------- |
| Framework        | Vue 3 (Composition API, `<script setup>`) |
| Build            | Vite 8 + Terser (minify, drop console)    |
| Mappe            | Leaflet 1.9 + leaflet.markercluster       |
| State            | Pinia                                     |
| Routing          | Vue Router 5                              |
| Geocoding        | Nominatim (OpenStreetMap)                 |
| Calcolo percorso | OSRM public API                           |
| Deploy           | Cloudflare Pages                          |
| Lint             | oxlint + ESLint + Prettier                |

## Architettura API / CORS

Il frontend chiama sempre `/ospzApi/search/zone` sulla stessa origine — nessuna chiamata cross-origin nel browser.

- **Sviluppo locale**: Vite proxy `/ospzApi` → `https://carburanti.mise.gov.it`
- **Produzione (Cloudflare Pages)**: `functions/ospzApi/[[path]].js` funge da reverse proxy server-side, aggiunge header CORS e inoltra la richiesta upstream

Questo pattern evita esposizione di chiavi o token e funziona senza modificare le chiamate frontend tra ambienti.

## Algoritmo percorso

1. OSRM restituisce la polyline GeoJSON del tragitto stradale
2. L'app campiona punti lungo la route ogni `max(0.3, raggio)` km
3. Per ogni punto campionato, chiama l'API MIMIT con concorrenza massima 25
4. Post-filtro geometrico preciso: ogni stazione viene mantenuta solo se la distanza reale dalla polyline (sub-campionata a 100 m) è ≤ raggio scelto
5. Il raggio API è aumentato matematicamente (`sqrt((step/2)² + r²) + 0.15`) per garantire nessuna stazione al bordo del corridoio venga persa

## Setup

```sh
npm install
npm run dev
```

```sh
npm run build   # build produzione
npm run lint    # oxlint + eslint
npm run format  # prettier
```

Node.js `^20.19.0 || >=22.12.0` richiesto.

## Dati

I prezzi sono forniti dai gestori tramite obbligo di legge (D.Lgs. 32/2023) e pubblicati da MIMIT. Eroga non ha alcun controllo sulla frequenza di aggiornamento o sulla qualità dei dati upstream.

## Mappa tiles

- Chiaro: © OpenStreetMap contributors
- Scuro: © OpenStreetMap contributors, © CARTO

## Licenza

Questo progetto è concesso in licenza sotto la [GNU AFFERO GENERAL PUBLIC LICENSE](LICENSE).
