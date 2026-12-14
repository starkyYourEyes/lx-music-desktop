// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
// 桌面端的数据段回退链。手机端读二维码状态时只取 body.data，接入时请保留该取法。
export const kugouPayloadOf = (result: any): any => result?.body?.data ?? result?.body ?? result?.data ?? result ?? {}

// 调用方选择数据段，保留原始字段供各端按自己的规则取昵称和头像。
export const kugouProfileDataOf = (data: any): any => data?.userInfo ?? data?.userinfo ?? data?.info ?? data

export const kugouProfileUserId = (user: any): string | undefined => {
  const id = user?.userId ?? user?.userid ?? user?.user_id ?? user?.uid
  return id == null ? undefined : String(id)
}

export const kugouInvalidAccountCode = (result: any): number | null => {
  const response = result?.response ?? result
  const body = response?.body ?? response
  for (const value of [body?.error_code, body?.errcode, body?.code, body?.status, body?.data?.code, response?.code]) {
    const code = Number(value)
    if (code == 401 || code == 403 || code == 1001 || code == 2001) return code
  }
  return null
}

export const kugouQrStateForCode = (code: number): 'waiting' | 'scanned' | 'success' | 'expired' => {
  if (code == 1) return 'waiting'
  if (code == 2) return 'scanned'
  if (code == 4) return 'success'
  return 'expired'
}

export const kugouQrCredentials = (result: any): { userid: string, token: string } => {
  const data = kugouPayloadOf(result)
  return { userid: String(data?.userid ?? ''), token: String(data?.token ?? '') }
}
