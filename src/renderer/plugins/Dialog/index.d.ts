import type { Plugin } from 'vue'

interface DialogOptions {
  message?: string
  teleport?: string
  showCancel?: boolean
  cancelButtonText?: string
  confirmButtonText?: string
  selection?: boolean
}

interface Dialog {
  (options: string | DialogOptions): Promise<boolean>
  confirm: (options: string | DialogOptions) => Promise<boolean>
  confirmWithCheckbox: (options: DialogOptions & { checkboxLabel: string }) => Promise<{
    confirmed: boolean
    checked: boolean
  }>
}

export const dialog: Dialog
declare const dialogPlugin: Plugin
export default dialogPlugin
