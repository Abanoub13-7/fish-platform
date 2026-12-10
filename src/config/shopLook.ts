import type { ThemeVars } from '../lib/theme'

/**
 * A shop's own look, kept in one place.
 *
 * The platform derives a palette from the shop's single brand colour, which is right for a
 * shop that only picks a colour. A shop that arrives with a finished identity (a poster, a
 * mark, its own blue) needs the whole set, not one derived guess: this is where that set
 * lives, keyed by shop id, and it is laid over the derived palette before anything renders.
 * Only tokens that exist in the palette are used, so a typo here can never break a page.
 */
export const SHOP_LOOKS: Record<string, Record<string, string>> = {
  // أسماك الخربوطلي: the poster's blue, white line art on it, and a page that stays paper.
  elkharboutly: {
    brand: '#000AFF',
    'brand-strong': '#0013C4',
    // a large flat #000AFF vibrates on a phone; the panel carries a deeper royal instead
    hero: '#0A2A8C',
    'on-hero': '#FFFFFF',
    'on-brand': '#FFFFFF',
    'on-accent': '#FFFFFF',
    'brand-17': '#04102E',
    'brand-19': '#061555',
    'brand-24': '#081A6B',
    'brand-29': '#0A1E8F',
    'brand-34': '#23409B',
    'brand-78': '#A9BAFF',
    'brand-82': '#C6D3FA',
    'brand-88': '#DCE5FF',
    'brand-89': '#DEE7FF',
    'brand-92': '#E5ECFF',
    'brand-92b': '#E8EDFB',
    'brand-92bb': '#E6ECFF',
    'brand-93': '#E8EEFF',
    'brand-93b': '#EAEFFC',
    'brand-94': '#EDF2FF',
    'brand-94b': '#EDF1FE',
    'brand-96': '#F3F6FF',
    'brand-98': '#F8FAFF',
    accent: '#000AFF',
    'accent-51': '#0013C4',
    'accent-67': '#1B2AFF',
    'accent-73': '#B9C6FF',
    'accent-74': '#C9D4FF',
    'accent-80': '#A9BAFF',
    'accent-84': '#C2D0FF',
    'accent-93': '#EDF2FF',
    'accent-94': '#F0F4FF',
    'accent-95': '#EDF2FF',
    'accent-96': '#F2F6FF',
    'accent-98': '#F8FAFF',
    'accent-98b': '#F9FBFF',
    'accent-98bb': '#F8FAFF',
    'accent-99': '#FBFDFF',
    'accent-ink': '#0013C4',
    'accent-ink-36': '#00129E',
    'accent-ink-38': '#0014A8',
    'accent-ink-42': '#0013B4',
    'accent-ink-44': '#0013BC',
    ink: '#0B1B3D',
    muted: '#4F5D7A',
    'muted-35': '#3E4B66',
    'muted-36': '#40506C',
    'muted-40': '#495774',
    'muted-42': '#4B5976',
    'muted-43': '#4C5A77',
    'muted-43b': '#4D5B78',
    'muted-43bb': '#4E5C79',
    'muted-47': '#556380',
    'muted-50': '#5B6986',
    'muted-55': '#67748F',
    'muted-55b': '#68758F',
    'muted-61': '#7B87A0',
    'muted-64': '#818DA5',
    paper: '#FFFFFF',
    'paper-90': '#F0F3FB',
    'paper-91': '#F2F5FC',
    'paper-92': '#F2F5FD',
    'paper-92b': '#F3F5FB',
    'paper-93': '#F4F7FE',
    'paper-93b': '#F3F6FC',
    'paper-93bb': '#F2F5FB',
    'paper-95': '#F6F8FE',
    'paper-95b': '#F7F9FE',
    'paper-95bb': '#F7F9FE',
    'paper-97': '#FAFBFF',
    line: '#DCE5F7',
    'line-81': '#C9D5EE',
    'line-83': '#D2DDF3',
    'line-85': '#D7E1F6',
    'line-86': '#DFE7F8',
    'line-86b': '#E0E8F9',
    'line-88': '#E4EBFA',
    frame: '#EDF2FF',
  },
}

/**
 * The look a shop carries in code, if it has one - and only while the shop is still on it.
 *
 * The code look is where a shop starts. The moment its colour is changed on the dashboard,
 * or any sub-colour is saved, what the dashboard stored is the whole truth and this set
 * stops being laid over it. Without that rule a saved colour changed nothing on the menu,
 * because every token here sat on top of it.
 */
export function lookOverridesFor(
  shopId: string | null | undefined,
  brandColor?: string | null,
  savedOverrides?: Record<string, string> | null,
): ThemeVars | undefined {
  if (!shopId) return undefined
  const look = SHOP_LOOKS[shopId]
  if (!look) return undefined
  if (savedOverrides && Object.keys(savedOverrides).length) return undefined
  if (brandColor && brandColor.toLowerCase() !== look.brand.toLowerCase()) return undefined
  return look
}

/** True while a shop still wears the look it came with. */
export function onCodeLook(
  shopId: string | null | undefined,
  brandColor?: string | null,
  savedOverrides?: Record<string, string> | null,
): boolean {
  return lookOverridesFor(shopId, brandColor, savedOverrides) !== undefined
}

/**
 * The line-art mark a shop prints on its own sheet. It is white on transparent, so it only
 * ever goes on the shop's colour, never on paper.
 */
export const SHOP_MARKS: Record<string, string> = {
  elkharboutly: '/brand/kharboutly-shark.png',
}

export function markFor(shopId: string | null | undefined): string | null {
  if (!shopId) return null
  return SHOP_MARKS[shopId] ?? null
}

/**
 * The round badge a shop wears in its header.
 *
 * A shop that uploads a poster as its logo gets a tile full of small print in the
 * header, which reads as a smudge at 40px. This is the same mark rebuilt as a
 * sticker: the shop's own shark on a white disc, so the shape still reads when it
 * is the size of a thumbnail. A shop without one keeps the logo it uploaded.
 */
export const SHOP_BADGES: Record<string, string> = {
  elkharboutly: '/brand/kharboutly-badge.png',
}

export function badgeFor(shopId: string | null | undefined, logoUrl?: string | null): string | null {
  if (!shopId) return null
  // a logo uploaded from the dashboard replaces the built-in badge
  if (logoUrl && !logoUrl.includes('kharboutly_logo')) return null
  return SHOP_BADGES[shopId] ?? null
}

/**
 * The shop's colour as it prints. #000AFF is a screen blue: over a whole A4 it is a very
 * heavy ink load and comes out darker and slightly purple on a shop printer. The poster
 * itself photographs around #1B49AB, so that is what the sheet uses; the screen keeps the
 * exact brand blue.
 */
export const SHOP_PRINT_BRAND: Record<string, string> = {
  elkharboutly: '#1B49AB',
}

export function printBrandFor(shopId: string | null | undefined, fallback: string, onLook = true): string {
  if (!shopId || !onLook) return fallback
  return SHOP_PRINT_BRAND[shopId] ?? fallback
}
