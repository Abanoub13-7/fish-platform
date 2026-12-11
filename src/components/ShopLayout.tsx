import { Outlet } from 'react-router-dom'
import { CartProvider } from '../context/CartContext'
import { useShopState } from '../context/ShopContext'
import { defaultShopPath } from '../lib/shopPath'
import { useLanguage } from '../lib/language'
import ShopUnavailable from './ShopUnavailable'

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-c-ink px-6 text-center text-c-bg-deep">
      {children}
    </div>
  )
}

/** Gate for every /s/<slug>/... page: nothing renders until the shop is known, and the cart is per shop. */
export default function ShopLayout() {
  const state = useShopState()
  const { t } = useLanguage()

  if (state.status === 'loading') return <Centered><p className="text-sm text-c-ink-faint">{t('loadingShort')}</p></Centered>

  if (state.status === 'missing') {
    return (
      <Centered>
        <p className="font-display text-xl font-bold">{t('shopMissingTitle')}</p>
        <p className="mt-2 text-sm text-c-ink-faint">{t('shopMissingBody')}</p>
        <a href={defaultShopPath()} className="mt-4 rounded-full bg-c-success px-4 py-2 text-sm font-bold text-white">{t('openMenu')}</a>
      </Centered>
    )
  }

  // Past the grace on an expired or suspended plan the shop is not served: one plain
  // page, no menu and no cart, and nothing that looks like a broken shop.
  if (state.status === 'unavailable') {
    return (
      <ShopUnavailable
        nameAr=""
        nameEn={null}
        phone={null}
        message="المحل مش متاح دلوقتي. صاحبه محتاج يجدّد اشتراكه عشان المنيو ترجع تاني."
      />
    )
  }

  if (state.status === 'error') {
    return (
      <Centered>
        <p className="font-display text-xl font-bold">{t('shopLoadFailedTitle')}</p>
        <p className="mt-2 text-sm text-c-ink-faint">{t('shopLoadFailedBody')}</p>
        <button type="button" onClick={state.retry} className="mt-4 rounded-full bg-c-success px-4 py-2 text-sm font-bold text-white">{t('tryAgain')}</button>
      </Centered>
    )
  }

  // key: switching shops remounts the cart, so a cart never crosses shops.
  return (
    <CartProvider key={state.shop.id}>
      <Outlet />
    </CartProvider>
  )
}
