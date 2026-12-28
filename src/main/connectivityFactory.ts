import {
  ConnectivityTester,
  createImapFlowProbe,
  createNodemailerProbe,
  createPop3Probe,
  type ConnectivityDeps,
} from './adapters/connectivity'

/** 组装生产环境使用的 IMAP / SMTP / POP3 连通性探测器 */
export function createDefaultConnectivityTester(overrides: Partial<ConnectivityDeps> = {}): ConnectivityTester {
  const timeoutMs = overrides.timeoutMs
  return new ConnectivityTester({
    createImap: (creds) => createImapFlowProbe(creds, timeoutMs),
    createSmtp: (creds) => createNodemailerProbe(creds, timeoutMs),
    createPop3: (creds) => createPop3Probe(creds, timeoutMs),
    ...overrides,
  })
}
