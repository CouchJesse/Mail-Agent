import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  FAKE_DAV_PASSWORD,
  FAKE_DAV_USERNAME,
  startFakeDavServer,
  type FakeDavServer,
} from '../support/fakeDavServer'

describe('本地 CalDAV/CardDAV 假服务', () => {
  let server: FakeDavServer
  let authorization: string

  beforeEach(async () => {
    server = await startFakeDavServer()
    authorization = `Basic ${Buffer.from(`${FAKE_DAV_USERNAME}:${FAKE_DAV_PASSWORD}`).toString('base64')}`
  })

  afterEach(async () => {
    await server.close()
  })

  it('支持发现、集合查询与未认证拒绝', async () => {
    const unauthorized = await fetch(`${server.url}/dav/calendars/`, { method: 'PROPFIND' })
    expect(unauthorized.status).toBe(401)
    expect(unauthorized.headers.get('www-authenticate')).toContain('Basic')

    const discovery = await fetch(`${server.url}/.well-known/caldav`, {
      headers: { authorization },
      redirect: 'manual',
    })
    expect(discovery.status).toBe(301)
    expect(discovery.headers.get('location')).toBe('/dav/calendars/')

    const calendars = await fetch(`${server.url}/dav/calendars/`, {
      method: 'PROPFIND',
      headers: { authorization, depth: '1' },
    })
    expect(calendars.status).toBe(207)
    const calendarXml = await calendars.text()
    expect(calendarXml).toContain('Fixture Work')
    expect(calendarXml).toContain('Fixture Personal')
    expect(calendarXml).toContain('urn:ietf:params:xml:ns:caldav')

    const addressBooks = await fetch(`${server.url}/dav/addressbooks/`, {
      method: 'PROPFIND',
      headers: { authorization },
    })
    expect(addressBooks.status).toBe(207)
    expect(await addressBooks.text()).toContain('Fixture Contacts')
  })

  it('支持 Calendar REPORT、VEVENT 读取与写回', async () => {
    const report = await fetch(`${server.url}/dav/calendars/work/`, {
      method: 'REPORT',
      headers: { authorization, 'content-type': 'application/xml' },
      body: '<?xml version="1.0"?><c:calendar-query xmlns:c="urn:ietf:params:xml:ns:caldav"/>',
    })
    expect(report.status).toBe(207)
    expect(await report.text()).toContain('Fixture Planning')

    const created = await fetch(`${server.url}/dav/calendars/work/new-event.ics`, {
      method: 'PUT',
      headers: { authorization, 'content-type': 'text/calendar' },
      body: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:new@example.test\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n',
    })
    expect(created.status).toBe(201)
    const fetched = await fetch(`${server.url}/dav/calendars/work/new-event.ics`, {
      headers: { authorization },
    })
    expect(fetched.status).toBe(200)
    expect(await fetched.text()).toContain('UID:new@example.test')

    const removed = await fetch(`${server.url}/dav/calendars/work/new-event.ics`, {
      method: 'DELETE',
      headers: { authorization },
    })
    expect(removed.status).toBe(204)
    const afterDelete = await fetch(`${server.url}/dav/calendars/work/new-event.ics`, {
      headers: { authorization },
    })
    expect(afterDelete.status).toBe(404)
  })

  it('支持 CardDAV REPORT、VCARD 读取与写回', async () => {
    const report = await fetch(`${server.url}/dav/addressbooks/contacts/`, {
      method: 'REPORT',
      headers: { authorization, 'content-type': 'application/xml' },
      body: '<?xml version="1.0"?><c:addressbook-query xmlns:c="urn:ietf:params:xml:ns:carddav"/>',
    })
    expect(report.status).toBe(207)
    expect(await report.text()).toContain('Fixture Contact')

    const created = await fetch(`${server.url}/dav/addressbooks/contacts/new-contact.vcf`, {
      method: 'PUT',
      headers: { authorization, 'content-type': 'text/vcard' },
      body: 'BEGIN:VCARD\r\nVERSION:4.0\r\nFN:New Fixture\r\nEND:VCARD\r\n',
    })
    expect(created.status).toBe(201)
    const fetched = await fetch(`${server.url}/dav/addressbooks/contacts/new-contact.vcf`, {
      headers: { authorization },
    })
    expect(fetched.status).toBe(200)
    expect(await fetched.text()).toContain('FN:New Fixture')
  })
})
