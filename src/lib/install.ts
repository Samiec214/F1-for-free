/**
 * Android/Chrome: zdarzenie „można zainstalować” przychodzi raz, zaraz po starcie strony,
 * więc łapiemy je tutaj (import w main.tsx), a strona Aplikacja tylko z niego korzysta.
 */
export interface InstallPrompt extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: InstallPrompt | null = null
const listeners = new Set<() => void>()

export function captureInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as InstallPrompt
    listeners.forEach((l) => l())
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    listeners.forEach((l) => l())
  })
}

export const canInstall = () => !!deferred

export function onInstallChange(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export async function promptInstall() {
  const d = deferred
  deferred = null
  if (!d) return
  await d.prompt()
  await d.userChoice.catch(() => undefined)
  listeners.forEach((l) => l())
}
