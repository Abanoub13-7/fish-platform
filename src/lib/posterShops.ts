/**
 * What one shop puts on the poster template.
 *
 * The template itself (blue ground, amber accent, white code plate, the positions in
 * qrPdf.ts) is the same for every shop, so nothing here may carry another shop's design.
 * Only these per-shop values do: the shop's own dish art and its own line of text. The name
 * and the logo come from the shop's record, not from this file.
 *
 * The dish art is the transparent layer scripts/poster-dish.py writes from that shop's own
 * photo, with its glow and its contact shadow already on it. x and y are where that layer
 * starts on the poster's 2480 x 3508 art board; the script prints them.
 */
export interface PosterArt {
  dish?: { src: string; x: number; y: number }
  /** A lighter copy of the same art for the menu's hero, where 2 MB would be wasteful. */
  hero?: string
  /** The one amber line under the code. */
  line?: string
}

const ART: Record<string, PosterArt> = {
  elkharboutly: {
    dish: { src: '/images/poster/elkharboutly-dish.png', x: 60, y: 51 },
    hero: '/images/poster/elkharboutly-dish-900.webp',
    line: 'امسح وشوف المنيو',
  },
}

export function posterArt(slug: string): PosterArt {
  return ART[slug] ?? {}
}
