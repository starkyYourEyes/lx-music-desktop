// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
type AnyObject = Record<string, any>

export const asOptionalObject = (value: unknown): AnyObject | null => {
  return typeof value == 'object' && value != null && !Array.isArray(value) ? value as AnyObject : null
}

export const asObject = (value: unknown): AnyObject => asOptionalObject(value) ?? {}

export const asObjectArray = (value: unknown): AnyObject[] => {
  return Array.isArray(value) ? value.filter(item => typeof item == 'object' && item != null) : []
}
