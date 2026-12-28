import { HashRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'

import { TooltipProvider } from '@/components/ui/tooltip'
import { TopBar } from '@/components/layout/TopBar'
import { StatusBar } from '@/components/layout/StatusBar'
import { AgentPage } from '@/pages/AgentPage'
import { AggregationPage } from '@/pages/AggregationPage'
import { CalendarPage } from '@/pages/CalendarPage'
import { ComposePage } from '@/pages/ComposePage'
import { ContactsPage } from '@/pages/ContactsPage'
import { MailPage } from '@/pages/MailPage'
import { MigrationPage } from '@/pages/MigrationPage'
import { ReportsPage } from '@/pages/ReportsPage'
import { RulesPage } from '@/pages/RulesPage'
import { ScreensPage } from '@/pages/ScreensPage'
import { SearchPage } from '@/pages/SearchPage'
import { SettingsPage } from '@/pages/SettingsPage'

function AppShell() {
  const location = useLocation()
  const isCompose = location.pathname.startsWith('/compose')

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      {!isCompose && <TopBar />}
      <main className="min-h-0 flex-1 overflow-hidden">
        <Outlet />
      </main>
      {!isCompose && <StatusBar />}
    </div>
  )
}

export default function App() {
  return (
    <TooltipProvider delayDuration={200}>
      <HashRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<Navigate to="/mail" replace />} />
            <Route path="/mail" element={<MailPage />} />
            <Route path="/agent" element={<AgentPage />} />
            <Route path="/compose" element={<ComposePage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/rules" element={<RulesPage />} />
            <Route path="/contacts" element={<ContactsPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/migration" element={<MigrationPage />} />
            <Route path="/settings" element={<Navigate to="/settings/accounts" replace />} />
            <Route path="/settings/:section" element={<SettingsPage />} />
            <Route path="/aggregation" element={<AggregationPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/reports/:id" element={<ReportsPage />} />
            <Route path="/screens" element={<ScreensPage />} />
            <Route path="*" element={<Navigate to="/mail" replace />} />
          </Route>
        </Routes>
      </HashRouter>
      <Toaster position="bottom-right" richColors closeButton />
    </TooltipProvider>
  )
}
