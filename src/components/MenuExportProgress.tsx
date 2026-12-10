import { useEffect, useState } from 'react'

/**
 * Covers the screen from the moment the export is pressed until the preview opens or the
 * attempt fails. The seconds tick every second and the bar keeps sliding, so a 20 to 30
 * second wait never looks like a frozen page.
 */
interface MenuExportProgressProps {
  shopName: string
  failure: string | null
  onRetry: () => void
  onClose: () => void
}

const STEPS = [
  { from: 0, text: 'بنقرا المنيو والأسعار من قاعدة البيانات' },
  { from: 5, text: 'بنرتّب الأقسام والأعمدة على A3' },
  { from: 12, text: 'بنرسم الصفحات ونضمّن الخطوط والصور' },
  { from: 22, text: 'بنجهّز معاينة الصفحات' },
  { from: 35, text: 'لسه شغالين، السيرفر بياخد وقت أطول من العادي' },
]

export default function MenuExportProgress({ shopName, failure, onRetry, onClose }: MenuExportProgressProps) {
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    if (failure) return undefined
    const started = Date.now()
    setSeconds(0)
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250)
    return () => window.clearInterval(timer)
  }, [failure])

  const step = [...STEPS].reverse().find((entry) => seconds >= entry.from) ?? STEPS[0]

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0f1c15]/85 p-5" dir="rtl" role="status" aria-live="polite">
      <style>{`@keyframes menuSlide{0%{transform:translateX(120%)}100%{transform:translateX(-320%)}}`}</style>
      <div className="w-full max-w-sm rounded-2xl bg-[#fbfaf6] p-5 text-center shadow-xl">
        <p className="text-sm font-bold text-[#0b1b33]">منيو {shopName}</p>
        {failure ? (
          <>
            <p className="mt-4 rounded-lg bg-[#fdecec] px-3 py-3 text-xs leading-relaxed text-[#9b2c2c]">{failure}</p>
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={onRetry} className="flex-1 rounded-xl bg-[#001a3d] px-4 py-3 text-sm font-bold text-white">
                جرّب تاني
              </button>
              <button type="button" onClick={onClose} className="rounded-xl border border-[#e3e6ee] px-4 py-3 text-sm font-bold text-[#5b6b80]">
                قفل
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-xs text-[#8a9187]">بيتجهز ملف PDF بمقاس A3، استنى لحد نص دقيقة</p>
            <p className="mt-4 text-5xl font-bold tabular-nums text-[#001a3d]" dir="ltr">
              {seconds}
              <span className="ms-1 text-base font-bold text-[#8a9187]">ث</span>
            </p>
            <div className="relative mt-4 h-2.5 overflow-hidden rounded-full bg-[#e3ece6]">
              <div
                className="absolute inset-y-0 w-1/3 rounded-full bg-[#001a3d]"
                style={{ animation: 'menuSlide 1.3s linear infinite' }}
              />
            </div>
            <p className="mt-4 min-h-[2.5rem] text-xs leading-relaxed text-[#0b1b33]">{step.text}</p>
            <p className="text-[10px] text-[#8a9187]">متقفلش الصفحة لحد ما المعاينة تفتح</p>
          </>
        )}
      </div>
    </div>
  )
}
