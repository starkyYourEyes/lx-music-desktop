<template lang="pug">
dt#hot_key {{ $t('setting__hot_key') }}
SettingGroup(:title="$t('setting__hot_key_local_title')" title-id="hot_key_local_title")
  SettingRow(:label="$t('setting__is_enable')" label-for="setting_download_hotKeyLocal")
    template(#control)
      SettingSwitch(id="setting_download_hotKeyLocal" v-model="current_hot_key.local.enable" @change="handleHotKeySaveConfig")
  .setting-block
    div(:class="$style.hotKeyContainer" :style="{ opacity: current_hot_key.local.enable ? 1 : .6 }")
      div(v-for="(item, index) in allHotKeys.local" :key="index" :class="$style.hotKeyItem")
        h4(:class="$style.hotKeyItemTitle") {{ $t('setting__hot_key_' + item.name) }}
        base-input(
          :class="$style.hotKeyItemInput" readonly :auto-paste="false"
          :placeholder="$t('setting__hot_key_unset_input')" :value="hotKeyConfig.local[item.name] && formatHotKeyName(hotKeyConfig.local[item.name].key)"
          @keyup.prevent
          @focus="handleHotKeyFocus($event, item, 'local')"
          @blur="handleHotKeyBlur($event, item, 'local')")
SettingGroup(:title="$t('setting__hot_key_global_title')" title-id="hot_key_global_title")
  SettingRow(:label="$t('setting__is_enable')" label-for="setting_download_hotKeyGlobal")
    template(#control)
      SettingSwitch(id="setting_download_hotKeyGlobal" v-model="current_hot_key.global.enable" @change="handleEnableHotKey")
  .setting-block
    div(:class="$style.hotKeyContainer" :style="{ opacity: current_hot_key.global.enable ? 1 : .6 }")
      div(v-for="(item, index) in allHotKeys.global" :key="index" :class="$style.hotKeyItem")
        h4(:class="$style.hotKeyItemTitle") {{ $t('setting__hot_key_' + item.name) }}
        base-input(
          :class="[$style.hotKeyItemInput, hotKeyConfig.global[item.name] && hotKeyStatus[hotKeyConfig.global[item.name].key] && hotKeyStatus[hotKeyConfig.global[item.name].key].status === false ? $style.hotKeyFailed : null]"
          :value="hotKeyConfig.global[item.name] && formatHotKeyName(hotKeyConfig.global[item.name].key)" :auto-paste="false" readonly :placeholder="$t('setting__hot_key_unset_input')" @input.prevent
          @focus="handleHotKeyFocus($event, item, 'global')"
          @blur="handleHotKeyBlur($event, item, 'global')")
</template>

<script>
import { ref, onBeforeUnmount, toRaw, shallowReactive } from '@common/utils/vueTools'
import { allHotKeys, hotKeySetEnable, hotKeySetConfig, hotKeyGetStatus } from '@renderer/utils/ipc'
import { formatHotKeyName } from '@renderer/utils/compositions/useHotKeyName'
import { useI18n } from '@renderer/plugins/i18n'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'

export default {
  name: 'SettingHotKey',
  components: {
    SettingGroup,
    SettingRow,
    SettingSwitch,
  },
  setup() {
    const t = useI18n()
    const current_hot_key = ref({
      local: {
        enable: false,
        keys: {},
      },
      global: {
        enable: false,
        keys: {},
      },
    })

    const hotKeyConfig = ref({
      local: {},
      global: {},
    })

    const hotKeyStatus = ref({})
    let isEditHotKey = false
    let hotKeyTargetInput
    let newHotKey
    let tip

    const initHotKeyConfig = () => {
      let config = {}
      for (const [type, typeInfo] of Object.entries(current_hot_key.value)) {
        let configInfo = config[type] = {}
        for (const [key, info] of Object.entries(typeInfo.keys)) {
          if (!info.name) continue
          configInfo[info.name] = shallowReactive({
            key,
            info,
          })
        }
      }
      hotKeyConfig.value = config
    }

    const handleHotKeyFocus = (event, info, type) => {
      setTimeout(async() => {
        await hotKeySetEnable(false)
        window.lx.isEditingHotKey = true
        isEditHotKey = true
        let config = hotKeyConfig.value[type][info.name]
        newHotKey = config?.key
        hotKeyTargetInput = event.target
        event.target.value = tip = t('setting__hot_key_tip_input')
      })
    }

    const handleHotKeyBlur = (event, info, type) => {
      setTimeout(async() => {
        await hotKeySetEnable(true)
        window.lx.isEditingHotKey = false
        isEditHotKey = false
        const prevInput = hotKeyTargetInput
        hotKeyTargetInput = null
        if (prevInput?.value == tip) {
          prevInput.value = newHotKey ? formatHotKeyName(newHotKey) : ''
          return
        }
        let config = hotKeyConfig.value[type][info.name]
        let originKey
        if (type == 'global' && newHotKey && current_hot_key.value.global.enable) {
          try {
            await hotKeySetConfig({
              action: 'register',
              data: {
                key: newHotKey,
                info,
              },
            })
          } catch (error) {
            console.log(error)
            return
          }
        }
        if (config) {
          if (config.key == newHotKey) return
          originKey = config.key
          // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
          delete current_hot_key.value[type].keys[config.key]
        } else if (!newHotKey) return

        if (newHotKey) {
          for (const [tempType, tempInfo] of Object.entries(current_hot_key.value)) {
            if (tempType == type) continue
            config = tempInfo.keys[newHotKey]
            if (config) {
              console.log(newHotKey, info, config, info.name, config.name)
              // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
              delete current_hot_key.value[tempType].keys[newHotKey]
              break
            }
          }
          current_hot_key.value[type].keys[newHotKey] = info
        }

        initHotKeyConfig()
        // console.log(this.current_hot_key.global.keys)
        if (originKey && current_hot_key.value.global.enable) {
          try {
            await hotKeySetConfig({
              action: 'unregister',
              data: originKey,
            })
          } catch (error) {
            console.log(error)
          }
        }
        await handleHotKeySaveConfig()
        await getHotKeyStatus()
      })
    }

    const handleKeyDown = ({ event, keys, key, type }) => {
      // if (!event || event.repeat) return
      if (!event || event.repeat || type == 'up' || !isEditHotKey) return
      event.preventDefault()
      // console.log(event, key)
      switch (key) {
        case 'delete':
        case 'backspace':
          key = ''
          break
      }
      hotKeyTargetInput.value = formatHotKeyName(key)
      // console.log(keys, key, type)
      newHotKey = key
    }
    // const handleUpdateHotKeyConfig = (config) => {
    //   // console.log(config)
    //   for (const [type, info] of Object.entries(config)) {
    //     current_hot_key.value[type] = info
    //   }
    // }
    const handleHotKeySaveConfig = async() => {
      // console.log(this.current_hot_key)
      await hotKeySetConfig({
        action: 'config',
        data: toRaw(current_hot_key.value),
      })
    }
    const handleEnableHotKey = async() => {
      await hotKeySetConfig({
        action: 'enable',
        data: current_hot_key.value.global.enable,
      })
      await handleHotKeySaveConfig()
      await getHotKeyStatus()
    }
    const getHotKeyStatus = async() => {
      return hotKeyGetStatus().then(status => {
        // console.log(status)
        hotKeyStatus.value = status
        return status
      })
    }

    current_hot_key.value = window.lx.appHotKeyConfig
    initHotKeyConfig()
    void getHotKeyStatus()

    window.app_event.on('keyDown', handleKeyDown)

    onBeforeUnmount(() => {
      window.app_event.off('keyDown', handleKeyDown)
    })

    return {
      // appSetting,
      allHotKeys,
      current_hot_key,
      hotKeyConfig,
      hotKeyStatus,
      handleHotKeyFocus,
      handleHotKeyBlur,
      handleEnableHotKey,
      formatHotKeyName,
      handleHotKeySaveConfig,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.hotKeyContainer {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
  gap: 14px 20px;
  padding: 2px 0 6px;
}
.hotKeyItemTitle {
  .mixin-ellipsis-1();
  padding-bottom: 5px;
  color: var(--color-font-label);
  font-size: 12.5px;
  font-weight: 400;
}
.hotKeyItemInput {
  width: 100%;
  box-sizing: border-box;

  &:focus {
    background-color: var(--color-fill-strong);
    text-decoration: none;
  }
}
.hotKeyFailed {
  text-decoration: line-through;
}
</style>
