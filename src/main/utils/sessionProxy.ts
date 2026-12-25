export interface SessionProxyConfig {
  host: string
  port: number
  /** Hosts to reach without the proxy, written like Chromium's `proxy-bypass-list`. Left out, these are the local ones. */
  bypassRules?: string
}

export const configureSessionProxy = async(
  targetSession: Electron.Session,
  proxy: SessionProxyConfig | null,
): Promise<void> => {
  if (proxy?.host) {
    await targetSession.setProxy({
      mode: 'fixed_servers',
      proxyRules: `http://${proxy.host}:${proxy.port}`,
      proxyBypassRules: proxy.bypassRules ?? '<local>',
    })
    return
  }

  await targetSession.setProxy({
    mode: 'direct',
  })
}
