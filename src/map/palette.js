// Colours drawn by the map (WebGL layers and canvas-made price pills) cannot read CSS variables;
// they mirror the tokens in styles/tokens.css and must change together with them.

export const PALETTE = {
  light: {
    accent: '#1f5bd1',
    routeCasing: '#ffffff',
    routeAlt: '#a3acb6',
    routeAltCasing: '#ffffff',
    // Opaque, pre-blended over the basemap land colour: a translucent wide line darkens where it
    // overlaps itself at every bend.
    band: '#d6e0ee',
    dotStroke: '#ffffff',
    me: '#1f5bd1',
    pill: [
      { fill: '#0b7a3e', text: '#ffffff', stroke: '#075f30' },
      { fill: '#e2f4e8', text: '#0a552c', stroke: '#93cfa9' },
      { fill: '#ffffff', text: '#191e23', stroke: '#c4ccd4' },
      { fill: '#fce8e4', text: '#9a2617', stroke: '#eaaea2' },
    ],
    dot: ['#0b7a3e', '#2f9e5f', '#87919c', '#d0513c'],
    focus: { fill: '#14181c', text: '#ffffff', stroke: '#14181c' },
    shadow: 'rgba(16, 24, 32, 0.28)',
  },
  dark: {
    accent: '#79a6ff',
    routeCasing: '#0d1013',
    routeAlt: '#58626d',
    routeAltCasing: '#0d1013',
    band: '#1e2636',
    dotStroke: '#0d1013',
    me: '#79a6ff',
    pill: [
      { fill: '#35c372', text: '#03230f', stroke: '#35c372' },
      { fill: '#133826', text: '#93e7b4', stroke: '#2c6a46' },
      { fill: '#232a31', text: '#e7ebef', stroke: '#3d4751' },
      { fill: '#3f1c17', text: '#ffa898', stroke: '#7d3b30' },
    ],
    dot: ['#35c372', '#2c9a5b', '#727e8a', '#e2715d'],
    focus: { fill: '#f3f5f7', text: '#0d1013', stroke: '#f3f5f7' },
    shadow: 'rgba(0, 0, 0, 0.55)',
  },
}
