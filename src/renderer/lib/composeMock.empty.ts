/** 生产构建占位模块：不包含任何写信演示内容。 */
export const composeMockDefaults = {
  recipient: null,
  replySubject: '',
  forwardSubject: '',
  replyTitle: '',
  forwardTitle: '',
  aiDraftHtml: '',
  replyDraftHtml: '',
  attachments: [] as Array<{ id: string; name: string; size: string; kind: 'sheet' | 'pdf'; sizeBytes: number }>,
  extraAttachment: null as { id: string; name: string; size: string; kind: 'sheet' | 'pdf'; sizeBytes: number } | null,
  ccSuggestion: { name: '', email: '' },
  bccSuggestion: { name: '', email: '' },
  replyQuoteFrom: '',
  replyQuoteText: '',
  polishOriginal: '',
  polishRewritten: '',
  polishConcise: '',
  polishEnglish: '',
}

export const composeTemplates: Array<{
  id: string
  name: string
  category: string
  subject: string
  scope: string
  preview: string
}> = []
