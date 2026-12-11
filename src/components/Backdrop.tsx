import { useEffect, useRef, useState } from 'react'

import { media } from '../lib/media'

/** Czy można odtwarzać ruchome tło: bez „ogranicz ruch”, bez trybu oszczędzania danych, na szerszym ekranie. */
function canPlayVideo() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  if (!window.matchMedia('(min-width: 700px)').matches) return false
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  return !conn?.saveData
}

/** Tło nagłówka strony głównej: zdjęcie od razu, zapętlone wideo dopiero gdy da się je płynnie odtworzyć. */
export function HeroBackdrop() {
  const [play] = useState(canPlayVideo)
  const [ready, setReady] = useState(false)
  const ref = useRef<HTMLVideoElement>(null)

  // wideo gra tylko, gdy nagłówek jest widoczny – oszczędza baterię i procesor
  useEffect(() => {
    const v = ref.current
    if (!play || !v || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) v.play().catch(() => {})
      else v.pause()
    })
    io.observe(v)
    return () => io.disconnect()
  }, [play])

  return (
    <div className="hero-media" aria-hidden="true">
      <picture>
        <source media="(max-width: 699px)" srcSet={media('hero-mobile.webp')} />
        <img className="hero-poster" src={media('hero-poster.webp')} alt="" decoding="async" />
      </picture>
      {play && (
        <video
          ref={ref}
          className={`hero-video${ready ? ' in' : ''}`}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          poster={media('hero-poster.webp')}
          onPlaying={() => setReady(true)}
        >
          <source src={media('hero.webm')} type="video/webm" />
          <source src={media('hero.mp4')} type="video/mp4" />
        </video>
      )}
    </div>
  )
}

