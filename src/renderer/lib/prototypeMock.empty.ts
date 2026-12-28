/** 生产构建占位模块：不包含任何原型演示内容。 */
export const prototypeMock = {
  savedSearches: [] as Array<{ id: string; name: string; q: string; tag: string }>,
  searchLabelValues: [] as string[],
  searchAdvancedRows: [] as Array<{ field: string; op: string; value: string }>,
  searchSemantic: { time: '', people: '', attachments: '' },
  icsInvite: { title: '', schedule: '', attendees: '', summary: '' },
  batchBrief: { firstTitle: '', firstDescription: '', firstPending: '', secondTitle: '', secondDescription: '' },
  settingsSignatures: [] as Array<{ id: string; name: string; account: string; scene: string; content: string }>,
  settingsTemplates: [] as Array<{ id: string; name: string; category: string; scope: string; subject: string }>,
  scopeFallbackLabels: [] as string[],
  clientFolder: { id: '', label: '' },
  draftPreview: { title: '', context: '', text: '' },
}
