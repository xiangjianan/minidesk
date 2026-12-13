<script setup lang="ts">
import { Ellipsis, Plus } from "lucide-vue-next";
import { NIcon } from "naive-ui";
import { PasteActionIcon } from "../utils/dropdownIcons";

defineProps<{
  title: string;
  addLabel: string;
  pasteLabel: string;
  menuLabel: string;
}>();
defineEmits<{ add: [anchor: HTMLElement]; paste: [anchor: HTMLElement]; menu: [event: MouseEvent] }>();
</script>

<template>
  <header class="space-pip-head">
    <span class="space-card-title-group">
      <span class="space-card-title group-pip-title" :title="title">{{ title }}</span>
      <slot />
    </span>
    <div class="space-card-actions">
      <button type="button" class="icon-button space-card-action-btn" :aria-label="addLabel" :title="addLabel"
        @mousedown.prevent @click.stop="$emit('add', $event.currentTarget as HTMLElement)">
        <NIcon :component="Plus" />
      </button>
      <button type="button" class="icon-button space-card-action-btn" :aria-label="pasteLabel" :title="pasteLabel"
        @mousedown.prevent @click.stop="$emit('paste', $event.currentTarget as HTMLElement)">
        <NIcon :component="PasteActionIcon" />
      </button>
      <button type="button" class="icon-button space-card-action-btn" :aria-label="menuLabel" :title="menuLabel"
        @mousedown.prevent @click.stop="$emit('menu', $event)">
        <NIcon :component="Ellipsis" />
      </button>
    </div>
  </header>
</template>
