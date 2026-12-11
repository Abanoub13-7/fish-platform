import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { shopEntitlements, type PlanEntitlements } from '../lib/platform'
import { useShop, useShopPath } from '../context/ShopContext'
import { CONSOLE_PAGE, ConsoleStyle, PageHeader } from './console'

/** The shop's plan, read once for a console screen that the plan may not include. */
export function useShopPlan(): (PlanEntitlements & { plan_name_ar?: string | null }) | null {
  const shop = useShop()
  const [plan, setPlan] = useState<(PlanEntitlements & { plan_name_ar?: string | null }) | null>(null)
  useEffect(() => {
    let cancelled = false
    shopEntitlements(shop.id)
      .then((value) => { if (!cancelled) setPlan(value) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [shop.id])
  return plan
}

/** What a screen shows when the plan does not include it: the reason, and the way up. */
export function PlanNotIncluded({ title, subtitle, icon, sentence }: {
  title: string
  subtitle: string
  icon?: React.ReactNode
  sentence: string
}) {
  const p = useShopPath()
  const plan = useShopPlan()
  return (
    <div dir="rtl" className={`${CONSOLE_PAGE} pf-console`}>
      <ConsoleStyle />
      <PageHeader title={title} subtitle={subtitle} icon={icon} />
      <div className="mx-auto mt-4 max-w-xl rounded-[18px] border border-c-accent/40 bg-c-accent/[0.07] px-4 py-4">
        <p className="flex items-center gap-1.5 text-[13px] font-extrabold text-c-accent-ink">
          <Lock className="h-4 w-4" aria-hidden="true" />
          {plan?.plan_name_ar ? `باقتك الحالية (${plan.plan_name_ar}) مفيهاش الجزء ده` : 'الجزء ده مش في باقتك الحالية'}
        </p>
        <p className="mt-1 text-[12px] leading-6 text-c-ink-soft">{sentence}</p>
        <Link to={p('admin/subscription')} className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-c-accent px-4 text-[12px] font-extrabold text-c-bg">
          شوف الباقات
        </Link>
      </div>
    </div>
  )
}
