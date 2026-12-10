/**
 * The printable QR poster for one shop.
 *
 * The poster is a template, not a picture of one shop's poster. The design is the blue
 * ground, the amber accent, the white plate the code sits on and the positions in this file;
 * everything that belongs to a shop comes in from outside - its name, its logo, its one line
 * of text, and its own dish photo as the art layer scripts/poster-dish.py writes from that
 * photo. Nothing about one shop is baked into anything another shop draws, so a second shop's
 * poster can never come out carrying the first one's name or its food.
 *
 * The art board is the print size itself: 2480 x 3508 px, which is A4 at 300 ppi.
 */

import { posterArt } from './posterShops'

export interface QrPdfInput {
  nameAr: string
  nameEn?: string
  slug: string
  url: string
  /** The serialized <svg> of the QR code as it appears on the page. */
  qrSvg: string
  /** The shop's own logo. Without one the poster carries the platform's. */
  logoUrl?: string | null
}

const PAGE_W = 595.28
const PAGE_H = 841.89
const CANVAS_W = 2480
const CANVAS_H = 3508

/** The template's own size in pixels, which every layout number is measured in. */
export const POSTER_BASE = { w: CANVAS_W, h: CANVAS_H }

const BLUE_TOP = '#000aff'
/** The foot of the ground, the shop blue mixed with a deep navy so the page has a floor. */
const BLUE_FOOT = 'rgb(0, 6, 159)'
const AMBER = '#f2a33c'
const WHITE = '#ffffff'
const POSTER_FONT = 'PosterKufi'
const FONT_STACK = `"${POSTER_FONT}", "Noto Kufi Arabic", "Tajawal", "Segoe UI", sans-serif`

/** The line under the code, when a shop has not been given one of its own. */
const DEFAULT_LINE = 'امسح وشوف المنيو'

/**
 * The plate the code sits on is the code's own quiet zone, drawn white: the code is 89% of
 * the plate, so the plate carries a margin of one module and a half on every side.
 */
const PLATE = 0.89

const QR = { x: 1240, y: 2500, size: 837 }
const NAME = { x: 1240, y: 1762, size: 196, maxWidth: 2240 }
const LINE = { x: 1240, y: 3165, size: 100, maxWidth: 2000 }
/** The logo slot: the clear blue above the dish, off by default because the design is led by
 * the dish itself. A shop that wants its mark on the poster turns it on in the editor. */
const LOGO = { x: 1240, y: 300, size: 300 }

export interface PosterItem {
  x: number
  y: number
  size: number
  show: boolean
}

export interface PosterNameItem extends PosterItem {
  /** false lays the name on a straight line; true bends it round the arc. */
  arc: boolean
  /** Half of the arc's sweep, in degrees. Larger is a deeper curve. */
  curvature: number
}

export interface PosterLayout {
  /** 2 is this template. A layout saved against the old artwork is replaced, not reused. */
  v: 2
  logo: PosterItem
  qr: PosterItem
  nameAr: PosterNameItem
  nameEn: PosterNameItem
}

export function defaultPosterLayout(): PosterLayout {
  return {
    v: 2,
    logo: { x: LOGO.x, y: LOGO.y, size: LOGO.size, show: false },
    qr: { x: QR.x, y: QR.y, size: QR.size, show: true },
    nameAr: { x: NAME.x, y: NAME.y, size: NAME.size, show: true, arc: false, curvature: 60 },
    nameEn: { x: NAME.x, y: NAME.y + 210, size: 70, show: false, arc: false, curvature: 60 },
  }
}

/**
 * Keeps a saved arrangement usable. A layout saved against the previous artwork is measured
 * in that artwork's pixels and would land in the wrong place here, so only a layout written
 * by this template is read; anything else opens on the template's own positions.
 */
export function normalisePosterLayout(value: unknown): PosterLayout {
  const base = defaultPosterLayout()
  if (!value || typeof value !== 'object') return base
  const raw = value as Record<string, unknown>
  if (raw.v !== 2) return base
  const num = (input: unknown, fallback: number) => (typeof input === 'number' && Number.isFinite(input) ? input : fallback)
  const read = (key: keyof PosterLayout) => {
    const entry = raw[key]
    if (!entry || typeof entry !== 'object') return null
    return entry as Record<string, unknown>
  }
  const plain = (key: 'logo' | 'qr'): PosterItem => {
    const source = read(key)
    const fallback = base[key]
    if (!source) return { ...fallback }
    return {
      x: num(source.x, fallback.x),
      y: num(source.y, fallback.y),
      size: num(source.size, fallback.size),
      show: typeof source.show === 'boolean' ? source.show : fallback.show,
    }
  }
  const named = (key: 'nameAr' | 'nameEn'): PosterNameItem => {
    const source = read(key)
    const fallback = base[key]
    if (!source) return { ...fallback }
    return {
      x: num(source.x, fallback.x),
      y: num(source.y, fallback.y),
      size: num(source.size, fallback.size),
      show: typeof source.show === 'boolean' ? source.show : fallback.show,
      arc: typeof source.arc === 'boolean' ? source.arc : fallback.arc,
      curvature: num(source.curvature, fallback.curvature),
    }
  }
  return { v: 2, logo: plain('logo'), qr: plain('qr'), nameAr: named('nameAr'), nameEn: named('nameEn') }
}

/* ------------------------------------------------------------------ *
 * Fonts and images
 * ------------------------------------------------------------------ */

let fontsPromise: Promise<void> | null = null

/** The poster's own font, so the name prints in the same face whatever the page is using. */
function loadPosterFonts(): Promise<void> {
  if (!fontsPromise) {
    fontsPromise = (async () => {
      if (!document.fonts) return
      const faces: [string, string][] = [
        ['800', '/fonts/poster-kufi-800.ttf'],
        ['700', '/fonts/poster-kufi-700.ttf'],
      ]
      await Promise.all(
        faces.map(async ([weight, url]) => {
          try {
            const face = new FontFace(POSTER_FONT, `url(${url})`, { weight, style: 'normal' })
            await face.load()
            document.fonts.add(face)
          } catch {
            // a font that will not load falls back to the stack rather than failing the poster
          }
        }),
      )
    })()
  }
  return fontsPromise
}

const imageCache = new Map<string, HTMLImageElement>()

function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(src)
  if (cached) return Promise.resolve(cached)
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => {
      imageCache.set(src, image)
      resolve(image)
    }
    image.onerror = () => reject(new Error('image'))
    image.src = src
  })
}

const svgCache = new Map<string, HTMLImageElement>()

function loadSvg(svg: string): Promise<HTMLImageElement> {
  // decoding the code's SVG is the most expensive thing in a redraw, so it is decoded once
  const cached = svgCache.get(svg)
  if (cached) return Promise.resolve(cached)
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      svgCache.set(svg, image)
      resolve(image)
    }
    image.onerror = () => reject(new Error('qr-image'))
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  })
}

/** Module count of the code, so it lands on whole modules and stays crisp in print. */
function svgModules(svg: string): number {
  const viewBox = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)
  if (!viewBox) return 0
  const size = Math.round(Number(viewBox[1]))
  return Number.isFinite(size) && size > 0 && size < 200 ? size : 0
}

/* ------------------------------------------------------------------ *
 * The shop's logo, if it has one
 * ------------------------------------------------------------------ */

/**
 * Peels the light rim off a logo's own edge, so a mark that was cut out with a white
 * sticker outline sits on the artwork without a pale edge around it. Only light pixels that
 * touch the transparent outside are removed, so white inside the mark - lettering, the
 * ribbon's own paper - stays where it is.
 */
function trimLightRim(canvas: HTMLCanvasElement, passes: number): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  const { width, height } = canvas
  const image = ctx.getImageData(0, 0, width, height)
  const d = image.data
  const light = (i: number) => {
    const r = d[i]
    const g = d[i + 1]
    const b = d[i + 2]
    const hi = Math.max(r, g, b)
    const lo = Math.min(r, g, b)
    return hi - lo < 30 && lo > 90
  }
  const gone = new Uint8Array(width * height)
  for (let pass = 0; pass < passes; pass += 1) {
    const kill: number[] = []
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = y * width + x
        if (gone[p] || d[p * 4 + 3] < 24 || !light(p * 4)) continue
        const outside =
          (x > 0 && (gone[p - 1] || d[(p - 1) * 4 + 3] < 24)) ||
          (x < width - 1 && (gone[p + 1] || d[(p + 1) * 4 + 3] < 24)) ||
          (y > 0 && (gone[p - width] || d[(p - width) * 4 + 3] < 24)) ||
          (y < height - 1 && (gone[p + width] || d[(p + width) * 4 + 3] < 24))
        if (outside) kill.push(p)
      }
    }
    if (!kill.length) break
    for (const p of kill) gone[p] = 1
  }
  for (let p = 0; p < gone.length; p += 1) if (gone[p]) d[p * 4 + 3] = 0
  ctx.putImageData(image, 0, 0)
}

/**
 * Drops a wordmark strip that sits under the drawing: at poster size that band reads as a
 * smudge, and it repeats the name the poster already sets. The band, its outline and its
 * lettering are flooded out from the bottom edge of each column and stop at the drawing's
 * own colours, so a mark with nothing trailing under it comes out untouched.
 */
function dropBottomTagline(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  const { width, height } = canvas
  const image = ctx.getImageData(0, 0, width, height)
  const d = image.data
  const MIN_ALPHA = 8
  const bandLike = (i: number) => {
    const r = d[i]
    const g = d[i + 1]
    const b = d[i + 2]
    const hi = Math.max(r, g, b)
    const lo = Math.min(r, g, b)
    if (hi - lo < 45) return true
    if (r > 110 && r - g > 60 && r - b > 60) return true
    if (lo > 150 && r >= g && r >= b) return true
    return false
  }
  const seen = new Uint8Array(width * height)
  const stack: number[] = []
  let drawn = 0
  for (let x = 0; x < width; x += 1) {
    for (let y = height - 1; y >= 0; y -= 1) {
      const p = y * width + x
      if (d[p * 4 + 3] <= MIN_ALPHA) continue
      drawn += 1
      if (bandLike(p * 4)) {
        seen[p] = 1
        stack.push(p)
      }
      break
    }
  }
  if (!drawn || stack.length < drawn * 0.6) return
  while (stack.length) {
    const p = stack.pop() as number
    d[p * 4 + 3] = 0
    const x = p % width
    const y = (p - x) / width
    const near = [
      x > 0 ? p - 1 : -1,
      x < width - 1 ? p + 1 : -1,
      y > 0 ? p - width : -1,
      y < height - 1 ? p + width : -1,
    ]
    for (const q of near) {
      if (q < 0 || seen[q] || d[q * 4 + 3] <= MIN_ALPHA) continue
      if (!bandLike(q * 4)) continue
      seen[q] = 1
      stack.push(q)
    }
  }
  const keep = new Uint8Array(width * height)
  for (let p = 0; p < width * height; p += 1) if (d[p * 4 + 3] > MIN_ALPHA) keep[p] = 1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x
      if (!keep[p]) continue
      let around = 0
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          if (!dx && !dy) continue
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          if (keep[ny * width + nx]) around += 1
        }
      }
      if (around < 4) d[p * 4 + 3] = 0
    }
  }
  ctx.putImageData(image, 0, 0)
}

/** Trims a mark to its own ink, so every shop's mark lands at the same visual size. */
function cropToMark(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return canvas
  const { width, height } = canvas
  const d = ctx.getImageData(0, 0, width, height).data
  let l = width
  let r = -1
  let t = height
  let b = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (d[(y * width + x) * 4 + 3] < 40) continue
      if (x < l) l = x
      if (x > r) r = x
      if (y < t) t = y
      if (y > b) b = y
    }
  }
  if (r < l || b < t) return canvas
  const out = document.createElement('canvas')
  out.width = r - l + 1
  out.height = b - t + 1
  const octx = out.getContext('2d')
  if (!octx) return canvas
  octx.drawImage(canvas, l, t, out.width, out.height, 0, 0, out.width, out.height)
  return out
}

const logoCache = new Map<string, CanvasImageSource>()

async function loadLogoSource(url: string): Promise<CanvasImageSource> {
  const cached = logoCache.get(url)
  if (cached) return cached
  const image = await loadImage(url)
  const src = logoSource(image)
  logoCache.set(url, src)
  return src
}

/** The mark with its light rim gone and its empty canvas trimmed, or the plain image. */
function logoSource(logo: HTMLImageElement): CanvasImageSource {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = logo.naturalWidth || logo.width
    canvas.height = logo.naturalHeight || logo.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return logo
    ctx.drawImage(logo, 0, 0)
    trimLightRim(canvas, 16)
    dropBottomTagline(canvas)
    return cropToMark(canvas)
  } catch {
    return logo
  }
}

function drawLogo(ctx: CanvasRenderingContext2D, src: CanvasImageSource, box: PosterItem) {
  const sw = (src as HTMLCanvasElement).width || 0
  const sh = (src as HTMLCanvasElement).height || 0
  const ratio = sw && sh ? sw / sh : 1
  const size = box.size
  const w = ratio > 1 ? size : size * ratio
  const h = ratio > 1 ? size / ratio : size
  ctx.drawImage(src, box.x - w / 2, box.y - h / 2, w, h)
}

/* ------------------------------------------------------------------ *
 * Type
 * ------------------------------------------------------------------ */

function fitSize(ctx: CanvasRenderingContext2D, text: string, size: number, weight: string, maxWidth: number) {
  ctx.font = `${weight} ${size}px ${FONT_STACK}`
  const wide = ctx.measureText(text).width || 1
  return wide > maxWidth ? Math.max(12, Math.floor((size * maxWidth) / wide)) : size
}

/** The name on one straight line, centred on the item's own point. */
function drawNameFlat(ctx: CanvasRenderingContext2D, name: string, item: PosterItem, rtl: boolean, colour: string) {
  const text = name.trim()
  if (!text) return
  const size = fitSize(ctx, text, item.size, '800', NAME.maxWidth)
  ctx.save()
  ctx.font = `800 ${size}px ${FONT_STACK}`
  ctx.direction = rtl ? 'rtl' : 'ltr'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = colour
  ctx.fillText(text, item.x, item.y)
  ctx.restore()
}

/**
 * The name along a circular arc, for a shop that turns the curve on in the editor. The
 * shaped line is drawn once and then laid on the arc column by column, so the Arabic joins
 * survive and the letters keep even spacing along the curve with the baseline following it.
 */
function drawNameArc(ctx: CanvasRenderingContext2D, name: string, item: PosterNameItem, rtl: boolean, colour: string) {
  const text = name.trim()
  if (!text) return
  const size = fitSize(ctx, text, item.size, '800', NAME.maxWidth)
  ctx.font = `800 ${size}px ${FONT_STACK}`
  const width = Math.ceil(ctx.measureText(text).width) || 1
  const pad = 24
  const line = document.createElement('canvas')
  line.width = width + pad * 2
  line.height = Math.ceil(size * 2.4)
  const lineCtx = line.getContext('2d')
  if (!lineCtx) throw new Error('no-canvas')
  lineCtx.font = `800 ${size}px ${FONT_STACK}`
  lineCtx.direction = rtl ? 'rtl' : 'ltr'
  lineCtx.textAlign = 'center'
  lineCtx.textBaseline = 'alphabetic'
  lineCtx.fillStyle = colour
  const baselineY = line.height / 2 + size * 0.35
  lineCtx.fillText(text, line.width / 2, baselineY)

  const ink = line.getContext('2d', { willReadFrequently: true })
  if (!ink) throw new Error('no-canvas')
  const pixels = ink.getImageData(0, 0, line.width, line.height).data
  let left = line.width
  let right = -1
  let top = line.height
  let bottom = -1
  for (let y = 0; y < line.height; y += 1) {
    for (let x = 0; x < line.width; x += 1) {
      if (pixels[(y * line.width + x) * 4 + 3] < 24) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  if (right < left || bottom < top) return
  const inkW = right - left + 1
  const inkH = bottom - top + 1

  const half = inkW / 2
  const maxAngle = (Math.max(0, Math.min(89, item.curvature)) * Math.PI) / 180
  const R = half / Math.sin(maxAngle)
  const centreY = item.y - R

  ctx.save()
  for (let i = 0; i < inkW; i += 1) {
    const angle = ((i - inkW / 2) / inkW) * maxAngle
    const px = item.x + R * Math.sin(angle)
    const py = centreY + R * Math.cos(angle)
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(-angle)
    ctx.drawImage(line, left + i, top, 1, inkH, -0.7, top - baselineY, 1.5, inkH)
    ctx.restore()
  }
  ctx.restore()
}

/* ------------------------------------------------------------------ *
 * The poster
 * ------------------------------------------------------------------ */

function drawGround(ctx: CanvasRenderingContext2D) {
  const ground = ctx.createLinearGradient(0, 0, 0, CANVAS_H)
  ground.addColorStop(0, BLUE_TOP)
  ground.addColorStop(1, BLUE_FOOT)
  ctx.fillStyle = ground
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H)
}

/** The plate the code sits on, sized from the code so it keeps its margin wherever it goes. */
function drawPlate(ctx: CanvasRenderingContext2D, item: PosterItem) {
  const side = item.size / PLATE
  const radius = (side * 48) / 940
  const x = item.x - side / 2
  const y = item.y - side / 2
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + side - radius, y)
  ctx.quadraticCurveTo(x + side, y, x + side, y + radius)
  ctx.lineTo(x + side, y + side - radius)
  ctx.quadraticCurveTo(x + side, y + side, x + side - radius, y + side)
  ctx.lineTo(x + radius, y + side)
  ctx.quadraticCurveTo(x, y + side, x, y + side - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
  ctx.fillStyle = WHITE
  ctx.fill()
  ctx.restore()
}

async function drawInto(canvas: HTMLCanvasElement, layout: PosterLayout, input: QrPdfInput): Promise<void> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('no-canvas')

  const scale = Math.min(canvas.width / CANVAS_W, canvas.height / CANVAS_H)
  const dx = (canvas.width - CANVAS_W * scale) / 2
  const dy = (canvas.height - CANVAS_H * scale) / 2
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.setTransform(scale, 0, 0, scale, dx, dy)

  drawGround(ctx)

  try {
    await Promise.all([loadPosterFonts(), document.fonts?.ready])
  } catch {
    // a font that never resolves still leaves a usable page
  }

  // the shop's own dish, with its glow and its shadow already on it
  const art = posterArt(input.slug)
  if (art.dish) {
    try {
      const dish = await loadImage(art.dish.src)
      ctx.drawImage(dish, art.dish.x, art.dish.y)
    } catch {
      // a photo that will not load leaves the ground clean rather than failing the poster
    }
  }

  if (layout.nameAr.show) {
    if (layout.nameAr.arc) drawNameArc(ctx, input.nameAr, layout.nameAr, true, WHITE)
    else drawNameFlat(ctx, input.nameAr, layout.nameAr, true, WHITE)
  }
  if (layout.nameEn.show && input.nameEn) {
    if (layout.nameEn.arc) drawNameArc(ctx, input.nameEn, layout.nameEn, false, WHITE)
    else drawNameFlat(ctx, input.nameEn, layout.nameEn, false, WHITE)
  }

  // the shop's own mark, and nothing when it has none: the platform's mark is dark, and a
  // dark mark on the blue ground would only read as a smudge
  if (layout.logo.show && input.logoUrl) {
    try {
      drawLogo(ctx, await loadLogoSource(input.logoUrl), layout.logo)
    } catch {
      // a logo that will not load leaves the clear space it was going to stand on
    }
  }

  if (layout.qr.show) {
    drawPlate(ctx, layout.qr)
    try {
      const qr = await loadSvg(input.qrSvg)
      const modules = svgModules(input.qrSvg)
      // a whole number of modules keeps every module the same width at any size
      const size = Math.max(40, layout.qr.size)
      const modulePx = modules > 0 ? Math.max(1, Math.round(size / modules)) : 0
      const side = modulePx > 0 ? modulePx * modules : Math.round(size)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(qr, Math.round(layout.qr.x - side / 2), Math.round(layout.qr.y - side / 2), side, side)
      ctx.imageSmoothingEnabled = true
    } catch {
      // a code that will not load leaves the plate empty rather than failing the poster
    }
  }

  const line = (art.line || DEFAULT_LINE).trim()
  if (line) {
    const size = fitSize(ctx, line, LINE.size, '700', LINE.maxWidth)
    ctx.save()
    ctx.font = `700 ${size}px ${FONT_STACK}`
    ctx.direction = 'rtl'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = AMBER
    ctx.fillText(line, LINE.x, LINE.y)
    ctx.restore()
  }
}

/** The poster as a JPEG data URL, at the size the PDF carries. */
export async function renderPoster(
  layout: PosterLayout,
  input: QrPdfInput,
  width = CANVAS_W,
  height = CANVAS_H,
): Promise<string> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  await drawInto(canvas, layout, input)
  return canvas.toDataURL('image/jpeg', 0.95)
}

/** Draws into a canvas the caller owns, for the live preview. */
export async function drawPosterPreview(
  canvas: HTMLCanvasElement,
  layout: PosterLayout,
  input: QrPdfInput,
): Promise<void> {
  await drawInto(canvas, layout, input)
}

/** The finished poster as a single-page A4 PDF. */
export async function posterPdfBlob(layout: PosterLayout, input: QrPdfInput): Promise<Blob> {
  const dataUrl = await renderPoster(layout, input)
  return buildPdf(jpegBytes(dataUrl), CANVAS_W, CANVAS_H)
}

/** Hands the poster to the browser as qr-<slug>.pdf. */
export async function downloadPosterPdf(layout: PosterLayout, input: QrPdfInput): Promise<void> {
  const blob = await posterPdfBlob(layout, input)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `qr-${input.slug}.pdf`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
}

function jpegBytes(dataUrl: string): Uint8Array {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Wraps one JPEG into a single-page A4 PDF. */
function buildPdf(jpeg: Uint8Array, width: number, height: number): Blob {
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let position = 0

  function write(part: string | Uint8Array) {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part
    parts.push(bytes)
    position += bytes.length
  }

  write('%PDF-1.4\n')

  offsets[1] = position
  write('1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n')

  offsets[2] = position
  write('2 0 obj\n<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n')

  offsets[3] = position
  write(
    `3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE_W} ${PAGE_H}]` +
      '/Resources<</XObject<</Im0 4 0 R>>>>/Contents 5 0 R>>\nendobj\n',
  )

  offsets[4] = position
  write(
    `4 0 obj\n<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}` +
      `/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>\nstream\n`,
  )
  write(jpeg)
  write('\nendstream\nendobj\n')

  const content = `q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /Im0 Do Q`
  offsets[5] = position
  write(`5 0 obj\n<</Length ${content.length}>>\nstream\n${content}\nendstream\nendobj\n`)

  const startxref = position
  let xref = 'xref\n0 6\n0000000000 65535 f \n'
  for (let i = 1; i <= 5; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  write(xref)
  write(`trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${startxref}\n%%EOF\n`)

  return new Blob(parts as unknown as BlobPart[], { type: 'application/pdf' })
}

/** Draws the poster as it comes by default and hands the PDF to the browser. */
export async function exportShopQrPdf(input: QrPdfInput): Promise<void> {
  await downloadPosterPdf(defaultPosterLayout(), input)
}

/** The rendered <svg> of the QR on the page, ready to be drawn into the poster. */
export function serializeQrSvg(host: HTMLElement | null): string | null {
  const svg = host?.querySelector('svg')
  if (!svg) return null
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  if (!clone.getAttribute('width')) clone.setAttribute('width', '512')
  if (!clone.getAttribute('height')) clone.setAttribute('height', '512')
  return new XMLSerializer().serializeToString(clone)
}
