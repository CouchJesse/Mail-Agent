import { createServer, type Server, type Socket } from 'node:net'

export interface FakeImapServer {
  port: number
  commands: string[]
  close: () => Promise<void>
}

const MAILBOXES = [
  { flags: '\\HasNoChildren', name: 'INBOX' },
  { flags: '\\HasNoChildren \\Sent', name: 'Sent' },
  { flags: '\\HasNoChildren \\Drafts', name: 'Drafts' },
  { flags: '\\HasNoChildren \\Trash', name: 'Trash' },
]

function quote(value: string): string {
  return `"${value.replace(/"/g, '\\"')}"`
}

/**
 * 最小 IMAP4rev1 PREAUTH 服务器，仅用于本地协议夹具。
 * 它不接收密码，避免在测试中引入“明文凭据”路径；客户端用空凭据连接。
 */
export function startFakeImapServer(): Promise<FakeImapServer> {
  return new Promise((resolve) => {
    const commands: string[] = []
    const sockets = new Set<Socket>()
    const server: Server = createServer((socket: Socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.on('error', () => undefined)
      socket.write('* PREAUTH [CAPABILITY IMAP4rev1] fixture IMAP ready\r\n')
      let buffer = ''
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8')
        for (;;) {
          const end = buffer.indexOf('\r\n')
          if (end === -1) return
          const line = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          if (!line) continue
          commands.push(line)
          const match = /^(\S+)\s+([A-Za-z]+)(?:\s+(.*))?$/.exec(line)
          if (!match) continue
          const [, tag, command, rest = ''] = match
          const verb = command.toUpperCase()
          if (verb === 'CAPABILITY') {
            socket.write('* CAPABILITY IMAP4rev1\r\n')
            socket.write(`${tag} OK CAPABILITY completed\r\n`)
          } else if (verb === 'LIST') {
            // LIST "" "" 是 RFC 3501 的特殊形式，只返回层次分隔符与根前缀。
            // 返回实际目录会被客户端误当成命名空间前缀。
            if (/^""\s+""$/.test(rest.trim())) {
              socket.write('* LIST (\\Noselect) "/" ""\r\n')
            } else {
              for (const mailbox of MAILBOXES) {
                socket.write(`* LIST (${mailbox.flags}) "/" ${quote(mailbox.name)}\r\n`)
              }
            }
            socket.write(`${tag} OK LIST completed\r\n`)
          } else if (verb === 'LSUB') {
            for (const mailbox of MAILBOXES) {
              socket.write(`* LSUB (${mailbox.flags}) "/" ${quote(mailbox.name)}\r\n`)
            }
            socket.write(`${tag} OK LSUB completed\r\n`)
          } else if (verb === 'SELECT' || verb === 'EXAMINE') {
            socket.write('* 1 EXISTS\r\n* 0 RECENT\r\n')
            socket.write('* FLAGS (\\Seen \\Answered \\Flagged \\Deleted \\Draft)\r\n')
            socket.write('* OK [PERMANENTFLAGS (\\Seen \\Answered \\Flagged \\Deleted \\Draft \\*)]\r\n')
            socket.write('* OK [UIDVALIDITY 42] Fixture UIDVALIDITY\r\n')
            socket.write('* OK [UIDNEXT 2] Fixture UIDNEXT\r\n')
            socket.write(`${tag} OK [READ-WRITE] ${verb} completed\r\n`)
          } else if (verb === 'STATUS') {
            const mailbox = rest.trim().split(/\s+/)[0] ?? quote('INBOX')
            socket.write(`* STATUS ${mailbox} (MESSAGES 1 UNSEEN 1 UIDNEXT 2 UIDVALIDITY 42)\r\n`)
            socket.write(`${tag} OK STATUS completed\r\n`)
          } else if (verb === 'NOOP' || verb === 'CHECK' || verb === 'IDLE') {
            if (verb === 'IDLE') {
              socket.write('+ idling\r\n')
              socket.write(`${tag} OK IDLE completed\r\n`)
            } else {
              socket.write(`${tag} OK ${verb} completed\r\n`)
            }
          } else if (verb === 'LOGOUT') {
            socket.write('* BYE fixture logging out\r\n')
            socket.write(`${tag} OK LOGOUT completed\r\n`)
            socket.end()
          } else {
            socket.write(`${tag} BAD fixture does not implement ${verb}\r\n`)
          }
        }
      })
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({
        port,
        commands,
        close: () =>
          new Promise<void>((resolveClose) => {
            for (const socket of sockets) socket.destroy()
            server.close(() => resolveClose())
          }),
      })
    })
  })
}
