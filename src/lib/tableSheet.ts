/**
 * The printable card for each table: one table per page.
 *
 * The owner hands a card to a table, so a page carries the shop's own look -
 * its logo, its name, its colour - and one code large enough to scan from
 * across the table. Built on a canvas and handed over as a PDF the owner
 * downloads, because the print dialog on his phone ignores the page box and
 * would print at whatever size it likes.
 *
 * The code itself carries the shop and the table's own token. Nothing on the
 * card changes when the table closes, so the sheet is printed once.
 */
import QRCode from 'qrcode'

const CANVAS_W = 1240 // A4 at 150dpi
const CANVAS_H = 1754
const MARGIN = 54
/** Four cards to a page: two across, two down. Fewer per page than a business-card grid,
 *  because the code has to be big enough to scan from across a table. */
const COLS = 2
const ROWS = 2
const GAP = 26
const FOOTER_H = 96
const PAGE_W = 595.28 // A4 in points
const PAGE_H = 841.89
const SANS = '"Tajawal", "Reem Kufi", "Segoe UI", "Noto Naskh Arabic", sans-serif'

const FALLBACK_BRAND = '#2f805e'

export interface TableSheetInput {
  slug: string
  shopNameAr: string
  shopNameEn?: string | null
  /** The shop's own colour, used for the frame, the table number and the accent. */
  brandColor?: string | null
  /** The shop's logo: large and softened behind the card, when it loads. */
  logoUrl?: string | null
  tables: number[]
  /** Each table's own code token, keyed by table number: the card carries the token,
   *  not the number, so a stranger cannot guess their way onto a table. */
  tokens?: Record<string, string>
  /** Where the codes point. Defaults to this browser's own origin. */
  origin?: string
  /** The shop's address, printed small at the foot of the sheet. */
  address?: string | null
  /** The shop's phone numbers, printed beside the address. */
  phones?: string[]
}

function tableUrl(origin: string, slug: string, token: string): string {
  return `${origin}/s/${slug}?t=${token}`
}

function loadImage(src: string, anonymous: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    if (anonymous) image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('image'))
    image.src = src
  })
}

/** Shrinks the type until the line fits, so a long shop name never spills. */
function fitText(ctx: CanvasRenderingContext2D, text: string, size: number, maxWidth: number, weight = 700): number {
  let current = size
  ctx.font = `${weight} ${current}px ${SANS}`
  while (current > 12 && ctx.measureText(text).width > maxWidth) {
    current -= 1
    ctx.font = `${weight} ${current}px ${SANS}`
  }
  return current
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}



/**
 * One card, drawn in the shop's own identity.
 *
 * The number is the biggest thing on the card on purpose: a card that is put back on the
 * wrong table sends a guest's food to another table, and the number is what stops that.
 * The code sits on plain white with a real quiet zone, never on the shop's colour and
 * never with anything inside it, because a code that fails to scan is a table that cannot
 * order. Everything that must survive a black-and-white printer - the number and the one
 * instruction line - is drawn in ink, so a grey photocopy still works.
 */
function drawCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  table: number,
  qr: HTMLImageElement,
  logo: HTMLImageElement | null,
  brand: string,
  shopNameAr: string,
) {
  const pad = 26
  const ink = '#0b1b33'

  // The card itself: white, a hairline edge to cut on, and a slim band of the shop's
  // colour along the top so the card reads as his, not as a printout.
  ctx.save()
  roundedRect(ctx, x, y, w, h, 22)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.clip()
  ctx.fillStyle = brand
  ctx.fillRect(x, y, w, 10)
  ctx.restore()
  roundedRect(ctx, x, y, w, h, 22)
  ctx.strokeStyle = 'rgba(11,27,51,0.22)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  const centerX = x + w / 2

  // Header, right to left: the shop's own mark in a circle, then its name. The mark is
  // the first thing a guest sees on the card, so it sits where the eye starts.
  const logoSize = 62
  const headerY = y + 10 + 22
  const logoX = x + w - pad - logoSize
  if (logo) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(logoX + logoSize / 2, headerY + logoSize / 2, logoSize / 2, 0, Math.PI * 2)
    ctx.closePath()
    ctx.fillStyle = 'rgba(0,10,255,0.06)'
    ctx.fill()
    ctx.clip()
    const scale = Math.min((logoSize - 8) / logo.naturalWidth, (logoSize - 8) / logo.naturalHeight)
    const lw = logo.naturalWidth * scale
    const lh = logo.naturalHeight * scale
    ctx.drawImage(logo, logoX + logoSize / 2 - lw / 2, headerY + logoSize / 2 - lh / 2, lw, lh)
    ctx.restore()
  }

  ctx.textAlign = 'right'
  ctx.direction = 'rtl'
  ctx.fillStyle = ink
  const nameRight = x + w - pad - (logo ? logoSize + 16 : 0)
  const nameSize = fitText(ctx, shopNameAr, 32, nameRight - (x + pad))
  ctx.font = `700 ${nameSize}px ${SANS}`
  ctx.fillText(shopNameAr, nameRight, headerY + 42)

  // A hairline under the header separates the shop from the table number.
  ctx.strokeStyle = 'rgba(11,27,51,0.16)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(x + pad, headerY + logoSize + 14)
  ctx.lineTo(x + w - pad, headerY + logoSize + 14)
  ctx.stroke()

  // The table number: read from a step away, so it takes the height it needs.
  const numberTop = headerY + logoSize + 40
  ctx.textAlign = 'center'
  ctx.fillStyle = ink
  ctx.font = `600 30px ${SANS}`
  ctx.fillText('طاولة', centerX, numberTop + 26)
  ctx.fillStyle = brand
  ctx.font = `800 190px ${SANS}`
  ctx.fillText(String(table), centerX, numberTop + 200)

  // The code: black on white, quiet zone included in the image, nothing drawn over it.
  const qrSize = Math.min(w - pad * 2, 330)
  const qrTop = numberTop + 222
  ctx.drawImage(qr, centerX - qrSize / 2, qrTop, qrSize, qrSize)

  // One instruction line, in ink, under the code.
  ctx.fillStyle = ink
  ctx.font = `700 28px ${SANS}`
  ctx.fillText('امسح الكود واطلب من طاولتك', centerX, Math.min(qrTop + qrSize + 52, y + h - 30))
}

/** Cut guides: light dashes down the middle of each gutter, so the sheet is trimmed by
 *  eye and by guillotine without measuring. */
function drawCutGuides(ctx: CanvasRenderingContext2D, xs: number[], ys: number[], top: number, bottom: number, left: number, right: number) {
  ctx.save()
  ctx.strokeStyle = 'rgba(11,27,51,0.28)'
  ctx.lineWidth = 1
  ctx.setLineDash([9, 9])
  for (const x of xs) {
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x, bottom)
    ctx.stroke()
  }
  for (const y of ys) {
    ctx.beginPath()
    ctx.moveTo(left, y)
    ctx.lineTo(right, y)
    ctx.stroke()
  }
  ctx.restore()
}

/** The page footer: who the cards belong to, and how to reach the shop. */
function drawFooter(ctx: CanvasRenderingContext2D, input: TableSheetInput, brand: string, top: number) {
  const left = MARGIN
  const right = CANVAS_W - MARGIN
  ctx.save()
  ctx.strokeStyle = 'rgba(11,27,51,0.2)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(left, top)
  ctx.lineTo(right, top)
  ctx.stroke()

  ctx.textAlign = 'right'
  ctx.direction = 'rtl'
  ctx.fillStyle = '#3d4d63'
  ctx.font = `600 20px ${SANS}`
  if (input.address) ctx.fillText(input.address, right, top + 32)
  ctx.fillStyle = brand
  ctx.font = `700 20px ${SANS}`
  ctx.fillText(input.shopNameAr, right, top + 62)

  if (input.phones?.length) {
    ctx.textAlign = 'left'
    ctx.direction = 'ltr'
    ctx.fillStyle = '#0b1b33'
    ctx.font = `700 22px ${SANS}`
    ctx.fillText(input.phones.join('  ·  '), left, top + 32)
  }
  ctx.restore()
}

/** Every page of the sheet: four cards to an A4 page, cut guides between them. */
export async function renderTableSheetPages(input: TableSheetInput): Promise<string[]> {
  const origin = input.origin ?? window.location.origin
  const tables = input.tables.length ? input.tables : [1]
  const brand = input.brandColor && /^#?[0-9a-f]{3,6}$/i.test(input.brandColor.trim()) ? input.brandColor.trim() : FALLBACK_BRAND
  const brandHex = brand.startsWith('#') ? brand : `#${brand}`

  // A font that never resolves still leaves a usable page.
  await Promise.race([document.fonts?.ready, new Promise((resolve) => window.setTimeout(resolve, 3000))])

  // The logo is decoration: if it cannot be drawn the page still prints.
  let logo: HTMLImageElement | null = null
  if (input.logoUrl) {
    try {
      logo = await loadImage(input.logoUrl, true)
    } catch {
      logo = null
    }
  }

  // The code: black on white, a full quiet zone of four modules on every side, nothing
  // drawn over it. Vector would be better, but a 1000px PNG at this size prints at
  // roughly 300dpi across the card, which is well past what a phone camera needs.
  const codes = new Map<number, HTMLImageElement>()
  for (const table of tables) {
    const token = input.tokens?.[String(table)] ?? ''
    const dataUrl = await QRCode.toDataURL(tableUrl(origin, input.slug, token), {
      margin: 4,
      width: 1000,
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#ffffff' },
    })
    codes.set(table, await loadImage(dataUrl, false))
  }

  const perPage = COLS * ROWS
  const pages: string[] = []
  for (let start = 0; start < tables.length; start += perPage) {
    const slice = tables.slice(start, start + perPage)
    const canvas = document.createElement('canvas')
    canvas.width = CANVAS_W
    canvas.height = CANVAS_H
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no-canvas')
    ctx.textBaseline = 'alphabetic'

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H)

    const contentW = CANVAS_W - MARGIN * 2
    const contentH = CANVAS_H - MARGIN * 2 - FOOTER_H
    const cardW = (contentW - GAP * (COLS - 1)) / COLS
    const cardH = (contentH - GAP * (ROWS - 1)) / ROWS

    slice.forEach((table, index) => {
      const col = index % COLS
      const row = Math.floor(index / COLS)
      const x = MARGIN + col * (cardW + GAP)
      const y = MARGIN + row * (cardH + GAP)
      const qr = codes.get(table)
      if (qr) drawCard(ctx, x, y, cardW, cardH, table, qr, logo, brandHex, input.shopNameAr)
    })

    // Guides sit in the middle of the gutters and run the full content height, so the
    // sheet can be trimmed with a ruler or a guillotine without measuring anything.
    const guideXs: number[] = []
    for (let c = 1; c < COLS; c += 1) guideXs.push(MARGIN + c * cardW + (c - 0.5) * GAP)
    const guideYs: number[] = []
    for (let r = 1; r < ROWS; r += 1) guideYs.push(MARGIN + r * cardH + (r - 0.5) * GAP)
    drawCutGuides(ctx, guideXs, guideYs, MARGIN - 10, MARGIN + contentH + 10, MARGIN - 10, CANVAS_W - MARGIN + 10)

    drawFooter(ctx, input, brandHex, MARGIN + contentH + 26)

    pages.push(canvas.toDataURL('image/jpeg', 0.94))
  }

  return pages
}

function jpegBytes(dataUrl: string): Uint8Array {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Wraps one JPEG per page into an A4 PDF. */
function buildPdf(pages: Uint8Array[], width: number, height: number): Blob {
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

  const pageIds = pages.map((_, index) => 3 + index * 3)
  offsets[1] = position
  write('1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n')
  offsets[2] = position
  write(`2 0 obj\n<</Type/Pages/Kids[${pageIds.map((id) => `${id} 0 R`).join(' ')}]/Count ${pages.length}>>\nendobj\n`)

  pages.forEach((jpeg, index) => {
    const pageId = pageIds[index]
    const imageId = pageId + 1
    const contentId = pageId + 2

    offsets[pageId] = position
    write(
      `${pageId} 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE_W} ${PAGE_H}]` +
        `/Resources<</XObject<</Im0 ${imageId} 0 R>>>>/Contents ${contentId} 0 R>>\nendobj\n`,
    )

    offsets[imageId] = position
    write(
      `${imageId} 0 obj\n<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}` +
        `/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>\nstream\n`,
    )
    write(jpeg)
    write('\nendstream\nendobj\n')

    const content = `q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /Im0 Do Q`
    offsets[contentId] = position
    write(`${contentId} 0 obj\n<</Length ${content.length}>>\nstream\n${content}\nendstream\nendobj\n`)
  })

  const total = 3 + pages.length * 3
  const startxref = position
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`
  for (let id = 1; id < total; id += 1) {
    xref += `${String(offsets[id] ?? 0).padStart(10, '0')} 00000 n \n`
  }
  write(xref)
  write(`trailer\n<</Size ${total}/Root 1 0 R>>\nstartxref\n${startxref}\n%%EOF\n`)

  return new Blob(parts as unknown as BlobPart[], { type: 'application/pdf' })
}

export async function tableSheetPdf(input: TableSheetInput): Promise<Blob> {
  const pages = await renderTableSheetPages(input)
  return buildPdf(pages.map(jpegBytes), CANVAS_W, CANVAS_H)
}

/** Hands the sheet to the browser as tables-<slug>.pdf. */
export async function downloadTableSheet(input: TableSheetInput): Promise<void> {
  const blob = await tableSheetPdf(input)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `tables-${input.slug}.pdf`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
}
