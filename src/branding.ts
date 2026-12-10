/**
 * Everything that names or colours the platform itself lives in this one file.
 *
 * The brand is fish-menu, chosen by the owner on 2026-12-10. Changing it is an edit
 * here, plus the static files that cannot read a module at build time (index.html,
 * public/manifest.webmanifest, public/sw.js), and nowhere else.
 */
export const BRAND = {
  /** Full name, used in page titles and the manifest. */
  nameAr: 'fish-menu',
  nameEn: 'fish-menu',
  /** Short name, used where space is tight (splash, app icon label). */
  shortNameAr: 'fish-menu',
  shortNameEn: 'fish-menu',
  taglineAr: 'منيو رقمي لمطاعم الأسماك: أسعار يومية ولوحة تحكم لصاحب المحل',
  taglineEn: 'Digital menus for fish restaurants: daily prices and an owner dashboard',
  descriptionAr: 'fish-menu: منيو رقمي لمطاعم الأسماك بأسعار يومية تتغير كل يوم، ولوحة تحكم لصاحب المحل.',
  /** The platform wordmark (fish + "fish menu" + "by ABN Code"), for wide slots on light
   *  backgrounds: the sign-in card, the shop-list header, the legal-page header.
   *  Navy lettering, so it must not be placed on a dark surface. */
  logo: '/brand/platform-lockup.png',
  logoWebp: '/brand/platform-lockup.webp',
  /** The same mark as a circular badge, for square slots on any background:
   *  the console header, the legal header, and the app icons. */
  badge: '/brand/platform-badge.png',
  ogImage: '/og-image.png',
  /** Platform chrome colours. A shop's own palette is separate: see src/lib/theme.ts. */
  themeColor: '#001a3d',
  backgroundColor: '#f6f3e9',
  /** Prefix for every key this app writes to localStorage / sessionStorage. */
  storagePrefix: 'menu-platform',
  /** Used in printed and QR links when VITE_PUBLIC_APP_URL is not set. */
  siteUrl: '',
} as const

/** The platform name in the language the page is showing. */
export function brandName(lang: 'ar' | 'en'): string {
  return lang === 'en' ? BRAND.nameEn : BRAND.nameAr
}
