import { PALETTE } from './palette'

// Price pills are drawn on a canvas in the UI font instead of using map glyphs: the map's SDF fonts
// cannot set the third decimal small and raised the way Italian price boards do ("1,78⁹").

export const PILL_FONT_FAMILY = '"Barlow Semi Condensed"'
const MARGIN = 4 // room for the drop shadow; the tail tip sits this far above the image bottom

const SIZES = {
  n: { height: 22, padX: 7, radius: 11, tail: 5, main: 14, small: 10 },
  f: { height: 28, padX: 9, radius: 14, tail: 6, main: 18, small: 12.5 },
}

let measureCtx = null
function measure(font, text) {
  measureCtx ??= document.createElement('canvas').getContext('2d')
  measureCtx.font = font
  return measureCtx.measureText(text).width
}

export function drawPill(id, pixelRatio) {
  const [, milliText, tierText, themeKey, focus] = id.split('|')
  const milli = Number(milliText)
  const palette = PALETTE[themeKey === 'd' ? 'dark' : 'light']
  const colors = focus ? palette.focus : (palette.pill[Number(tierText)] ?? palette.pill[2])
  const size = SIZES[focus ? 'f' : 'n']

  const digits = String(milli % 1000).padStart(3, '0')
  const main = `${Math.floor(milli / 1000)},${digits.slice(0, 2)}`
  const small = digits[2]
  const mainFont = `700 ${size.main}px ${PILL_FONT_FAMILY}`
  const smallFont = `700 ${size.small}px ${PILL_FONT_FAMILY}`
  const mainWidth = measure(mainFont, main)
  const smallWidth = measure(smallFont, small)

  const bodyWidth = Math.ceil(size.padX * 2 + mainWidth + 1 + smallWidth)
  const width = bodyWidth + MARGIN * 2
  const height = size.height + size.tail + MARGIN * 2

  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width * pixelRatio)
  canvas.height = Math.ceil(height * pixelRatio)
  const ctx = canvas.getContext('2d')
  ctx.scale(pixelRatio, pixelRatio)

  const x0 = MARGIN
  const y0 = MARGIN
  const x1 = x0 + bodyWidth
  const y1 = y0 + size.height
  const cx = x0 + bodyWidth / 2
  const r = size.radius
  const half = size.tail

  ctx.beginPath()
  ctx.moveTo(x0 + r, y0)
  ctx.lineTo(x1 - r, y0)
  ctx.arc(x1 - r, y0 + r, r, -Math.PI / 2, 0)
  ctx.lineTo(x1, y1 - r)
  ctx.arc(x1 - r, y1 - r, r, 0, Math.PI / 2)
  ctx.lineTo(cx + half, y1)
  ctx.lineTo(cx, y1 + size.tail)
  ctx.lineTo(cx - half, y1)
  ctx.lineTo(x0 + r, y1)
  ctx.arc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI)
  ctx.lineTo(x0, y0 + r)
  ctx.arc(x0 + r, y0 + r, r, Math.PI, (3 * Math.PI) / 2)
  ctx.closePath()

  ctx.shadowColor = palette.shadow
  ctx.shadowBlur = 3
  ctx.shadowOffsetY = 1
  ctx.fillStyle = colors.fill
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.lineWidth = 1
  ctx.strokeStyle = colors.stroke
  ctx.stroke()

  // Lining figures sit on the baseline; centre the cap height (≈0.7em in Barlow) in the body.
  const baseline = y0 + (size.height + size.main * 0.7) / 2
  ctx.fillStyle = colors.text
  ctx.font = mainFont
  ctx.fillText(main, x0 + size.padX, baseline)
  ctx.font = smallFont
  // Top-aligned with the main figures, like the small digit on a price board.
  ctx.fillText(small, x0 + size.padX + mainWidth + 1, baseline - (size.main - size.small) * 0.7)

  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}
