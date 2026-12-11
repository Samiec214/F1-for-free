import { useEffect } from 'react'

/** Poświata na kartach podążająca za kursorem. */
export function useCardSpotlight() {
  useEffect(() => {
    if (!window.matchMedia?.('(hover: hover)').matches) return
    const move = (e: PointerEvent) => {
      const card = (e.target as Element | null)?.closest?.('.card, .race-card, .news-tile, .driver-card') as HTMLElement | null
      if (!card) return
      const r = card.getBoundingClientRect()
      card.style.setProperty('--sx', `${e.clientX - r.left}px`)
      card.style.setProperty('--sy', `${e.clientY - r.top}px`)
    }
    document.addEventListener('pointermove', move, { passive: true })
    return () => document.removeEventListener('pointermove', move)
  }, [])
}
