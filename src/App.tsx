import { lazy, Suspense } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import { Empty, Loader } from './components/ui'
import Calendar from './pages/Calendar'
import Drivers from './pages/Drivers'
import Home from './pages/Home'
import RaceDetail from './pages/RaceDetail'
import { CurrentSeasonProvider } from './season'

// Strony z wykresami ładujemy dopiero, gdy są potrzebne (mniejszy start aplikacji).
const Standings = lazy(() => import('./pages/Standings'))
const DriverProfile = lazy(() => import('./pages/DriverProfile'))
const Replay = lazy(() => import('./pages/Replay'))
const News = lazy(() => import('./pages/News'))
const Lights = lazy(() => import('./pages/Lights'))
const AppPage = lazy(() => import('./pages/AppPage'))
const ReplayPicker = lazy(() => import('./pages/Replay').then((m) => ({ default: m.ReplayPicker })))

export default function App() {
  return (
    <HashRouter>
      <CurrentSeasonProvider>
        <Suspense fallback={<Loader />}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path=":season/kalendarz" element={<Calendar />} />
            <Route path=":season/klasyfikacja" element={<Standings />} />
            <Route path=":season/kierowcy" element={<Drivers />} />
            <Route path=":season/wyscig/:round" element={<RaceDetail />} />
            <Route path="kierowca/:driverId" element={<DriverProfile />} />
            <Route path="newsy" element={<News />} />
            <Route path="symulacja" element={<ReplayPicker />} />
            <Route path="symulacja/:season/:round" element={<Replay />} />
            <Route path="swiatla" element={<Lights />} />
            <Route path="aplikacja" element={<AppPage />} />
            <Route path="home" element={<Navigate to="/" replace />} />
            <Route path="*" element={<Empty>Nie ma takiej strony. Wróć na start.</Empty>} />
          </Route>
        </Routes>
        </Suspense>
      </CurrentSeasonProvider>
    </HashRouter>
  )
}
