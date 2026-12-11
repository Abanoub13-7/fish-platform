import { useEffect, useState } from 'react'

/**
 * The cashier's refusal of a waiting order, with the reason the shop gives.
 *
 * A cancelled order is closed for good, so the reason is not optional here: the four
 * usual ones are one tap each, and «سبب تاني» opens a line to write it. The order's own
 * code is in the title, so nobody cancels the wrong card.
 */

const QUICK_REASONS = ['العميل مش بيرد', 'العميل لغى الطلب', 'الأصناف خلصت', 'بره منطقة التوصيل']

type Props = {
  displayCode: string
  busy: boolean
  error: string | null
  onClose: () => void
  onConfirm: (reason: string) => void
}

export default function ReviewOrderDialog({ displayCode, busy, error, onClose, onConfirm }: Props) {
  const [other, setOther] = useState('')
  const [picked, setPicked] = useState<string | null>(null)

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const finalReason = (picked === '__other' ? other : picked ?? '').trim()

  return (
    <div dir="rtl" className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 px-3 pb-3 sm:items-center sm:pb-0" role="dialog" aria-modal="true" aria-labelledby="review-order-title">
      <div className="w-full max-w-sm rounded-[22px] border border-white/10 bg-[#001c3d] p-4 shadow-xl">
        <h2 id="review-order-title" className="text-[15px] font-extrabold text-[#eef3fb]">
          إلغاء الطلب <span dir="ltr" className="text-[#ffb4b4]">{displayCode}</span>
        </h2>
        <p className="mt-1 text-[12px] leading-5 text-[#9fb3cf]">
          الطلب هيتقفل ومش هيروح للمطبخ. اختار السبب — بيتسجل مع الطلب.
        </p>

        <div className="mt-3 grid gap-1.5">
          {QUICK_REASONS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setPicked(option)}
              aria-pressed={picked === option}
              className={`min-h-10 rounded-xl border px-3 text-right text-[12.5px] font-bold transition ${
                picked === option
                  ? 'border-[#fc7c01] bg-[#fc7c01]/15 text-[#ffdcb4]'
                  : 'border-white/10 bg-white/[0.04] text-[#cfe0f5]'
              }`}
            >
              {option}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPicked('__other')}
            aria-pressed={picked === '__other'}
            className={`min-h-10 rounded-xl border px-3 text-right text-[12.5px] font-bold transition ${
              picked === '__other'
                ? 'border-[#fc7c01] bg-[#fc7c01]/15 text-[#ffdcb4]'
                : 'border-white/10 bg-white/[0.04] text-[#cfe0f5]'
            }`}
          >
            سبب تاني
          </button>
        </div>

        {picked === '__other' && (
          <input
            value={other}
            onChange={(event) => setOther(event.target.value)}
            placeholder="اكتب السبب"
            className="mt-2 min-h-11 w-full rounded-xl border border-white/15 bg-[#00132e]/70 px-3 text-[12.5px] font-bold text-[#eef3fb] placeholder:text-[#6f83a0]"
          />
        )}

        {error && <p className="mt-2 rounded-xl border border-[#ff6b6b]/40 bg-[#ff6b6b]/10 px-3 py-2 text-[12px] font-bold text-[#ffb4b4]">{error}</p>}

        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-11 flex-1 rounded-xl border border-white/15 text-[12.5px] font-extrabold text-[#cfe0f5] disabled:opacity-40"
          >
            رجوع
          </button>
          <button
            type="button"
            disabled={busy || !finalReason}
            onClick={() => onConfirm(finalReason)}
            className="min-h-11 flex-1 rounded-xl bg-[#ff6b6b] text-[12.5px] font-extrabold text-[#2b0b0b] disabled:opacity-40"
          >
            {busy ? 'بيلغي...' : 'إلغاء الطلب'}
          </button>
        </div>
      </div>
    </div>
  )
}
