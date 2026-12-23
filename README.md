# Eroga

I distributori più economici intorno a te o lungo il tuo percorso, con i prezzi ufficiali che i gestori comunicano per legge al Ministero (MIMIT). Nessun account, nessuna pubblicità, nessun intermediario.

## Funzioni

**In zona.** La mappa è la ricerca: quello che inquadri viene caricato, con il prezzo del carburante scelto su ogni distributore. Il più economico è verde pieno, il quarto più conveniente verde chiaro, il quarto più caro rosso. Cerca un luogo o usa la tua posizione.

**Sul percorso.** Partenza, destinazione e deviazione massima (1, 2, 5 o 10 km): Eroga calcola il tragitto, propone le alternative (anche senza pedaggi) e trova ogni distributore entro la deviazione, con il chilometro del viaggio in cui lo incontri. La striscia sopra l'elenco mostra dove si trovano i prezzi migliori lungo la strada. Da un distributore, "Naviga con sosta qui" apre Google Maps con la tappa già inserita.

Si può anche incollare un link di Google Maps con un percorso (anche `maps.app.goo.gl`), o condividerlo verso Eroga installata come app: le tappe vengono importate.

## Come funziona

| Cosa              | Come                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------- |
| Prezzi            | API MIMIT `search/zone` in modalità poligono, dettaglio da `registry/servicearea/{id}`   |
| Mappa             | MapLibre GL, stili vettoriali OpenFreeMap (chiaro e scuro), etichette in italiano         |
| Ricerca luoghi    | Photon (OpenStreetMap), pensato per l'autocompletamento; Nominatim come riserva          |
| Percorsi          | Valhalla (FOSSGIS) con alternative e variante senza pedaggi; OSRM come riserva            |
| App               | Vue 3, Vite, nessuna dipendenza oltre a `vue`, `maplibre-gl` e le icone `@lucide/vue`    |
| Hosting           | Cloudflare Pages + Functions                                                             |

### Zona: celle a griglia

La mappa è divisa in celle fisse di 0,1°. A ogni spostamento si chiedono solo le celle mancanti o scadute (10 minuti), unite in pochi rettangoli: l'API accetta poligoni, quindi un rettangolo è una richiesta. Le celle più vicine al centro arrivano per prime; tornare in una zona già vista non costa nulla. Oltre ~1,3 gradi quadrati la vista è troppo ampia e si chiede di avvicinarsi.

### Percorso: corridoio a poligoni

Il vecchio approccio campionava un punto ogni pochi centinaia di metri e faceva una richiesta per punto (Milano–Bologna: 143 richieste, ~40 s, con errori 429). Ora:

1. la geometria del percorso viene semplificata (Douglas–Peucker);
2. viene tagliata in tratti il cui inviluppo convesso, allargato del raggio, resta vicino all'area reale del corridoio (un tornante o una tangenziale chiudono il tratto prima);
3. ogni tratto diventa un poligono e una sola richiesta `search/zone`;
4. un indice spaziale sui segmenti calcola per ogni distributore la deviazione esatta e il chilometro del viaggio, e scarta quelli fuori raggio.

Milano–Bologna con 2 km: 4 richieste, ~1 s, stesso identico insieme di distributori. I risultati restano in memoria al raggio più ampio già scaricato: restringere la deviazione non fa nuove richieste.

### Qualità dei dati

- Prezzi fuori da 0,30–4,00 €/l scartati.
- Coordinate identiche condivise da tre o più impianti sono un segnaposto (capita con impianti di altri comuni parcheggiati sulla sede del marchio): vengono escluse, altrimenti il "più economico" sarebbe dove non esiste. Lo stesso vale per le copie del segnaposto spostate a mano lungo un solo asse (stessa latitudine o longitudine fino all'ultima cifra, entro ~2 km).
- Alcuni pin sono semplicemente sbagliati: un IP di Via Ripamonti 567 risulta in Brera, 8 km più a nord, dove non c'è nessun distributore; un altro, con indirizzo a Finale Emilia (MO), sta sul Duomo di Milano. I tre più economici sullo schermo, e ogni distributore aperto nel dettaglio, vengono confrontati in background con il loro stesso indirizzo nel registro, geocodificato con Photon senza orientare la ricerca verso il pin (è il pin sotto esame): via e civico se OpenStreetMap li conosce, altrimenti almeno il comune (riquadro dei confini, omonimi di altre province esclusi dal CAP). Se il pin dista più di 1 km dall'indirizzo, il distributore viene spostato sul civico trovato o, se si conosce solo la via o il comune, tolto dai risultati; le indicazioni usano l'indirizzo. Il verdetto resta in `localStorage` per 30 giorni, legato alle coordinate del pin: se il registro lo corregge, il controllo si ripete.
- I prezzi comunicati da più di tre giorni sono segnalati.
- "Self" usa il prezzo self e, se un impianto non ha il self per quel carburante (GPL, metano), il servito, segnalato come tale. "Servito" considera solo il servito.

### Rete

- `/ospzApi/*` è un proxy sulla stessa origine (MIMIT non invia header CORS): in sviluppo il proxy di Vite, in produzione `functions/ospzApi/[[path]].js`, che inoltra solo le due chiamate usate dall'app e tiene in cache all'edge per 5 minuti le richieste identiche (le celle della griglia sono le stesse per chi guarda la stessa città).
- Le chiamate al MIMIT passano da un limitatore (4 in parallelo) con retry su 429/5xx.
- `functions/api/resolve-link.js` espande i link brevi di Google Maps seguendo solo redirect verso host Google.
- Il service worker (`public/sw.js`) rende disponibili offline l'interfaccia e la mappa già vista; prezzi, ricerche e percorsi vanno sempre in rete.

### Indicizzazione

- Due pagine indicizzabili, elencate in `seo.config.js`: `/` (zona) e `/percorso`. La build copia `index.html` in `percorso.html` con titolo, descrizione e URL canonico propri, e genera `sitemap.xml`.
- Ogni altro indirizzo risponde 404 con `404.html`, che è l'app stessa con `noindex`: un link sbagliato apre comunque la mappa. `/map` e `/route`, gli indirizzi della prima versione, rimandano con un 301 a `/` e `/percorso`.
- `public/_headers`: asset con hash in cache per un anno, `noindex` sugli indirizzi `*.pages.dev`. Le Functions rispondono con `X-Robots-Tag: noindex`.
- `index.html` porta i dati strutturati JSON-LD (`WebSite`, `WebApplication`, `SoftwareSourceCode`) e l'anteprima social `public/og.jpg`; `public/llms.txt` descrive l'app ai modelli linguistici.

## Sviluppo

```sh
npm install
npm run dev      # http://localhost:5174
npm test         # vitest
npm run lint     # oxlint + eslint
npm run build    # dist/
npm run brands   # aggiorna i loghi dei marchi da MIMIT (richiede `sharp` per il WebP)
```

Node.js `^20.19.0 || >=22.12.0`.

## Dati e attribuzioni

- Prezzi: © MIMIT, comunicati dai gestori ai sensi dell'art. 51 della legge 99/2009 e del decreto-legge 5/2023. Eroga non controlla frequenza né qualità degli aggiornamenti.
- Mappa: © OpenStreetMap contributors, OpenMapTiles, servita da OpenFreeMap.
- Ricerca: Photon (komoot) e Nominatim su dati OpenStreetMap. Percorsi: Valhalla (FOSSGIS), OSRM.
- Caratteri: Barlow e Barlow Semi Condensed, SIL Open Font License 1.1 (`src/assets/fonts/OFL.txt`).
- Icone: Lucide (ISC).

## Licenza

[GNU Affero General Public License v3](LICENSE).
