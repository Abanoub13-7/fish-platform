
import { useShopIfReady, useStoreConfig } from '../context/ShopContext'
import SchoolOfFish from './SchoolOfFish'

export default function Footer() {
  const storeConfig = useStoreConfig()
  const shop = useShopIfReady()

  return (
    // The contact block above already carries the mark, the branches and the numbers: the
    // footer closes the page with the school of fish and the name, and repeats none of it.
    <footer className="mt-2 bg-paper-93 px-4 pb-8 pt-2">
      <SchoolOfFish className="mb-5 w-full text-brand/30" count={10} />
      <div className="mx-auto max-w-6xl text-center">
        <p className="font-display text-lg font-bold text-brand-strong">{storeConfig.nameAr}</p>
        {storeConfig.nameEn && storeConfig.nameEn !== storeConfig.nameAr && (
          <p className="mb-2 text-[11px] tracking-wide text-muted-40">{storeConfig.nameEn}</p>
        )}
        {shop?.description ? <p className="mx-auto mb-4 max-w-md text-xs leading-6 text-muted-50">{shop.description}</p> : null}
      </div>
    </footer>
  )
}
