<template lang="pug">
dt#about {{ $t('setting__about') }}
SettingGroup
  SettingRow(label="开源地址" description="本软件完全免费，代码已开源")
    template(#control)
      span.hover.underline(:aria-label="$t('setting__click_open')" @click="openUrl(projectIdentity.repositoryUrl + '#readme')") {{ projectIdentity.repositoryUrl }}
  SettingRow(label="最新版下载")
    template(#control)
      span.hover.underline(:aria-label="$t('setting__click_open')" @click="openUrl(projectIdentity.releasesUrl)") GitHub Releases
  SettingRow(label="使用帮助" description="本软件没有客服，常见的使用问题整理在项目说明里，请先仔细阅读")
    template(#control)
      span.hover.underline(:aria-label="$t('setting__click_open')" @click="openUrl(projectIdentity.repositoryUrl + '#readme')") 项目说明
  SettingRow(label="问题反馈" description="阅读项目说明后仍有问题，可以到 GitHub 提出")
    template(#control)
      span.hover.underline(:aria-label="$t('setting__click_open')" @click="openUrl(projectIdentity.issuesUrl)") 提交&nbsp;Issue
  SettingRow(label="许可协议" description="你已签署本软件的许可协议")
    template(#control)
      span
        | 在线版本在
        strong.hover.underline(:aria-label="$t('setting__click_open')" @click="openUrl(projectIdentity.repositoryUrl + '#许可证与来源')") 这里
      base-btn(min @click="handleShowPact") 查看
dd(:class="$style.note")
  p
    | 目前本项目的原始发布地址
    strong 只有&nbsp;GitHub
    | ，其他渠道均为第三方转载发布，可信度请自行鉴别。
    strong 本项目没有微信公众号之类的所谓「官方账号」，谨防被骗！
  p 由于软件开发的初衷仅是为了对新技术的学习与研究，因此软件直至停止维护都将会一直保持纯净。
  p
    | By:&nbsp;
    strong {{ projectIdentity.authorName }}
    | ，基于 LX Music 修改，原作者
    strong 落雪无痕
</template>

<script>
import { isShowPact } from '@renderer/store'
import { openUrl } from '@common/utils/electron'
import { PROJECT_IDENTITY } from '@common/projectIdentity'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'

export default {
  name: 'SettingAbout',
  components: {
    SettingGroup,
    SettingRow,
  },
  setup() {
    const handleShowPact = () => {
      isShowPact.value = true
    }
    return {
      openUrl,
      handleShowPact,
      projectIdentity: PROJECT_IDENTITY,
    }
  },
}
</script>

<style lang="less" module>
.note {
  line-height: 1.7;

  p + p {
    margin-top: 8px;
  }
}
</style>
