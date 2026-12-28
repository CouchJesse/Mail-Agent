import { useNavigate } from 'react-router-dom'
import { ArrowLeftIcon, FileArchiveIcon, ImportIcon, TriangleAlertIcon } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { PageHeader } from '@/components/shared/bits'

export function MigrationPage() {
  const navigate = useNavigate()

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<ImportIcon className="size-4" />}
        title="迁移向导"
        description="导入 EML / MBOX 邮件与联系人；本地备份与恢复功能仍在开发中"
        actions={
          <Button variant="outline" size="sm" onClick={() => navigate('/mail')}>
            <ArrowLeftIcon data-icon="inline-start" />
            返回邮件
          </Button>
        }
      />

      <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
          <Card className="gap-4">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                迁移导入功能尚未提供
                <Badge variant="outline" className="text-[10px]">
                  开发中
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                EML / MBOX 邮件、vCard / CSV 联系人导入以及本地备份恢复均为规划中的能力；当前版本仅展示入口说明，不会读取文件、写入数据库或显示导入成功结果。
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Alert>
                <TriangleAlertIcon />
                <AlertTitle>当前版本不会执行任何迁移写入</AlertTitle>
                <AlertDescription>
                  为避免误导，开始导入与备份恢复入口均已禁用；后续实现时会补充文件大小上限、重复处理策略与失败清单导出说明。
                </AlertDescription>
              </Alert>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" disabled>
                  <FileArchiveIcon data-icon="inline-start" />
                  选择导入来源（开发中）
                </Button>
                <Button variant="outline" size="sm" disabled>
                  开始导入（开发中）
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
