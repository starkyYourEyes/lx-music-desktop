/** One icon button at the end of a row, see RowButtons.vue. */
export interface RowButton {
  action: string
  icon: string
  label: string
  disabled?: boolean
  /** Only for a switch. */
  pressed?: boolean
}
