interface OpenModal {
  handleEscape: () => void
}

/** The dialogs that are open, the one on top last. */
const modals: OpenModal[] = []

export const removeModal = (modal: OpenModal) => {
  const index = modals.indexOf(modal)
  if (index > -1) modals.splice(index, 1)
}

export const pushModal = (modal: OpenModal) => {
  removeModal(modal)
  modals.push(modal)
}

// A slider or a radio button is an input as well, but its value is not a text to clear.
const isTextInput = (target: HTMLElement): target is HTMLInputElement => {
  return target.tagName == 'INPUT' && !/^(range|checkbox|radio|button|color|file)$/.test((target as HTMLInputElement).type)
}

/**
 * Escape first leaves what is being typed and then the dialog on top.
 * @returns whether there was something to leave
 */
export const handleEscape = (target: HTMLElement) => {
  if (isTextInput(target) && target.value) {
    target.value = ''
    target.blur()
    return true
  }
  // One key does not throw away a longer text.
  if (target.tagName == 'TEXTAREA') {
    target.blur()
    return true
  }
  if (modals.length) {
    modals.at(-1)!.handleEscape()
    return true
  }
  if (isTextInput(target)) {
    target.blur()
    return true
  }
  return false
}
