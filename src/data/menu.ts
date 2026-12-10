import type { Category, Product } from '../types/menu'
import { demoCatalog, demoCategories } from './demo'

/**
 * The built-in catalog, used only when no backend answers: the offline copy a phone
 * shows, and the fallback the admin screens open with. The live menu always comes
 * from the backend (see src/backend); this file must never be the source of truth.
 *
 * It is generated from the same demo rows the fixtures backend serves, so the two
 * cannot drift apart while the platform is being built.
 */

function buildCategories(): Category[] {
  return demoCategories.map((category) => {
    const products = new Map<string, Product>()
    for (const row of demoCatalog) {
      if (row.category_id !== category.id) continue
      let product = products.get(row.product_id)
      if (!product) {
        product = {
          id: row.product_id,
          name: row.product_name,
          nameEn: row.product_name_en ?? undefined,
          sizes: [],
        }
        products.set(row.product_id, product)
      }
      product.sizes.push({ label: row.size, price: row.unit_price })
    }
    return {
      id: category.id,
      name: category.name,
      nameEn: category.name_en ?? undefined,
      products: [...products.values()],
    }
  })
}

export const menu: Category[] = buildCategories()

export interface SearchableProduct {
  product: Product
  categoryId: string
  categoryName: string
  categoryNameEn?: string
  subcategoryId?: string
  subcategoryName?: string
  subcategoryNameEn?: string
}

export function getAllProducts(): SearchableProduct[] {
  const out: SearchableProduct[] = []
  for (const cat of menu) {
    if (cat.products) {
      for (const product of cat.products) {
        out.push({ product, categoryId: cat.id, categoryName: cat.name, categoryNameEn: cat.nameEn })
      }
    }
    if (cat.subcategories) {
      for (const sub of cat.subcategories) {
        for (const product of sub.products) {
          out.push({
            product,
            categoryId: cat.id,
            categoryName: cat.name,
            categoryNameEn: cat.nameEn,
            subcategoryId: sub.id,
            subcategoryName: sub.name,
          })
        }
      }
    }
  }
  return out
}
