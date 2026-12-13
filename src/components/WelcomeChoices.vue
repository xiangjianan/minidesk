<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ChevronRight, Image, Plus } from "lucide-vue-next";
import { EXAMPLE_DESKTOP_TEXT } from "../state/exampleDesktopText";
import type { AppLanguage } from "../types";

const props = defineProps<{ language: AppLanguage; loading: boolean }>();
defineEmits<{ blank: []; example: [] }>();

const text = computed(() => EXAMPLE_DESKTOP_TEXT[props.language]);
const photo = ref("");
onMounted(async () => {
  // Only the first visit needs this preview. Keep both choices usable offline.
  try {
    photo.value = (await import("../example-seaside.jpg?inline")).default;
  } catch {
    // Keep the image glyph when the optional preview isn't cached.
  }
});
</script>

<template>
  <div class="welcome-choices">
    <button type="button" data-tab-stop data-testid="skip-example-desktop" :disabled="loading" @click="$emit('blank')">
      <span class="welcome-preview is-blank" aria-hidden="true"><Plus :size="22" /></span>
      <span><strong>{{ text.skip }}</strong>{{ text.blankHint }}</span>
      <ChevronRight :size="16" aria-hidden="true" />
    </button>
    <button type="button" data-tab-stop data-testid="load-example-desktop" :disabled="loading" :aria-busy="loading" @click="$emit('example')">
      <span class="welcome-preview" aria-hidden="true">
        <img v-if="photo" :src="photo" alt="" />
        <Image v-else :size="22" />
      </span>
      <span><strong>{{ loading ? text.loading : text.load }}</strong>{{ text.description }}</span>
      <ChevronRight :size="16" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.welcome-choices {
  display: grid;
  gap: 10px;
}

.welcome-choices button {
  display: grid;
  grid-template-columns: 72px 1fr 16px;
  align-items: center;
  gap: 14px;
  padding: 12px;
  color: var(--muted);
  text-align: start;
  line-height: 1.5;
  font-size: 13px;
  background: color-mix(in srgb, var(--card) 75%, transparent);
  border: 1px solid var(--line-subtle);
}
.welcome-choices strong {
  display: block;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
  margin-block-end: 3px;
}
.welcome-preview {
  display: grid;
  place-items: center;
  height: 58px;
  border-radius: 8px;
  overflow: hidden;
  color: var(--accent-foreground);
  background: var(--accent);
}
.welcome-preview.is-blank {
  border: 1px dashed color-mix(in srgb, var(--primary) 50%, transparent);
}
.welcome-preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.welcome-choices button:enabled:is(:hover, :focus-visible) {
  border-color: color-mix(in srgb, var(--primary) 48%, transparent);
  background: var(--button-hover);
}
.welcome-choices button:disabled { cursor: wait; }
.welcome-choices button > svg {
  transition: transform var(--motion-fast) var(--motion-ease), color var(--motion-fast) var(--motion-ease);
}
.welcome-choices button:enabled:is(:hover, :focus-visible) > svg {
  color: var(--accent-foreground);
  transform: translateX(2px);
}
</style>
