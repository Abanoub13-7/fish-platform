/**
 * The photo that opens each category, one file per category.
 *
 * Swapping a picture is a file swap: replace public/categories/<slug>.jpg and its
 * -640 copy, and the menu changes. Nothing here needs editing, and no photo is
 * baked into the bundle, so the owner can send a new one any day.
 */
const PHOTOS: Record<string, string> = {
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

/** The same nine slugs by their bare name, for a shop whose ids carry a different prefix. */
const BY_SUFFIX: Record<string, string> = {
  tazga: 'fresh-fish',
  mogamadat: 'frozen',
  fosforiat: 'shellfish',
  roz: 'rice-salads',
  momalhat: 'salted',
  tawagen: 'tagines',
  shorba: 'soups',
  sawany: 'platters',
  sandawitsh: 'sandwiches',
}

export function categoryPhoto(categoryId: string): string | null {
  const slug = PHOTOS[categoryId] ?? BY_SUFFIX[categoryId.split('_').pop() ?? '']
  return slug ? `/categories/${slug}.jpg` : null
}

/** The 640-wide copy for phones, so a category banner is not a 1200px download. */
export function categoryPhotoSmall(categoryId: string): string | null {
  const full = categoryPhoto(categoryId)
  return full ? full.replace(/\.jpg$/, '-640.jpg') : null
}
