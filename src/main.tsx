import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './hud.css'
import App from './App.tsx'
import { captureInstallPrompt } from './lib/install'

// Po nowej publikacji stara karta może prosić o pliki, których już nie ma (nowe nazwy po buildzie).
// Wtedy przeładowujemy stronę raz, zamiast zostawiać pusty ekran.
const RELOAD_KEY = 'f1:chunk-reload'
window.addEventListener('vite:preloadError', (e) => {
  const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
  if (Date.now() - last < 10_000) return
  e.preventDefault()
  sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
  location.reload()
})

captureInstallPrompt()

// Aplikacja (PWA): service worker – działanie offline i powiadomienia push. Tylko w wersji opublikowanej.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => undefined)
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
