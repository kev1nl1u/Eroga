import { LOGO_EXT, LOGO_KEYS } from './brand-logos'

// The zone API squashes brand names ("AgipEni", "PompeBianche"); the registry spells them out.
const LABELS = {
  agipeni: 'Eni',
  apiip: 'IP',
  pompebianche: 'Pompa bianca',
  totalerg: 'TotalErg',
  q8: 'Q8',
  esso: 'Esso',
  tamoil: 'Tamoil',
  shell: 'Shell',
  keropetrol: 'Keropetrol',
}

export function brandKey(brand) {
  return String(brand ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9]/g, '')
}

export function brandLabel(brand) {
  const raw = String(brand ?? '').trim()
  if (!raw) return 'Distributore'
  const known = LABELS[brandKey(raw)]
  if (known) return known
  const spaced = raw.replace(/([a-zà-ÿ])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ')
  // ALLCAPS brands read as shouting next to the others.
  if (spaced.length > 3 && spaced === spaced.toUpperCase()) {
    return spaced.charAt(0) + spaced.slice(1).toLowerCase()
  }
  return spaced
}

export function brandLogoUrl(key) {
  return LOGO_KEYS.has(key) ? `/brands/${key}.${LOGO_EXT}` : ''
}

/** Two-letter monogram for brands without a published logo. */
export function brandInitials(label) {
  const words = String(label)
    .split(/[\s-]+/)
    .filter(Boolean)
  if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase()
  return String(label).slice(0, 2).toUpperCase()
}
