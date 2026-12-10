import { useCallback, useEffect, useState } from 'react'
import { buildLiveCategories, getCatalog, getMenuCategories, getMenuSizeLabels, type MenuCategory } from '../lib/catalog'
import { clearMenuBundle } from '../lib/menuBundle'
import { loadMenuSnapshot, saveMenuSnapshotMenu } from '../lib/menuSnapshot'
import { getActiveShopId } from '../lib/shop'
import { backend } from '../backend'
import type { Category } from '../types/menu'

/**
 * The shop's menu: the live one when the database answers, and otherwise the copy this
 * phone saved on an earlier visit.
 *
 * The saved copy is never presented as the live menu. `savedAt` is the time of the read
 * it came from, and the page shows it, so a guest who has no connection sees an honest
 * «منيو محفوظ من آخر زيارة» instead of a menu that looks current.
 */
export function useLiveMenu() {
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** When the shown menu is a saved copy, the moment it was read. Null for the live one. */
  const [savedAt, setSavedAt] = useState<number | null>(null)

  const refresh = useCallback(async () => {
    try {
      setError(null)
      // Category metadata is optional: a missing RPC (for example when the
      // migration is not applied yet) must not take down the live menu that
      // getCatalog() provides.
      const [rows, managedCategories, sizeLabels] = await Promise.all([
        getCatalog(),
        getMenuCategories().catch((err: unknown) => {
          if (import.meta.env.DEV) console.warn('get_menu_categories is unavailable, falling back to the static categories:', err)
          return [] as MenuCategory[]
        }),
        getMenuSizeLabels().catch(() => ({}) as Record<string, string>),
      ])
      // The built-in menu is now only a stand-in for a shop whose catalog came back empty
      // (an offline copy, or a shop that has not loaded anything yet). It is imported on
      // demand, so the 18 KB of static menu never travels to a visitor who has the live one.
      // A dish with no price today is not on the menu yet: showing it would put «0 جنيه»
      // in front of a guest. The owner's prices decide what a shop has to sell today.
      const priced = rows.filter((row) => Number(row.unit_price) > 0)
      let fallback: Category[] = []
      // The built-in menu only stands in for a preview with no database at all. A real
      // shop whose prices are not in yet shows an empty menu, never another shop's dishes.
      if (priced.length === 0 && !backend.configured) fallback = (await import('../data/menu')).menu
      // A section with nothing to sell is not a section: an empty header under the hero
      // reads as a broken page.
      const built = buildLiveCategories(priced, fallback, managedCategories, sizeLabels)
      setCategories(
        built.filter((category) =>
          (category.products?.length ?? 0) > 0 ||
          (category.subcategories ?? []).some((sub) => sub.products.length > 0),
        ),
      )
      setSavedAt(null)
      // Saved after the page has its menu, never before: a failed save costs the offline
      // copy and nothing else.
      if (priced.length > 0) {
        saveMenuSnapshotMenu(getActiveShopId(), { catalog: rows, categories: managedCategories, sizeLabels })
      }
    } catch (err) {
      if (backend.configured) {
        // No database answer: a shop this phone has already opened keeps its menu,
        // clearly marked as the copy from that visit.
        const saved = loadMenuSnapshot(getActiveShopId())
        if (saved && saved.catalog.length > 0) {
          setCategories(buildLiveCategories(saved.catalog, [], saved.categories, saved.sizeLabels))
          setSavedAt(saved.at)
          setError(null)
        } else {
          setCategories([])
          setError(err instanceof Error ? err.message : 'تعذر تحميل المنيو الحالية')
        }
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    // Coming back to the tab asks the database again, so the cached bundle is dropped first.
    const onFocus = () => { clearMenuBundle(); void refresh() }
    // The connection came back: replace the saved copy with the live menu straight away.
    const onOnline = () => { clearMenuBundle(); void refresh() }
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onOnline)
    }
  }, [refresh])

  return { categories, loading, error, refresh, savedAt }
}
