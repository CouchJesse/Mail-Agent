import { useNavigate } from 'react-router-dom'
import { ArrowLeftIcon, Settings2Icon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/shared/bits'
import { RulesManager } from '@/components/rules/RulesManager'

export function RulesPage() {
  const navigate = useNavigate()
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<Settings2Icon className="size-4" />}
        title="规则与过滤器"
        description="规则按顺序自动处理新邮件；支持移到文件夹、打标签、停止处理后续规则"
        actions={
          <Button variant="outline" size="sm" onClick={() => navigate('/mail')}>
            <ArrowLeftIcon data-icon="inline-start" />
            返回邮件
          </Button>
        }
      />
      <div className="min-h-0 flex-1">
        <RulesManager />
      </div>
    </div>
  )
}
