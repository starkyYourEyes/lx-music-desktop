import Dialog from './Dialog.vue'
import { createApp } from 'vue'


const defaultOptions = {
  message: '',
  teleport: '#root',
  showCancel: false,
  cancelButtonText: '',
  confirmButtonText: '',
  selection: false,
  checkboxLabel: '',
}

let dialogId = 0

const showDialog = function(options, withCheckbox = false) {
  const { message, showCancel, cancelButtonText, confirmButtonText, teleport, selection, checkboxLabel } =
    Object.assign({}, defaultOptions, typeof options == 'string' ? { message: options } : options || {})
  return new Promise((resolve, reject) => {
    let app = createApp(Dialog, {
      afterLeave() {
        app?.unmount()
        app = null
      },
    })

    let instance = app.mount(document.createElement('div'))

    // 属性设置
    instance.visible = true
    instance.message = message
    instance.showCancel = showCancel
    instance.cancelButtonText = cancelButtonText
    instance.confirmButtonText = confirmButtonText
    instance.teleport = teleport
    instance.selection = selection
    instance.checkboxLabel = withCheckbox ? checkboxLabel : ''
    instance.checkboxId = `dialog-checkbox-${++dialogId}`

    // 挂载
    document.getElementById('container').appendChild(instance.$el)

    instance.handleCancel = () => {
      instance.visible = false
      resolve(withCheckbox ? { confirmed: false, checked: instance.checkboxChecked } : false)
    }

    instance.handleComfirm = () => {
      instance.visible = false
      resolve(withCheckbox ? { confirmed: true, checked: instance.checkboxChecked } : true)
    }
  })
}

export const dialog = options => showDialog(options)

dialog.confirm = options => dialog(
  typeof options == 'string'
    ? { message: options, showCancel: true }
    : { ...options, showCancel: true },
)

dialog.confirmWithCheckbox = options => showDialog({ ...options, showCancel: true }, true)

const dialogPlugin = {
  install(Vue, options) {
    Vue.config.globalProperties.$dialog = dialog
  },
}

export default dialogPlugin
