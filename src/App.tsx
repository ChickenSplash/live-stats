import { Route, Routes } from 'react-router'
import { Layout } from './components/Layout'
import { ActivityPage } from './pages/ActivityPage'
import { ChatPage } from './pages/ChatPage'
import { Notice } from './components/Section'
import { useStats } from './lib/data'
import { Leaderboards } from './pages/Leaderboards'
import { MapPage } from './pages/MapPage'
import { MobPage, MobTypePage, MobsPage } from './pages/MobsPage'
import { ModsPage } from './pages/ModsPage'
import { NotFound } from './pages/NotFound'
import { PerformancePage } from './pages/PerformancePage'
import { Overview } from './pages/Overview'
import { PlayerPage } from './pages/PlayerPage'
import { Players } from './pages/Players'
import { SettingsPage } from './pages/SettingsPage'

export default function App() {
  const { data: stats, isPending, isError } = useStats()

  let content
  if (isPending) content = <Notice title="Loading stats…" />
  else if (isError || !stats) content = <Notice title="Couldn't load the stats">Try again in a minute.</Notice>
  else {
    content = (
      <Routes>
        <Route path="/" element={<Overview stats={stats} />} />
        <Route path="/leaderboards/:category?" element={<Leaderboards stats={stats} />} />
        <Route path="/activity" element={<ActivityPage stats={stats} />} />
        <Route path="/players" element={<Players stats={stats} />} />
        <Route path="/players/:name" element={<PlayerPage stats={stats} />} />
        <Route path="/mobs" element={<MobsPage stats={stats} />} />
        <Route path="/mobs/:type" element={<MobTypePage stats={stats} />} />
        <Route path="/mobs/:type/:id" element={<MobPage stats={stats} />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    )
  }

  return (
    <Layout>
      {/* The map, performance, chat and mods don't need the stats, so they show even if those fail to load. */}
      <Routes>
        <Route path="/map" element={<MapPage />} />
        <Route path="/performance" element={<PerformancePage />} />
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/mods" element={<ModsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={content} />
      </Routes>
    </Layout>
  )
}
