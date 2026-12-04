<template>
  <dd class="setting-group">
    <h3 v-if="title" :id="titleId">{{ title }}</h3>
    <slot />
  </dd>
</template>

<script>
export default {
  props: {
    title: {
      type: String,
      default: undefined,
    },
    titleId: {
      type: String,
      default: undefined,
    },
  },
}
</script>
