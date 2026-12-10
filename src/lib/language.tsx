import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { STRINGS, type Lang, type StringKey } from '../i18n/strings'

const STORAGE_KEY = 'menu-platform-language'

interface LanguageValue {
  lang: Lang
  setLang: (next: Lang) => void
  toggle: () => void
  t: (key: StringKey) => string
  /** Same as t, with {name}-style placeholders filled in. */
  tf: (key: StringKey, values: Record<string, string>) => string
  /** The English value when the menu is in English and one exists, else the Arabic. */
  pick: (en: string | null | undefined, ar: string) => string
  /** Money in the reader's language. */
  money: (amount: number) => string
}

const LanguageContext = createContext<LanguageValue | null>(null)

function storedLanguage(): Lang | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return value === 'ar' || value === 'en' ? value : null
  } catch {
    return null
  }
}

/** First visit opens in Arabic, right to left, whatever the phone's language is. The shop's
 * customers are Egyptian walk-ins reading an Arabic menu; English stays available as the
 * secondary toggle for a foreign guest, never as the first thing anyone sees. A visitor who
 * has already switched to English keeps that choice. */
function defaultLanguage(): Lang {
  return 'ar'
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => storedLanguage() ?? defaultLanguage())

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // a browser that refuses storage still gets the switch, just not the memory of it
    }
  }, [])

  // The document itself follows the choice, so the layout, the fonts and screen readers all
  // agree with what is on the screen.
  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = lang === 'en' ? 'ltr' : 'rtl'
  }, [lang])

  const value = useMemo<LanguageValue>(() => ({
    lang,
    setLang,
    toggle: () => setLang(lang === 'ar' ? 'en' : 'ar'),
    t: (key: StringKey) => STRINGS[key][lang],
    tf: (key: StringKey, values: Record<string, string>) =>
      Object.entries(values).reduce((text, [name, value]) => text.split(`{${name}}`).join(value), STRINGS[key][lang]),
    pick: (en, ar) => (lang === 'en' && en && en.trim() ? en : ar),
    money: (amount: number) => (lang === 'en' ? `${amount} EGP` : `${amount} جنيه`),
  }), [lang, setLang])

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage(): LanguageValue {
  const value = useContext(LanguageContext)
  if (!value) throw new Error('useLanguage must be used inside LanguageProvider')
  return value
}
