import { Suspense, useEffect, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'

import { PageErrorBoundary } from '@/components/layout/PageErrorBoundary'
import { PageLoading } from '@/components/layout/PageLoading'
import { StatusBar } from '@/components/layout/StatusBar'
import { TopBar } from '@/components/layout/TopBar'
import { lazyWithRetry } from '@/lib/lazyWithRetry'
import { useAgentStore } from '@/stores/agentStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { resolveMainModeShortcut, useUiStore } from '@/stores/uiStore'

// 与 App.tsx 路由共用同一份懒加载入口，避免重复定义；导入失败时自动重试一次
const MailPage = lazyWithRetry(
  () => import('@/pages/MailPage').then((m) => ({ default: m.MailPage })),
  { retryDelayMs: 300 }
)
const AgentPage = lazyWithRetry(
  () => import('@/pages/AgentPage').then((m) => ({ default: m.AgentPage })),
  { retryDelayMs: 300 }
)

export function AppShell() {
  const location = useLocation()
  const navigate = useNavigate()
  const setMode = useUiStore((state) => state.setMode)
  const isCompose = location.pathname.startsWith('/compose')
  const isMailRoute = location.pathname === '/mail'
  const isAgentRoute = location.pathname === '/agent'
  const isDualRoute = isMailRoute || isAgentRoute
  const [agentMounted, setAgentMounted] = useState(isAgentRoute)

  useEffect(() => {
    if (isAgentRoute) setAgentMounted(true)
  }, [isAgentRoute])

  useEffect(() => {
    if (location.pathname.startsWith('/agent')) {
      setMode('agent')
      useAgentStore.getState().markCompletedSeen()
    } else if (location.pathname.startsWith('/mail')) {
      setMode('mail')
    }
  }, [location.pathname, setMode])

  // AI 配置通常在其他路由完成；路由切换时重新探测可用性，避免邮件页/Agent 页沿用旧状态。
  useEffect(() => {
    void useSettingsStore.getState().refreshAiAvailability()
    void useAgentStore.getState().refreshAiAvailability()
  }, [location.pathname])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
      const mainMode = resolveMainModeShortcut(event)
      if (mainMode === 'mail') {
        event.preventDefault()
        setMode('mail')
        navigate('/mail')
        return
      }
      if (mainMode === 'agent') {
        event.preventDefault()
        setMode('agent')
        useAgentStore.getState().markCompletedSeen()
        navigate('/agent')
        return
      }
      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault()
        navigate('/compose?mode=new')
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault()
        navigate('/search')
      } else if (event.key === 'r' || event.key === 'R') {
        event.preventDefault()
        window.dispatchEvent(new Event('mailagent:refresh'))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate, setMode])

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      {!isCompose && <TopBar />}
      <main className="min-h-0 flex-1 overflow-hidden">
        {isDualRoute ? (
          <>
            <div className={isMailRoute ? 'h-full min-h-0' : 'hidden'} data-main-view="mail">
              <PageErrorBoundary title="邮件页面" resetKey={location.pathname}>
                <Suspense fallback={<PageLoading label="正在加载邮件页面…" />}>
                  <MailPage />
                </Suspense>
              </PageErrorBoundary>
            </div>
            <div className={isAgentRoute ? 'h-full min-h-0' : 'hidden'} data-main-view="agent">
              {(isAgentRoute || agentMounted) && (
                <PageErrorBoundary title="Agent 页面" resetKey={location.pathname}>
                  <Suspense fallback={<PageLoading label="正在加载 Agent 页面…" />}>
                    <AgentPage />
                  </Suspense>
                </PageErrorBoundary>
              )}
            </div>
          </>
        ) : (
          <Outlet />
        )}
      </main>
      {!isCompose && <StatusBar />}
    </div>
  )
}
