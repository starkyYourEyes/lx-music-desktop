// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
const cookieAttributes = new Set([
  'domain', 'expires', 'httponly', 'max-age', 'path', 'samesite', 'secure', 'priority', 'partitioned',
])

export const parseCookie = (cookie: string): Map<string, string> => {
  const cookies = new Map<string, string>()
  if (!cookie) return cookies
  for (const part of String(cookie).split(/;|,\s*(?=[^;,=\s]+=)/)) {
    const index = part.indexOf('=')
    if (index < 1) continue
    const name = part.slice(0, index).trim()
    if (!name || cookieAttributes.has(name.toLowerCase())) continue
    cookies.set(name, part.slice(index + 1).trim())
  }
  return cookies
}

export const serializeCookie = (cookies: Map<string, string>): string => {
  return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ')
}

export const splitSetCookie = (header: string | readonly string[]): string[] => {
  const values = typeof header === 'string' ? [header] : header
  // 只在下一个名值对之前拆分，保留 Expires 日期中的逗号。
  return values.flatMap(value => value.split(/,\s*(?=[^;,=\s]+=)/)).map(part => part.trim()).filter(Boolean)
}

export const mergeSetCookie = (cookie: string, setCookie: string | readonly string[]): string => {
  const cookies = parseCookie(cookie)
  for (const value of splitSetCookie(setCookie)) {
    let currentName = ''
    for (const part of value.split(';')) {
      const separator = part.indexOf('=')
      if (separator < 1) continue
      const name = part.slice(0, separator).trim()
      const content = part.slice(separator + 1).trim()
      const attribute = name.toLowerCase()
      if (cookieAttributes.has(attribute)) {
        if (attribute === 'max-age' && content !== '' && Number(content) <= 0) cookies.delete(currentName)
        continue
      }
      currentName = name
      if (content) cookies.set(name, content)
      else cookies.delete(name)
    }
  }
  return serializeCookie(cookies)
}
