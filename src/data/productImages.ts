import type { Product } from '../types/menu'

export type ImageMatch = 'dedicated' | 'shared' | 'approximate'

export interface ProductImageSource {
  url: string
  credit: string
  match: ImageMatch
}

const directImage = (url: string, credit: string, match: ImageMatch = 'dedicated'): ProductImageSource => ({
  url,
  credit,
  match,
})

const ASSETS = {
  grilled: directImage('/images/cat-grilled.jpg', 'Platform placeholder art', 'dedicated'),
  fried: directImage('/images/cat-fried.jpg', 'Platform placeholder art', 'dedicated'),
  sides: directImage('/images/cat-sides.jpg', 'Platform placeholder art', 'dedicated'),
} as const

const FALLBACK = ASSETS.grilled

/** One visual asset per top-level menu category. The customer menu shows a category
 * image at the head of each section; individual products carry no photo, which is why
 * this module no longer imports the whole static menu to build a per-product map. */
const CATEGORY_IMAGES: Record<string, ProductImageSource> = {
  grilled: ASSETS.grilled,
  fried: ASSETS.fried,
  sides: ASSETS.sides,
}

/** Photos that are good enough to stand behind a category title, keyed by plain name.
 * A category with no entry gets the icon-and-gradient treatment instead of a weak photo. */
const CATEGORY_PHOTOS: Record<string, string> = {
  grilled: '/images/cat-grilled.jpg',
  fried: '/images/cat-fried.jpg',
}

export function getCategoryPhoto(categoryId: string): string | null {
  const plain = categoryId.replace(/^cat_/, '')
  return CATEGORY_PHOTOS[categoryId] ?? CATEGORY_PHOTOS[plain] ?? null
}

export function getCategoryImage(categoryId: string): ProductImageSource {
  // Category ids come from the database, so they carry the row prefix (cat_grilled).
  const plain = categoryId.replace(/^cat_/, '')
  return CATEGORY_IMAGES[categoryId] ?? CATEGORY_IMAGES[plain] ?? FALLBACK
}

/** Kept for callers that only have a product in hand: the section's own image is used. */
export function getFallbackProductImage(): ProductImageSource {
  return FALLBACK
}

export type { Product }
