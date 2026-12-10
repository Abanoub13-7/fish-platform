import {
  CookingPot,
  Fish,
  Salad,
  Sandwich,
  Shell,
  Snowflake,
  Soup,
  Utensils,
  Waves,
  type LucideIcon,
} from 'lucide-react'

export interface CategoryVisual {
  icon: LucideIcon
  /** Tailwind gradient classes — purely decorative, never used to convey information. */
  gradient: string
}

/**
 * The mark beside a section's name. A fish shop gets a fish, never a drink:
 * the fallback is a fish too, so a section the map does not know still reads
 * as part of this menu instead of borrowing another shop's icon.
 */
const DEFAULT_VISUAL: CategoryVisual = { icon: Fish, gradient: 'from-brand to-brand-strong' }

/**
 * Keyed by full category id first, then by its bare suffix, so a shop whose ids
 * carry a different prefix still gets the right mark (see data/categoryPhotos.ts).
 * Decorative only: it never decides a product's name, price or availability.
 */
const VISUALS: Record<string, CategoryVisual> = {
  'fresh-fish': { icon: Fish, gradient: 'from-sky-700 to-blue-900' },
  frozen: { icon: Snowflake, gradient: 'from-cyan-600 to-blue-900' },
  shellfish: { icon: Shell, gradient: 'from-orange-500 to-rose-800' },
  'rice-salads': { icon: Salad, gradient: 'from-emerald-600 to-teal-900' },
  salted: { icon: Waves, gradient: 'from-teal-600 to-cyan-900' },
  tagines: { icon: CookingPot, gradient: 'from-amber-700 to-red-900' },
  soups: { icon: Soup, gradient: 'from-orange-500 to-amber-800' },
  platters: { icon: Utensils, gradient: 'from-blue-700 to-indigo-950' },
  sandwiches: { icon: Sandwich, gradient: 'from-amber-500 to-orange-800' },
}

const BY_CATEGORY: Record<string, string> = {
  elkharboutly_cat_tazga: 'fresh-fish',
  elkharboutly_cat_mogamadat: 'frozen',
  elkharboutly_cat_fosforiat: 'shellfish',
  elkharboutly_cat_roz: 'rice-salads',
  elkharboutly_cat_momalhat: 'salted',
  elkharboutly_cat_tawagen: 'tagines',
  elkharboutly_cat_shorba: 'soups',
  elkharboutly_cat_sawany: 'platters',
  elkharboutly_cat_sandawitsh: 'sandwiches',
}

export function getCategoryVisual(key: string | undefined): CategoryVisual {
  if (!key) return DEFAULT_VISUAL
  const slug = BY_CATEGORY[key] ?? key.split('_').pop() ?? ''
  return VISUALS[slug] ?? DEFAULT_VISUAL
}
