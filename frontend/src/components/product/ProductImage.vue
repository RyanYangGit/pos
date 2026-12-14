<script setup lang="ts">
import { ref, watch } from 'vue'
import { cachedImageUrl, loadImageUrl } from '@/utils/productImages'

const props = defineProps<{ imageId: string }>()
const url = ref<string | null>(null)

watch(() => props.imageId, async (id) => {
  url.value = cachedImageUrl(id)
  if (url.value) return
  const loaded = await loadImageUrl(id)
  if (props.imageId === id) url.value = loaded
}, { immediate: true })
</script>

<template>
  <img v-if="url" :src="url" alt="" class="product-image" />
  <span v-else class="product-image" />
</template>

<style scoped>
.product-image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
