import QRCode from 'qrcode'
import { isHexColor, themeVarsFor, varsToHex } from './theme'
import { lookOverridesFor, markFor, printBrandFor } from '../config/shopLook'

/**
 * The printed menu sheet.
 *
 * A single A4 landscape page, built from the same bundle the customer menu reads: the shop
 * block with a QR code to the online menu, then the sections spread over columns, and the
 * footer pinned to the bottom of that one page. It is plain HTML with its own print
 * stylesheet plus a small fitting script, so what is on screen is what comes out of the
 * printer, and the same HTML can be saved as a PDF.
 */

export interface SheetRow {
  name: string
  nameEn: string | null
  /** What the dish is made of, when the shop wrote it down: the reason a platter sells. */
  note: string | null
  half: number | null
  kilo: number
}

export interface SheetSection {
  title: string
  titleEn: string | null
  rows: SheetRow[]
}

/** The sheet's colours, taken from the shop's own palette instead of written into the CSS. */
export interface SheetPalette {
  ink: string
  deep: string
  deepEnd: string
  brand: string
  onBand: string
  muted: string
  line: string
}

export interface SheetInput {
  palette: SheetPalette
  /** The shop's line-art mark, white on transparent: it goes on the blue block, never on paper. */
  markUrl: string | null
  /** Every branch, one short line each: a printed sheet for a chain must not read as one shop. */
  branches: string[]
  shopName: string
  shopNameEn: string | null
  address: string | null
  phone: string | null
  currency: string
  menuUrl: string
  sections: SheetSection[]
}

interface CatalogRow {
  product_id: string
  product_name: string
  product_name_en: string | null
  size: string
  unit_price: number
  category_id: string
  category_name: string
  ingredients?: string | null
  product_sort_order: number
  size_sort_order: number
}

interface Bundle {
  shop: Record<string, unknown>
  catalog: CatalogRow[]
  categories: { id: string; name: string; name_en: string | null; sort_order: number }[]
}

/** The school of small fish from the shop's mark, drawn once and reused on the sheet. */
const WAVE = `<svg viewBox="0 0 100 16" fill="currentColor"><g><ellipse cx="10" cy="9" rx="5" ry="1.9"/><path d="M5.6 9 l-3.2 -2.4 v4.8 Z"/><ellipse cx="34" cy="5" rx="6.4" ry="2.4"/><path d="M28.4 5 l-4 -3 v6 Z"/><ellipse cx="60" cy="10.5" rx="5.4" ry="2"/><path d="M55.2 10.5 l-3.4 -2.6 v5.2 Z"/><ellipse cx="86" cy="6" rx="7" ry="2.6"/><path d="M79.9 6 l-4.4 -3.3 v6.6 Z"/><ellipse cx="114" cy="10" rx="5.6" ry="2.1"/><path d="M109 10 l-3.5 -2.6 v5.2 Z"/><ellipse cx="140" cy="5.5" rx="6.6" ry="2.5"/><path d="M134.2 5.5 l-4.1 -3.1 v6.2 Z"/><ellipse cx="168" cy="10" rx="5.2" ry="1.9"/><path d="M163.4 10 l-3.3 -2.5 v5 Z"/><ellipse cx="194" cy="6.5" rx="6" ry="2.3"/><path d="M188.8 6.5 l-3.8 -2.9 v5.8 Z"/></g></svg>`

/** A colour mixed toward black, for the dark end of a printed band. */
function shade(hex: string, amount: number): string {
  const clean = hex.replace('#', '')
  const parts = [0, 2, 4].map((i) => Math.round(parseInt(clean.slice(i, i + 2), 16) * (1 - amount)))
  return `#${parts.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** Bundle -> the sheet's own model: one row per dish, a kilo price and an optional half. */
export function sheetInputFrom(bundle: Bundle, menuUrl: string): SheetInput {
  const shop = bundle.shop as Record<string, unknown>
  // the sheet carries the shop's own colours, the same ones the page uses
  const brandColor = typeof shop.brand_color === 'string' ? shop.brand_color : null
  const shopId = typeof shop.id === 'string' ? shop.id : typeof shop.slug === 'string' ? shop.slug : undefined
  const vars = themeVarsFor(isHexColor(brandColor) ? brandColor : null, lookOverridesFor(shopId, brandColor, shop.theme_overrides as Record<string, string> | null | undefined))
  const onLook = lookOverridesFor(shopId, brandColor, shop.theme_overrides as Record<string, string> | null | undefined) !== undefined
  const hex = (key: string, fallback: string) => (vars[key] ? varsToHex(vars[key]) : fallback)
  const palette: SheetPalette = {
    ink: hex('ink', '#002044'),
    // the shop's blue as it prints, not as it glows: a full A4 of #000AFF is a heavy ink
    // load that comes out darker and purple-ish on a shop printer
    deep: printBrandFor(shopId, hex('brand', '#002a56'), onLook),
    deepEnd: shade(printBrandFor(shopId, hex('brand', '#0a352f'), onLook), 0.24),
    brand: printBrandFor(shopId, hex('brand', '#002a56'), onLook),
    onBand: hex('brand-82', '#bfe0d6'),
    muted: hex('muted', '#5d6f88'),
    line: hex('line', '#d9e6df'),
  }
  const byCategory = new Map<string, SheetSection>()
  for (const category of [...bundle.categories].sort((a, b) => a.sort_order - b.sort_order)) {
    byCategory.set(category.id, { title: category.name, titleEn: category.name_en, rows: [] })
  }
  const seen = new Map<string, SheetRow>()
  for (const row of bundle.catalog) {
    if (!(row.unit_price > 0)) continue
    const section = byCategory.get(row.category_id)
    if (!section) continue
    const key = `${row.category_id}:${row.product_id}`
    const existing = seen.get(key)
    if (existing) {
      if (row.size_sort_order === 1) existing.half = row.unit_price
      else existing.kilo = row.unit_price
      continue
    }
    const entry: SheetRow = {
      name: row.product_name,
      nameEn: row.product_name_en,
      note: text(row.ingredients),
      half: row.size_sort_order === 1 ? row.unit_price : null,
      kilo: row.size_sort_order === 0 ? row.unit_price : 0,
    }
    seen.set(key, entry)
    section.rows.push(entry)
  }
  const branches = (() => {
    const raw = typeof shop.branches === 'string' ? shop.branches : null
    if (raw) {
      try {
        const parsed: unknown = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          const lines = parsed.flatMap((entry) => {
            if (!entry || typeof entry !== 'object') return []
            const row = entry as Record<string, unknown>
            const name = typeof row.name === 'string' ? row.name.trim() : ''
            const address = typeof row.address === 'string' ? row.address.trim() : ''
            return name || address ? [`${name}${name && address ? ' · ' : ''}${address}`] : []
          })
          if (lines.length) return lines
        }
      } catch {
        // an unreadable column falls back to the shop's own address below
      }
    }
    const address = text(shop.address_ar) ?? text(shop.address)
    return address ? [address] : []
  })()

  return {
    palette,
    markUrl: markFor(shopId),
    branches,
    shopName: text(shop.name_ar) ?? '',
    shopNameEn: text(shop.name_en),
    address: text(shop.address) ?? null,
    phone: text(shop.phone) ?? null,
    currency: text(shop.currency_label) ?? 'جنيه',
    menuUrl,
    sections: [...byCategory.values()].filter((section) => section.rows.length > 0),
  }
}

const esc = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const money = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2))

export async function buildMenuSheetHtml(input: SheetInput): Promise<string> {
  const qr = await QRCode.toDataURL(input.menuUrl, { margin: 1, width: 480, color: { dark: input.palette.deep, light: '#ffffff' } })
  // A shop with a dozen dishes should not print a sheet that is two thirds empty: the type
  // and the row rhythm grow as the dish count falls, and settle back for a long menu.
  const dishCount = input.sections.reduce((total, section) => total + section.rows.length, 0)
  const scale = dishCount <= 10 ? 1.9 : dishCount <= 16 ? 1.5 : dishCount <= 24 ? 1.15 : 0.95
  const columns = dishCount <= 10 ? 2 : dishCount <= 24 ? 3 : 4
  const sections = input.sections
    .map(
      (section) => `
      <section class="sec">
        <h2>${esc(section.title)}${section.titleEn ? `<span>${esc(section.titleEn)}</span>` : ''}</h2>
        <ul>
          ${section.rows
            .map(
              (row) => `
            <li>
              <span class="nm"><span class="n">${esc(row.name)}${row.nameEn ? `<em>${esc(row.nameEn)}</em>` : ''}</span>${row.note ? `<span class="note">${esc(row.note)}</span>` : ''}</span>
              <span class="p">
                ${row.half !== null ? `<span class="half"><b>${money(row.half)}</b> نصف</span>` : ''}
                <span class="kilo"><b>${money(row.kilo)}</b> ${esc(input.currency)}</span>
              </span>
            </li>`,
            )
            .join('')}
        </ul>
      </section>`,
    )
    .join('')

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<title>${esc(input.shopName)} - منيو للطباعة</title>
<style>
  :root {
    --ink: ${input.palette.ink}; --deep: ${input.palette.deep}; --deep-end: ${input.palette.deepEnd};
    --brand: ${input.palette.brand}; --on-band: ${input.palette.onBand};
    --muted: ${input.palette.muted}; --line: ${input.palette.line};
  }
  @page { size: A4 landscape; margin: 0 }
  * { box-sizing: border-box }
  html, body { margin: 0; padding: 0; background: #fff }
  body {
    color: var(--ink);
    font-family: "Cairo", "Noto Kufi Arabic", "Segoe UI", system-ui, sans-serif;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .sheet {
    width: 297mm; height: 207mm; padding: 8mm 9mm 6mm; overflow: hidden;
    display: grid; grid-template-columns: 50mm 1fr; grid-template-rows: 1fr auto;
    gap: 0 6mm;
  }
  .side { grid-row: 1; grid-column: 1; display: flex; flex-direction: column; gap: 6mm }
  .brand {
    border-radius: 6mm; background: linear-gradient(155deg, var(--deep), var(--deep-end));
    color: #fff; padding: 7mm 6mm; text-align: center;
  }
  .brand h1 { margin: 0; font-size: 7.4mm; line-height: 1.15 }
  .brand p { margin: 1.5mm 0 0; font-size: 3.4mm; letter-spacing: .04em; color: var(--on-band); text-transform: uppercase }
  .brand .mark { width: 40mm; display: block; margin: 0 auto 3mm }
  .brand .addr { margin-top: 3mm; display: flex; flex-direction: column; gap: .8mm; font-size: 2.9mm; color: var(--on-band); text-transform: none; letter-spacing: 0 }
  .brand .br { white-space: nowrap }
  .qr { border: .4mm solid var(--line); border-radius: 6mm; padding: 5mm; text-align: center }
  .qr img { width: 34mm; height: 34mm; display: block; margin: 0 auto }
  .qr p { margin: 3mm 0 0; font-size: 3.2mm; color: var(--muted) }
  .cols {
    grid-row: 1; grid-column: 2; min-height: 0; overflow: hidden;
    display: grid; grid-template-columns: repeat(var(--c), minmax(0, 1fr)); gap: 7mm;
  }
  .col { min-width: 0; overflow: hidden; display: flex; flex-direction: column; justify-content: space-between }
  .col > * { flex: 0 0 auto }
  .src { display: none }
  .sec { break-inside: avoid; page-break-inside: avoid }
  .sec h2 {
    white-space: nowrap; margin: 0 0 2.4mm; padding: 2.6mm 4mm; border-radius: 3mm;
    background: var(--deep); color: #fff; font-size: calc(4.6mm * var(--s));
    display: flex; justify-content: space-between; align-items: baseline; gap: 3mm;
  }
  .sec h2 span { font-size: calc(2.8mm * var(--s)); color: var(--on-band); letter-spacing: .08em; text-transform: uppercase; white-space: nowrap }
  ul { list-style: none; margin: 0; padding: 0 }
  li {
    display: flex; justify-content: space-between; align-items: baseline; gap: 3mm;
    padding: calc(3mm * var(--s) + (var(--extra, 0px) / 2)) 1mm; border-bottom: .25mm dotted var(--line); font-size: calc(5mm * var(--s));
  }
  li .n, li .p, .sec h2 span, .sec h2 { flex: 0 0 auto }
  li .nm { display: flex; flex-direction: column; min-width: 0 }
  li .note { white-space: normal; font-size: calc(3.5mm * var(--s)); line-height: 1.32; color: var(--muted); margin-top: .5mm }
  li .n { white-space: nowrap }
  li .n em { display: block; font-style: normal; font-size: calc(2.7mm * var(--s)); color: var(--muted); letter-spacing: .04em }
  li .p { display: flex; gap: 3mm; white-space: nowrap; font-size: calc(3.2mm * var(--s)); color: var(--muted) }
  li .p b { font-size: calc(5.6mm * var(--s)); color: var(--ink) }
  /* the divider between the shop block and the code, in the shop's own blue */
  .wave { display: block; margin: -1mm 0; color: var(--brand); opacity: .9 }
  .wave svg { display: block; width: 100%; height: auto }
  .foot {
    grid-row: 2; grid-column: 1 / -1; align-self: end; margin-top: 4mm; padding-top: 2.5mm;
    border-top: .3mm solid var(--line); display: flex; justify-content: space-between; align-items: center; gap: 6mm;
    font-size: 3mm; color: var(--muted);
  }
</style>
</head>
<body>
  <div class="sheet" style="--s:${scale};--c:${columns}">
    <aside class="side">
      <div class="brand">
        ${input.markUrl ? `<img class="mark" src="${esc(input.markUrl)}" alt="">` : ''}
        <h1>${esc(input.shopName)}</h1>
        ${input.shopNameEn ? `<p>${esc(input.shopNameEn)}</p>` : ''}
        ${input.branches.length ? `<div class="addr">${input.branches.map((line) => `<span class="br">${esc(line)}</span>`).join('')}</div>` : ''}
      </div>
      <span class="wave" aria-hidden="true">${WAVE}</span>
      <div class="qr">
        <img src="${qr}" alt="">
        <p>امسح الكود تشوف المنيو وأسعار النهارده</p>
      </div>
    </aside>
    <main class="cols" id="cols"></main>
    <div class="foot">
      <span>${esc(input.shopName)} · أسعار الأسماك للكيلو · أسعار النهارده وتتغير كل يوم</span>
      <span><span dir="ltr" style="unicode-bidi:isolate">${new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })}</span> · ${esc(input.currency)}</span>
    </div>
  </div>
  <div class="src" id="src">${sections}</div>
<script>
/* Lay the sections out over the columns, then pick the column count and the type size that
   fill this one page best: the footer stays at the bottom, nothing is split, no dish name
   wraps, and whatever height is left over is spread evenly through the rows. */
(function () {
  var sheet = document.querySelector('.sheet');
  var cols = document.getElementById('cols');
  var src = document.getElementById('src');
  var secs = [].slice.call(src.children);
  var start = parseFloat(sheet.style.getPropertyValue('--s')) || 1;
  var chosen = { count: parseInt(sheet.style.getPropertyValue('--c'), 10) || 2, scale: 0.5 };
  var done = false;

  function contentH(cell) {
    var total = 0;
    for (var i = 0; i < cell.children.length; i++) total += cell.children[i].getBoundingClientRect().height;
    return total;
  }

  function build(count) {
    cols.innerHTML = '';
    var cells = [];
    for (var i = 0; i < count; i++) {
      var cell = document.createElement('div');
      cell.className = 'col';
      cols.appendChild(cell);
      cells.push(cell);
    }
    secs.forEach(function (sec) {
      var best = cells[0], shortest = Infinity;
      for (var i = 0; i < cells.length; i++) {
        var h = contentH(cells[i]);
        if (h < shortest - 0.5) { shortest = h; best = cells[i]; }
      }
      best.appendChild(sec.cloneNode(true));
    });
    return cells;
  }

  function overflows(cell) {
    var parts = cell.querySelectorAll('li, h2');
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].scrollWidth > parts[i].clientWidth + 1) return true;
    }
    return false;
  }

  function fits(cells) {
    var availH = cols.clientHeight;
    for (var i = 0; i < cells.length; i++) {
      if (contentH(cells[i]) > availH + 1) return false;
      if (overflows(cells[i])) return false;
    }
    return true;
  }

  function bestScaleFor(count) {
    var lo = 0.45, hi = start, best = 0;
    sheet.style.setProperty('--c', count);
    for (var step = 0; step < 11; step++) {
      var mid = (lo + hi) / 2;
      sheet.style.setProperty('--s', mid);
      if (fits(build(count))) { best = mid; lo = mid; } else { hi = mid; }
    }
    return best;
  }

  function fill() {
    var availH = cols.clientHeight;
    var cells = [].slice.call(cols.children);
    cells.forEach(function (cell) {
      var rows = cell.querySelectorAll('li').length;
      cell.style.setProperty('--extra', '0px');
      if (!rows) return;
      var slack = availH - contentH(cell);
      if (slack > 4) cell.style.setProperty('--extra', Math.max(0, slack - 2) / rows + 'px');
    });
  }

  function fit() {
    var candidates = [2, 3, 4].filter(function (n) { return n <= secs.length; });
    if (!candidates.length) candidates = [1];
    var pick = { count: candidates[0], scale: 0 };
    candidates.forEach(function (n) {
      var s = bestScaleFor(n);
      if (s > pick.scale + 0.02) pick = { count: n, scale: s };
    });
    chosen = pick;
    sheet.style.setProperty('--c', pick.count);
    sheet.style.setProperty('--s', pick.scale);
    build(pick.count);
    fill();
    done = true;
    window.__sheetFitted = true;
  }

  function run() { if (!done) fit(); }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(run); else run();
  window.addEventListener('load', run);
})();
</script>
</body>
</html>`
}
