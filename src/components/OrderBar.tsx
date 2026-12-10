import { MessageCircle, Phone } from 'lucide-react'
import { useShopIfReady, useStoreConfig } from '../context/ShopContext'
import { useLanguage } from '../lib/language'
import { whatsappDigits } from '../lib/orderMessage'

/**
 * The order action, on screen for the whole menu.
 *
 * The shop's numbers used to sit at the bottom of the page, under the branches, which is
 * the one place a guest reading the middle of a long menu never is. This bar keeps the two
 * ways of ordering a tap away, and it reads its numbers from the same record the bottom
 * block does, so there is one place to change them.
 */
export default function OrderBar() {
  const shop = useShopIfReady()
  const config = useStoreConfig()
  const { t } = useLanguage()

  const phones = config.phones.filter((phone) => phone.number)
  if (!phones.length) return null

  const whatsapp = phones.find((phone) => phone.whatsapp) ?? phones[0]
  const dial = phones.find((phone) => !phone.whatsapp) ?? phones[0]
  const shopName = config.nameAr || shop?.name_ar || ''
  // The order itself goes to the kitchen board, not to a chat: this bar is only the two
  // ways to reach the shop while reading the menu.
  const greeting = `السلام عليكم، عندي سؤال عن منيو ${shopName}`.trim()

  return (
    <div data-order-bar className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2 backdrop-blur">
      <div className="mx-auto flex w-full max-w-2xl items-center gap-2">
        <a
          href={`https://wa.me/${whatsappDigits(whatsapp.number)}?text=${encodeURIComponent(greeting)}`}
          target="_blank"
          rel="noreferrer"
          className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-brand px-4 text-[14px] font-extrabold text-on-brand active:scale-[0.98]"
        >
          <MessageCircle className="h-4.5 w-4.5" aria-hidden="true" />
          {t('whatsapp')}
        </a>
        <a
          href={`tel:${dial.number.replace(/\D/g, '')}`}
          className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full border border-brand-82 bg-brand-96 px-4 text-[14px] font-extrabold text-brand-strong active:scale-[0.98]"
        >
          <Phone className="h-4.5 w-4.5" aria-hidden="true" />
          {t('call')}
        </a>
      </div>
    </div>
  )
}
