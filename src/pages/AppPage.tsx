import { useEffect, useState } from 'react'
import { PageHeader } from '../components/ui'
import { canInstall as installAvailable, onInstallChange, promptInstall } from '../lib/install'
import {
  currentSubscription,
  disablePush,
  enablePush,
  isIOS,
  isStandalone,
  pushSupport,
  savedKinds,
  testPush,
} from '../lib/push'
import { KIND_LABEL, LEAD_MIN, PUSH_KINDS, type PushKind } from '../lib/pushSchedule'

const HINT: Record<PushKind, string> = {
  quali: 'w sobotę (albo w piątek w weekend ze sprintem)',
  race: 'niedziela, start Grand Prix',
  sprint: 'tylko w weekendy ze sprintem',
}

export function IPhoneSteps() {
  return (
    <ol className="app-steps">
      <li>
        Otwórz tę stronę w <b>Safari</b> na iPhonie (iOS 16.4 lub nowszy).
      </li>
      <li>
        Stuknij <b>Udostępnij</b> <span className="app-ico" aria-hidden="true">⬆︎</span> na dolnym pasku.
      </li>
      <li>
        Wybierz <b>Do ekranu początkowego</b>, potem <b>Dodaj</b>.
      </li>
      <li>
        Otwórz <b>PitWall</b> z ikony na ekranie i tu, w zakładce Aplikacja, stuknij <b>Włącz powiadomienia</b>.
      </li>
    </ol>
  )
}

export default function AppPage() {
  const [kinds, setKinds] = useState<PushKind[]>(savedKinds)
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [canInstall, setCanInstall] = useState(installAvailable)
  const support = pushSupport()
  const standalone = isStandalone()
  const ios = isIOS()

  useEffect(() => {
    const off = onInstallChange(() => setCanInstall(installAvailable()))
    currentSubscription()
      .then((s) => setOn(!!s && Notification.permission === 'granted'))
      .catch(() => setOn(false))
    return off
  }, [])

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      setMsg({ ok: true, text: ok })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Coś poszło nie tak.' })
    } finally {
      setBusy(false)
    }
  }

  const toggle = (k: PushKind) => setKinds((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : PUSH_KINDS.filter((x) => x === k || ks.includes(x))))

  return (
    <>
      <PageHeader kicker="PitWall na telefonie" title="Aplikacja i powiadomienia">
        <p className="muted">
          Dodaj PitWall do ekranu głównego i dostawaj przypomnienie {LEAD_MIN} minut przed sesją – za darmo, bez konta i bez
          zbierania danych.
        </p>
      </PageHeader>

      <div className="app-grid">
        <section className="card app-card" aria-labelledby="push-h">
          <p className="kicker">Powiadomienia</p>
          <h2 id="push-h">Przypomnienie {LEAD_MIN} min przed startem</h2>
          <fieldset className="app-kinds" disabled={busy || support !== 'ok'}>
            <legend className="muted small">O których sesjach przypominać?</legend>
            {PUSH_KINDS.map((k) => (
              <label key={k} className={`app-kind ${kinds.includes(k) ? 'on' : ''}`}>
                <input type="checkbox" checked={kinds.includes(k)} onChange={() => toggle(k)} />
                <span>
                  <b>{KIND_LABEL[k]}</b>
                  <small className="muted">{HINT[k]}</small>
                </span>
              </label>
            ))}
          </fieldset>

          {support === 'ok' && (
            <div className="app-actions">
              {!on ? (
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || !kinds.length}
                  onClick={() => run(async () => (await enablePush(kinds), setOn(true)), 'Gotowe! Powiadomienia są włączone.')}
                >
                  🔔 Włącz powiadomienia
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy || !kinds.length}
                    onClick={() => run(() => enablePush(kinds), 'Zapisano wybór sesji.')}
                  >
                    Zapisz wybór
                  </button>
                  <button type="button" className="btn" disabled={busy} onClick={() => run(testPush, 'Wysłano – powiadomienie powinno pojawić się za chwilę.')}>
                    Wyślij testowe
                  </button>
                  <button type="button" className="btn" disabled={busy} onClick={() => run(async () => (await disablePush(), setOn(false)), 'Powiadomienia wyłączone.')}>
                    Wyłącz
                  </button>
                </>
              )}
            </div>
          )}
          {support === 'ok' && on && <p className="chip live app-status">Powiadomienia włączone</p>}
          {support === 'ios-install' && (
            <div className="notice app-ios">
              <b>iPhone / iPad:</b> powiadomienia działają tylko w aplikacji dodanej do ekranu początkowego.
              <IPhoneSteps />
            </div>
          )}
          {support === 'unsupported' && (
            <p className="notice">Ta przeglądarka nie obsługuje powiadomień push. Spróbuj Chrome, Edge, Firefox albo Safari.</p>
          )}
          {msg && (
            <p className={`app-msg ${msg.ok ? 'ok' : 'err'}`} role="status">
              {msg.text}
            </p>
          )}
          <p className="muted small">
            Godzina w powiadomieniu jest w Twojej strefie czasowej. Kliknięcie otwiera program weekendu. Wyłączyć możesz tutaj
            albo w ustawieniach przeglądarki.
          </p>
        </section>

        <section className="card app-card" aria-labelledby="install-h">
          <p className="kicker">Instalacja</p>
          <h2 id="install-h">PitWall jako aplikacja</h2>
          {standalone ? (
            <p className="app-msg ok">Działasz w zainstalowanej aplikacji. ✓</p>
          ) : (
            <>
              <p className="muted">Własna ikona, pełny ekran i ostatnio oglądane strony także bez internetu.</p>
              {canInstall && (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => promptInstall()}
                >
                  ⬇ Zainstaluj aplikację
                </button>
              )}
              <h3 className="app-sub">{ios ? 'Na tym iPhonie' : 'iPhone / iPad'}</h3>
              <IPhoneSteps />
              <h3 className="app-sub">Android (Chrome)</h3>
              <p className="muted small">
                Menu <b>⋮</b> → <b>Zainstaluj aplikację</b> (albo <b>Dodaj do ekranu głównego</b>), a potem stuknij{' '}
                <b>Włącz powiadomienia</b> powyżej.
              </p>
            </>
          )}
        </section>
      </div>
    </>
  )
}
