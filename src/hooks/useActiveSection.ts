import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Tracks which registered section sits under the sticky bars, so the category
 * nav highlights the section the customer is actually reading.
 *
 * The active section is worked out from the sections' live positions rather than
 * from intersection callbacks alone: a callback that carries only a section
 * leaving the viewport would otherwise leave the highlight on the previous
 * section until some later section happened to enter.
 */
export function useActiveSection(defaultId: string) {
  const [activeId, setActiveId] = useState(defaultId)
  const sectionsRef = useRef(new Map<string, HTMLElement>())
  const observerRef = useRef<IntersectionObserver | null>(null)
  const suppressUntil = useRef(0)
  const frame = useRef(0)

  const registerSection = useCallback((id: string, el: HTMLElement | null) => {
    const sections = sectionsRef.current
    if (el) {
      sections.set(id, el)
      observerRef.current?.observe(el)
    } else {
      const existing = sections.get(id)
      if (existing && observerRef.current) observerRef.current.unobserve(existing)
      sections.delete(id)
    }
  }, [])

  const computeActive = useCallback(() => {
    const entries = [...sectionsRef.current.entries()]
    if (entries.length === 0) return
    const nav = document.querySelector('nav.sticky')
    const navBottom = nav ? nav.getBoundingClientRect().bottom : 0
    const line = navBottom + 8
    let current = entries[0][0]
    let bestTop = -Infinity
    for (const [id, el] of entries) {
      const top = el.getBoundingClientRect().top
      if (top <= line && top > bestTop) { bestTop = top; current = id }
    }
    setActiveId((prev) => (prev === current ? prev : current))
  }, [])

  useEffect(() => {
    const schedule = () => {
      if (frame.current) return
      frame.current = requestAnimationFrame(() => {
        frame.current = 0
        if (Date.now() < suppressUntil.current) return
        computeActive()
      })
    }
    observerRef.current = new IntersectionObserver(schedule, {
      rootMargin: '-116px 0px -70% 0px',
      threshold: 0,
    })
    sectionsRef.current.forEach((el) => observerRef.current?.observe(el))
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    schedule()
    return () => {
      observerRef.current?.disconnect()
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame.current) cancelAnimationFrame(frame.current)
    }
  }, [computeActive])

  /** Smoothly scrolls to a section and briefly suppresses tracking so the click target "wins". */
  const scrollToSection = useCallback((id: string) => {
    const el = sectionsRef.current.get(id)
    if (!el) return
    suppressUntil.current = Date.now() + 700
    setActiveId(id)
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  return { activeId, registerSection, scrollToSection }
}
