const PREFIX = /^\s*((re|fw|fwd|回复|转发)\s*[:：]\s*)+/i

export function normalizeSubject(subject: string): string {
  return subject.replace(PREFIX, '').trim().replace(/\s+/g, ' ').toLowerCase()
}
