<template>
  <common-mode-popup-btn :modes="privateFmModes" :value="privateFmModeId" @change="setPrivateFmMode" />
</template>

<script setup lang="ts">
import { setPrivateFmMode } from '@renderer/store/privateFm/action'
import { privateFmModeId, privateFmModes } from '@renderer/store/privateFm/state'
</script>
