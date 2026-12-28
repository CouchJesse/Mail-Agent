export type FolderRole = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'custom'

const SPECIAL_USE_ROLES: Record<string, FolderRole> = {
  inbox: 'inbox',
  sent: 'sent',
  drafts: 'drafts',
  draft: 'drafts',
  trash: 'trash',
  junk: 'junk',
  archive: 'archive',
  all: 'archive',
}

const NAME_ROLES: Record<string, FolderRole> = {
  inbox: 'inbox',
  sent: 'sent',
  'sent messages': 'sent',
  'sent items': 'sent',
  'sent mail': 'sent',
  已发送: 'sent',
  已发送邮件: 'sent',
  发件箱: 'sent',
  drafts: 'drafts',
  draft: 'drafts',
  草稿: 'drafts',
  草稿箱: 'drafts',
  trash: 'trash',
  deleted: 'trash',
  'deleted messages': 'trash',
  'deleted items': 'trash',
  已删除: 'trash',
  垃圾箱: 'trash',
  回收站: 'trash',
  junk: 'junk',
  'junk e-mail': 'junk',
  spam: 'junk',
  'bulk mail': 'junk',
  垃圾邮件: 'junk',
  archive: 'archive',
  archives: 'archive',
  归档: 'archive',
  存档: 'archive',
}

export function mapImapRole(path: string, specialUse?: string | null): FolderRole {
  if (specialUse) {
    const key = specialUse.replace(/^\\+/, '').toLowerCase()
    const bySpecialUse = SPECIAL_USE_ROLES[key]
    if (bySpecialUse) return bySpecialUse
  }
  const segments = path.split(/[/.]/)
  const name = (segments[segments.length - 1] ?? path).trim().toLowerCase()
  if (path.trim().toUpperCase() === 'INBOX' || name === 'inbox') return 'inbox'
  return NAME_ROLES[name] ?? 'custom'
}
