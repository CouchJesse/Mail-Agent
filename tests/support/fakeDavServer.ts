import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

export const FAKE_DAV_USERNAME = 'fixture-user'
export const FAKE_DAV_PASSWORD = 'fixture-pass'

export interface FakeDavServer {
  url: string
  requests: Array<{ method: string; path: string; authorization: string | undefined }>
  close: () => Promise<void>
}

const EVENT_PATH = '/dav/calendars/work/event-1.ics'
const CONTACT_PATH = '/dav/addressbooks/contacts/contact-1.vcf'

const FIXTURE_EVENT = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Mail Agent Fixture//EN',
  'BEGIN:VEVENT',
  'UID:fixture-event-1@example.test',
  'DTSTAMP:20261228T010000Z',
  'DTSTART:20261229T020000Z',
  'DTEND:20261229T030000Z',
  'SUMMARY:Fixture Planning',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n')

const FIXTURE_CONTACT = [
  'BEGIN:VCARD',
  'VERSION:4.0',
  'UID:fixture-contact-1',
  'FN:Fixture Contact',
  'EMAIL:fixture.contact@example.test',
  'END:VCARD',
  '',
].join('\r\n')

const EXPECTED_AUTH = `Basic ${Buffer.from(`${FAKE_DAV_USERNAME}:${FAKE_DAV_PASSWORD}`).toString('base64')}`

function xmlResponse(res: ServerResponse, body: string): void {
  res.writeHead(207, { 'content-type': 'application/xml; charset=utf-8' })
  res.end(body)
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => resolve(body))
  })
}

function propfindCalendars(): string {
  const collection = (name: string, displayName: string) => `
    <d:response>
      <d:href>/dav/calendars/${name}/</d:href>
      <d:propstat>
        <d:prop>
          <d:displayname>${displayName}</d:displayname>
          <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
          <d:current-user-privilege-set><d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege></d:current-user-privilege-set>
        </d:prop>
        <d:status>HTTP/1.1 200 OK</d:status>
      </d:propstat>
    </d:response>`
  return `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/dav/calendars/</d:href>
    <d:propstat>
      <d:prop><d:displayname>Fixture Calendars</d:displayname><d:resourcetype><d:collection/></d:resourcetype></d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
  ${collection('work', 'Fixture Work')}
  ${collection('personal', 'Fixture Personal')}
</d:multistatus>`
}

function propfindAddressBooks(): string {
  const collection = (name: string, displayName: string) => `
    <d:response>
      <d:href>/dav/addressbooks/${name}/</d:href>
      <d:propstat>
        <d:prop>
          <d:displayname>${displayName}</d:displayname>
          <d:resourcetype><d:collection/><card:addressbook/></d:resourcetype>
        </d:prop>
        <d:status>HTTP/1.1 200 OK</d:status>
      </d:propstat>
    </d:response>`
  return `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav">
  ${collection('contacts', 'Fixture Contacts')}
</d:multistatus>`
}

function reportCalendar(events: Map<string, string>): string {
  const responses = Array.from(events.entries())
    .map(
      ([path, content]) => `
    <d:response>
      <d:href>${path}</d:href>
      <d:propstat>
        <d:prop>
          <d:getetag>"fixture-${path.split('/').pop()}"</d:getetag>
          <cal:calendar-data>${content.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</cal:calendar-data>
        </d:prop>
        <d:status>HTTP/1.1 200 OK</d:status>
      </d:propstat>
    </d:response>`,
    )
    .join('')
  return `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">${responses}
</d:multistatus>`
}

function reportAddressBook(contacts: Map<string, string>): string {
  const responses = Array.from(contacts.entries())
    .map(
      ([path, content]) => `
    <d:response>
      <d:href>${path}</d:href>
      <d:propstat>
        <d:prop>
          <d:getetag>"fixture-${path.split('/').pop()}"</d:getetag>
          <card:address-data>${content.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</card:address-data>
        </d:prop>
        <d:status>HTTP/1.1 200 OK</d:status>
      </d:propstat>
    </d:response>`,
    )
    .join('')
  return `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav">${responses}
</d:multistatus>`
}

/**
 * 可写回的本地 CalDAV/CardDAV 假服务，只用于协议与 UI 集成测试。
 * 固定测试凭据、合成 VEVENT/VCARD 和回环监听均不可用于生产。
 */
export function startFakeDavServer(): Promise<FakeDavServer> {
  return new Promise((resolve) => {
    const requests: FakeDavServer['requests'] = []
    const events = new Map<string, string>([[EVENT_PATH, FIXTURE_EVENT]])
    const contacts = new Map<string, string>([[CONTACT_PATH, FIXTURE_CONTACT]])
    const server: Server = createServer(async (req, res) => {
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      const authorization = req.headers.authorization
      requests.push({ method: req.method ?? '', path, authorization })

      if (authorization !== EXPECTED_AUTH) {
        res.writeHead(401, { 'www-authenticate': 'Basic realm="Mail Agent fixture"' })
        res.end('authentication required')
        return
      }

      if (req.method === 'GET' && path === '/.well-known/caldav') {
        res.writeHead(301, { location: '/dav/calendars/' })
        res.end()
        return
      }
      if (req.method === 'GET' && path === '/.well-known/carddav') {
        res.writeHead(301, { location: '/dav/addressbooks/' })
        res.end()
        return
      }
      if (req.method === 'PROPFIND' && path === '/dav/calendars/') {
        await readBody(req)
        xmlResponse(res, propfindCalendars())
        return
      }
      if (req.method === 'PROPFIND' && path === '/dav/addressbooks/') {
        await readBody(req)
        xmlResponse(res, propfindAddressBooks())
        return
      }
      if (req.method === 'REPORT' && path === '/dav/calendars/work/') {
        await readBody(req)
        xmlResponse(res, reportCalendar(events))
        return
      }
      if (req.method === 'REPORT' && path === '/dav/addressbooks/contacts/') {
        await readBody(req)
        xmlResponse(res, reportAddressBook(contacts))
        return
      }

      const eventMatch = /^\/dav\/calendars\/work\/([^/]+\.ics)$/.exec(path)
      if (eventMatch) {
        if (req.method === 'GET') {
          const content = events.get(path)
          if (!content) {
            res.writeHead(404)
            res.end()
          } else {
            res.writeHead(200, {
              'content-type': 'text/calendar; charset=utf-8',
              etag: `"fixture-${eventMatch[1]}"`,
            })
            res.end(content)
          }
          return
        }
        if (req.method === 'PUT') {
          const body = await readBody(req)
          if (!body.includes('BEGIN:VCALENDAR')) {
            res.writeHead(400)
            res.end('invalid calendar data')
            return
          }
          const existed = events.has(path)
          events.set(path, body)
          res.writeHead(existed ? 204 : 201, { etag: `"fixture-${eventMatch[1]}"` })
          res.end()
          return
        }
        if (req.method === 'DELETE') {
          const existed = events.delete(path)
          res.writeHead(existed ? 204 : 404)
          res.end()
          return
        }
      }

      const contactMatch = /^\/dav\/addressbooks\/contacts\/([^/]+\.vcf)$/.exec(path)
      if (contactMatch) {
        if (req.method === 'GET') {
          const content = contacts.get(path)
          if (!content) {
            res.writeHead(404)
            res.end()
          } else {
            res.writeHead(200, { 'content-type': 'text/vcard; charset=utf-8' })
            res.end(content)
          }
          return
        }
        if (req.method === 'PUT') {
          const body = await readBody(req)
          if (!body.includes('BEGIN:VCARD')) {
            res.writeHead(400)
            res.end('invalid contact data')
            return
          }
          const existed = contacts.has(path)
          contacts.set(path, body)
          res.writeHead(existed ? 204 : 201)
          res.end()
          return
        }
        if (req.method === 'DELETE') {
          const existed = contacts.delete(path)
          res.writeHead(existed ? 204 : 404)
          res.end()
          return
        }
      }

      res.writeHead(404)
      res.end('fixture resource not found')
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({
        url: `http://127.0.0.1:${port}`,
        requests,
        close: () =>
          new Promise<void>((resolveClose) => {
            server.closeAllConnections()
            server.close(() => resolveClose())
          }),
      })
    })
  })
}
