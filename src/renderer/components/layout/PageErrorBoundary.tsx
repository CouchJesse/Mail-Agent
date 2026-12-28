import { Component, type ErrorInfo, type ReactNode } from 'react'
import { RefreshCwIcon, TriangleAlertIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'

interface PageErrorBoundaryProps {
  title: string
  resetKey?: string
  children: ReactNode
}

interface PageErrorBoundaryState {
  hasError: boolean
  message: string
}

export class PageErrorBoundary extends Component<PageErrorBoundaryProps, PageErrorBoundaryState> {
  state: PageErrorBoundaryState = { hasError: false, message: '' }

  static getDerivedStateFromError(error: unknown): PageErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : '页面模块加载失败',
    }
  }

  componentDidUpdate(prevProps: PageErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' })
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[page-error] ${this.props.title} 加载失败`, error, info.componentStack)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="flex h-full min-h-48 flex-col items-center justify-center gap-3 p-6 text-center"
        >
          <TriangleAlertIcon className="size-6 text-destructive" />
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">{this.props.title}加载失败</p>
            <p className="max-w-md text-xs text-muted-foreground">
              请检查本地开发服务（http://localhost:5173）是否正在运行；若使用安装包，请重新启动应用。错误：{this.state.message}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              window.location.reload()
            }}
          >
            <RefreshCwIcon data-icon="inline-start" />
            重新加载
          </Button>
        </div>
      )
    }
    return this.props.children
  }
}
