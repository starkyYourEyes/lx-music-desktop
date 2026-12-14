// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
// 这组请求头要与 ct=19、cv=2116 的桌面版 QQ 音乐身份保持一致，不能只改 UA。
export const QQ_RPC_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) QQMusic/21.16.0 Chrome/131.0.0.0 Safari/537.36'

export const withQQHeaders = (url: string | URL, headers?: Record<string, string>): Record<string, string> => {
  const result = { ...headers }
  if (!/^https:\/\/(?:[a-z0-9-]+\.)*y\.qq\.com\//i.test(String(url))) return result

  const names = new Set(Object.keys(result).map(name => name.toLowerCase()))
  if (!names.has('user-agent')) result['User-Agent'] = QQ_RPC_USER_AGENT
  if (!names.has('referer')) result.Referer = 'https://y.qq.com/'
  if (!names.has('origin')) result.Origin = 'https://y.qq.com'
  return result
}
