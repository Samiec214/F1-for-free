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
  savedLead,
  testPush,
} from '../lib/push'
import { calendarLinks } from '../lib/calendar'
import { KIND_LABEL, LEADS, PUSH_KINDS, type Lead, type PushKind } from '../lib/pushSchedule'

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

const CALENDARS = [
  { file: 'pitwall-f1-wyscigi.ics', label: 'Kwalifikacje, sprinty i wyścigi' },
  { file: 'pitwall-f1.ics', label: 'Cały weekend (z treningami)' },
]

function CalendarCard() {
  const [copied, setCopied] = useState('')
  return (
    <section className="card app-card" aria-labelledby="cal-h">
      <p className="kicker">Kalendarz</p>
      <h2 id="cal-h">Sesje F1 w Twoim kalendarzu</h2>
      <p className="muted">
        Subskrypcja, nie jednorazowy plik: zmiany godzin i odwołane sesje same pojawią się w kalendarzu. Godziny są uzgadniane z kilku
        źródeł (F1DB, Jolpica, f1calendar.com).
      </p>
      {CALENDARS.map(({ file, label }) => {
        const l = calendarLinks(file)
        return (
          <div key={file} className="app-cal">
            <b>{label}</b>
            <div className="app-actions">
              <a className="btn primary" href={l.google} target="_blank" rel="noopener noreferrer">
                Google Kalendarz
              </a>
              <a className="btn" href={l.webcal}>
                Apple / iPhone
              </a>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  navigator.clipboard
                    ?.writeText(l.https)
                    .then(() => setCopied(file))
                    .catch(() => setCopied(''))
                }
              >
                {copied === file ? 'Skopiowano ✓' : 'Kopiuj adres'}
              </button>
            </div>
          </div>
        )
      })}
      <h3 className="app-sub">Jak dodać</h3>
      <ul className="app-steps">
        <li>
          <b>Google:</b> przycisk otwiera Kalendarz Google z pytaniem o dodanie. Na komputerze możesz też wybrać „Inne kalendarze” → „+” →
          „Z adresu URL” i wkleić skopiowany adres.
        </li>
        <li>
          <b>iPhone / Mac:</b> przycisk otwiera aplikację Kalendarz → „Subskrybuj”. Ręcznie: Ustawienia → Kalendarz → Konta → Dodaj konto →
          Inne → Dodaj subskrybowany kalendarz.
        </li>
      </ul>
      <p className="muted small">
        Uwaga: Google odświeża subskrybowane kalendarze rzadko i nie da się tego przyspieszyć – zmiana godziny może pojawić się tam z
        opóźnieniem kilku, a czasem kilkunastu lub więcej godzin. Apple zwykle odświeża częściej. Na nagłe zmiany w dniu wyścigu lepiej
        włączyć powiadomienia powyżej. Godziny pokazują się w strefie czasowej Twojego kalendarza.
      </p>
    </section>
  )
}

export default function AppPage() {
  const [kinds, setKinds] = useState<PushKind[]>(savedKinds)
  const [lead, setLead] = useState<Lead>(savedLead)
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
          Dodaj PitWall do ekranu głównego, dostawaj przypomnienie przed sesją albo dodaj program weekendów do swojego kalendarza – za
          darmo i bez konta.
        </p>
      </PageHeader>

      <div className="app-grid">
        <section className="card app-card" aria-labelledby="push-h">
          <p className="kicker">Powiadomienia</p>
          <h2 id="push-h">Przypomnienie {lead} min przed startem</h2>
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
          <fieldset className="app-kinds app-leads" disabled={busy || support !== 'ok'}>
            <legend className="muted small">Ile minut wcześniej?</legend>
            {LEADS.map((m) => (
              <label key={m} className={`app-kind ${lead === m ? 'on' : ''}`}>
                <input type="radio" name="push-lead" checked={lead === m} onChange={() => setLead(m)} />
                <span>
                  <b>{m} min</b>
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
                  onClick={() => run(async () => (await enablePush(kinds, lead), setOn(true)), 'Gotowe! Powiadomienia są włączone.')}
                >
                  🔔 Włącz powiadomienia
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy || !kinds.length}
                    onClick={() => run(() => enablePush(kinds, lead), 'Zapisano wybór.')}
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
            Godzina w powiadomieniu jest w Twojej strefie czasowej. Kliknięcie otwiera program weekendu. Gdy godzina wybranej sesji
            się zmieni albo sesja zostanie odwołana (w ciągu najbliższych 14 dni), dostaniesz osobne powiadomienie – także jeśli
            przypomnienie już przyszło. Dane odświeżamy zwykle co 1–2 godziny, więc taka wiadomość może przyjść
            z opóźnieniem nawet kilku godzin – nagłych zmian w ostatniej chwili możemy nie zdążyć przekazać. Wyłączyć możesz tutaj albo w ustawieniach przeglądarki.
          </p>
          <details className="muted small app-privacy">
            <summary>Co zapisujemy?</summary>
            <p>
              Bez konta, e-maila i imienia. Serwer powiadomień (Cloudflare) przechowuje tylko to, co jest potrzebne do wysyłki:
              adres subskrypcji nadany przez przeglądarkę i jej klucze szyfrujące, wybrane sesje, wyprzedzenie, strefę czasową
              i stronę, z której się zapisano. Po wyłączeniu powiadomień te dane są usuwane; wygasłe subskrypcje usuwamy przy
              pierwszej nieudanej wysyłce. Jak każdy serwer, Cloudflare może przez krótki czas przechowywać techniczne logi
              zapytań (np. adres IP) – nie używamy ich do niczego poza diagnostyką i limitem zapytań. Treść powiadomień jest
              szyfrowana i trafia do usługi push Twojej przeglądarki (Google, Apple, Mozilla lub Microsoft).
            </p>
          </details>
        </section>

        <CalendarCard />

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
