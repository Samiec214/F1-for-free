import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { getSchedule } from './api/f1'

const CurrentSeasonCtx = createContext<string>(String(new Date().getFullYear()))

export function CurrentSeasonProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState(String(new Date().getFullYear()))
  useEffect(() => {
    getSchedule('current')
      .then((races) => races[0] && setCurrent(races[0].season))
      .catch(() => undefined)
  }, [])
  return <CurrentSeasonCtx.Provider value={current}>{children}</CurrentSeasonCtx.Provider>
}

export function useCurrentSeason() {
  return useContext(CurrentSeasonCtx)
}

/** Sezon z adresu URL, a jeśli go nie ma – bieżący. */
export function useSeason() {
  const current = useCurrentSeason()
  const { pathname } = useLocation()
  const m = pathname.match(/^\/(\d{4})(\/|$)/)
  return m ? m[1] : current
}
