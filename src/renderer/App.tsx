import { lazy, Suspense } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'

import { TooltipProvider } from '@/components/ui/tooltip'
import { AppShell } from '@/components/layout/AppShell'
import { EmlPreviewDialog } from '@/components/mail/EmlPreviewDialog'
import { isMockEnabled } from '@/lib/env'

// 页面按路由懒加载，避免所有页面与演示内容进入首屏 chunk；邮件/Agent 双视图由 AppShell 统一懒加载
const ComposePage = lazy(() => import('@/pages/ComposePage').then((m) => ({ default: m.ComposePage })))
const SearchPage = lazy(() => import('@/pages/SearchPage').then((m) => ({ default: m.SearchPage })))
const RulesPage = lazy(() => import('@/pages/RulesPage').then((m) => ({ default: m.RulesPage })))
const ContactsPage = lazy(() => import('@/pages/ContactsPage').then((m) => ({ default: m.ContactsPage })))
const CalendarPage = lazy(() => import('@/pages/CalendarPage').then((m) => ({ default: m.CalendarPage })))
const MigrationPage = lazy(() => import('@/pages/MigrationPage').then((m) => ({ default: m.MigrationPage })))
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const AggregationPage = lazy(() => import('@/pages/AggregationPage').then((m) => ({ default: m.AggregationPage })))
const ReportsPage = lazy(() => import('@/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const ScreensPage = isMockEnabled
  ? lazy(() => import('@/pages/ScreensPage').then((m) => ({ default: m.ScreensPage })))
  : null

function RouteFallback() {
  return (
    <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
      正在加载…
    </div>
  )
}

export default function App() {
  return (
    <TooltipProvider delayDuration={200}>
      <HashRouter>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={<Navigate to="/mail" replace />} />
              <Route path="/mail" element={null} />
              <Route path="/agent" element={null} />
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
              {ScreensPage && <Route path="/screens" element={<ScreensPage />} />}
              <Route path="*" element={<Navigate to="/mail" replace />} />
            </Route>
          </Routes>
        </Suspense>
      </HashRouter>
      <EmlPreviewDialog />
      <Toaster position="bottom-right" richColors closeButton />
    </TooltipProvider>
  )
}
