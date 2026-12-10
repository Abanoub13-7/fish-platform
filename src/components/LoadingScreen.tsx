import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useShopIfReady } from '../context/ShopContext'

/**
 * The first screen, on the platform's own mark.
 *
 * It ends when the page it is covering is ready, not on a clock: the floor of 520ms is
 * only there so the mark and its three bars can resolve, and the 2.6s ceiling is there so
 * a slow backend can never hold a guest on a splash. The image is 23 KB with its size
 * declared, decoded off the main thread, so the screen costs no layout shift and blocks
 * nothing the menu needs.
 */
export default function LoadingScreen() {
  const shop = useShopIfReady()
  const onShopPage = /^\/s\//.test(useLocation().pathname)
  const [visible, setVisible] = useState(true)
  const [floorDone, setFloorDone] = useState(false)
  const [capReached, setCapReached] = useState(false)

  useEffect(() => {
    const floor = window.setTimeout(() => setFloorDone(true), 520)
    const cap = window.setTimeout(() => setCapReached(true), 2600)
    return () => {
      window.clearTimeout(floor)
      window.clearTimeout(cap)
    }
  }, [])

  // A shop page is ready when its shop has loaded; the platform's own pages have no shop
  // to wait for, so for them the floor is the whole wait.
  const pageReady = onShopPage ? Boolean(shop) : true
  const leaving = (pageReady && floorDone) || capReached

  useEffect(() => {
    if (!leaving) return
    // The mark is the last thing on the splash: the layer is removed whole, in one frame,
    // and the page fades up from its own background underneath. Nothing is ever half a
    // splash - no lone bar, no page showing through the mark, no two lockups colliding.
    document.documentElement.classList.add('page-in')
    setVisible(false)
  }, [leaving])

  if (!visible) return null

  return (
    <div
      className="brand-splash"
      role="status"
      aria-label="جارٍ تجهيز المنيو"
      aria-live="polite"
    >
      <div className="brand-splash__content">
        <div className="brand-splash__logo-wrap">
          <img
            src="/brand/platform-lockup-sm.webp"
            alt="fish-menu"
            width={320}
            height={229}
            className="brand-splash__logo brand-lockup-sm"
            fetchPriority="high"
            decoding="async"
          />
        </div>
        <span className="brand-splash__bars" aria-hidden="true"><span /><span /><span /></span>
        {/* The lockup already carries the wordmark, so this line is the shop's name and
            nothing else: on the platform's own pages it is not printed at all. */}
        {onShopPage && shop?.name_ar ? <p className="brand-splash__title">{shop.name_ar}</p> : null}
        <p className="brand-splash__subtitle">بنحضّرلك الطعم اللي تحبه...</p>
      </div>
    </div>
  )
}
