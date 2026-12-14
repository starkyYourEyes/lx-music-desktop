// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
// SDK 失败时 reject 的是 { status, body: { code, msg }, cookie }：只取文字，不能整体转成字符串（带着 cookie）
export const errorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message
  if (typeof error == 'string') return error
  const body = (error as { body?: { message?: unknown, msg?: unknown } } | null)?.body
  const message = body?.message ?? body?.msg
  return typeof message == 'string' && message ? message : 'Unknown error'
}
