import { MapPin, MessageCircle, Phone } from 'lucide-react'
import { useShopIfReady, useStoreConfig } from '../context/ShopContext'
import { useLanguage } from '../lib/language'

/**
 * The shop's address and phones, for the customer menu.
 *
 * The frame is the octagon the shop's own mark uses around its numbers, and the block is
 * one card: every branch on its own line, so a customer in Makkah is never shown the
 * Beheira address as if it were the shop, and every number a tap away. A shop with
 * nothing to put in it renders nothing at all - no empty map box, no dead card.
 */
const OCTAGON = 'polygon(8% 0, 92% 0, 100% 16%, 100% 84%, 92% 100%, 8% 100%, 0 84%, 0 16%)'

export default function StoreInfo() {
  const shop = useShopIfReady()
  const config = useStoreConfig()
  const { t, pick } = useLanguage()

  const branches = config.branches.filter((branch) => branch.name || branch.address)
  const phones = config.phones.filter((phone) => phone.number)
  if (!branches.length && !phones.length) return null

  return (
    <section id="store-info" className="mx-auto w-full max-w-3xl scroll-mt-36 px-4 pb-14 pt-6 sm:px-6">
      <div className="mb-5 text-center">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-brand-strong">{t('ourBranches')}</p>
        <h2 className="mt-1.5 font-display text-[22px] font-extrabold leading-tight text-ink sm:text-2xl">
          {pick('Address and phone', 'العنوان والتليفون')}
        </h2>
      </div>

      <div className="bg-brand p-[2px]" style={{ clipPath: OCTAGON }}>
        <div className="bg-white px-8 py-7 sm:px-12 sm:py-9" style={{ clipPath: OCTAGON }}>
          {branches.length > 0 && (
            <ul className="divide-y divide-line">
              {branches.map((branch) => (
                <li key={`${branch.name}-${branch.address}`} className="flex items-start gap-3 py-3.5 first:pt-0 last:pb-0">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand-strong" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="font-display text-[15px] font-extrabold leading-6 text-ink">{branch.name}</p>
                    {branch.address ? (
                      <p className="text-[13px] font-medium leading-6 text-muted [overflow-wrap:anywhere]">{branch.address}</p>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {phones.length > 0 && (
            <div className={`grid gap-2 ${phones.length > 1 ? 'sm:grid-cols-2' : ''} ${branches.length ? 'mt-6' : ''}`}>
              {phones.map((phone) => {
                const digits = phone.number.replace(/\D/g, '')
                return phone.whatsapp ? (
                  <a
                    key={phone.number}
                    href={`https://wa.me/${digits.startsWith('0') ? `2${digits}` : digits}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-brand px-4 text-[13.5px] font-extrabold text-on-brand transition-colors hover:bg-brand-29 active:scale-[0.98]"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                    <span dir="ltr" className="tabular-nums">{phone.number}</span>
                    <span className="text-[11px] font-bold opacity-80">{t('whatsapp')}</span>
                  </a>
                ) : (
                  <a
                    key={phone.number}
                    href={`tel:${digits}`}
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-brand-82 bg-brand-96 px-4 text-[13.5px] font-extrabold text-brand-strong transition-colors hover:bg-brand-92 active:scale-[0.98]"
                  >
                    <Phone className="h-4 w-4" aria-hidden="true" />
                    <span dir="ltr" className="tabular-nums">{phone.number}</span>
                  </a>
                )
              })}
            </div>
          )}

          {shop?.name_en ? (
            <p className="mt-5 text-center text-[10.5px] font-bold uppercase tracking-[0.18em] text-muted-61">{shop.name_en}</p>
          ) : null}
        </div>
      </div>
    </section>
  )
}
