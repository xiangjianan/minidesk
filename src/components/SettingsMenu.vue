<script setup lang="ts">
import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  Check as CheckmarkOutline,
  CloudDownload as CloudDownloadOutline,
  CloudUpload as CloudUploadOutline,
  MessageSquare as SuggestionIcon,
  Globe as GlobeOutline,
  Images as ImagesOutline,
  Info as InformationCircleOutline,
  KeyRound as KeyOutline,
  Smartphone as PhonePortraitOutline,
  Database as ServerOutline,
  Settings as SettingsOutline,
  RefreshCw as RefreshOutline,
  Sun,
  Moon,
  ImagePlus, Ban,
  LayoutGrid as GridOutline,
  Trash2 as TrashOutline,
} from "lucide-vue-next";
import { NBadge, NButton, NDropdown, NIcon, NModal, NUpload } from "naive-ui";
import type { Component } from "vue";
import type { UploadFileInfo } from "naive-ui";
import { COMPANION_GIF_THEME_OPTIONS, getCompanionGifSrc, getCompanionNotificationIconSrc } from "../state/companionGifThemes";
import { getUiText, normalizeLanguage } from "../state/i18n";
import type { AppLanguage, CompanionCustomGif, CompanionGifTheme, GuideKey, ThemeMode, ZoneKey, ZoneVisibility } from "../types";
import { CONTEXT_MENU_Z_INDEX } from "../utils/contextMenu";
import { renderIcon } from "../utils/dropdownIcons";
import { MOTION_DURATION_MEDIUM, MOTION_EASE } from "../state/motion";
import { ImagesAreaIcon, QuickAreaIcon, RemindersAreaIcon, NotesAreaIcon } from "../utils/areaIcons";
import { createMenuAim, menuAimProps } from "../utils/menuAim";

const props = withDefaults(defineProps<{
  aiEnabled?: boolean;
  offline?: boolean;
  appVersion: string;
  updateAvailable: boolean;
  updateChecking?: boolean;
  orphanCount?: number;
  companionGifTheme: CompanionGifTheme;
  customCompanionGif?: CompanionCustomGif;
  hasCustomCompanionGif?: boolean;
  language?: AppLanguage;
  theme?: ThemeMode;
  zoneVisibility?: ZoneVisibility;
}>(), {
  aiEnabled: false,
  language: "zh",
  theme: "light",
  zoneVisibility: () => ({ assets: true, notes: true, tasks: true, workspace: true }),
  customCompanionGif: () => ({}),
  hasCustomCompanionGif: false,
});

const emit = defineEmits<{
  toggleAi: [anchor?: HTMLElement];
  createWorkspace: [];
  exportWorkspace: [anchor?: HTMLElement];
  exportAll: [anchor?: HTMLElement];
  storageUsage: [];
  menuOpen: [];
  import: [anchor?: HTMLElement];
  pairInbox: [anchor?: HTMLElement];
  clearData: [anchor?: HTMLElement];
  about: [anchor?: HTMLElement];
  suggest: [anchor?: HTMLElement];
  shortcutHelp: [];
  checkUpdate: [];
  language: [language: AppLanguage, anchor?: HTMLElement];
  theme: [theme: ThemeMode];
  toggleZone: [zone: ZoneKey];
  gifTheme: [theme: CompanionGifTheme, anchor?: HTMLElement];
  customGif: [files: { light?: File; dark?: File }, anchor?: HTMLElement];
  customGifMissing: [];
  guide: [key: GuideKey, anchor: HTMLElement];
}>();


const menuOpen = ref(false);
const menuAim = createMenuAim();
const { nodeProps: settingsNodeProps } = menuAimProps(menuAim);
const settingsMenuProps = () => ({ class: "menu-aim-menu settings-preferences-menu", "data-header-peek-popup": "" });
const headerPopupMenuProps = () => ({ "data-header-peek-popup": "" });
watch(menuOpen, (open) => { if (open) menuAim.start(); else menuAim.stop(); }, { flush: "sync" });
// NDropdown requests closure after every selection, even when its show is controlled.
let keepOpenAfterPreferenceSelect = false;
const triggerRef = ref<HTMLElement | null>(null);
const customGifDialogOpen = ref(false);
const customGifLightFile = ref<File | undefined>();
const customGifDarkFile = ref<File | undefined>();
const customGifLightPreviewSrc = ref<string | undefined>();
const customGifDarkPreviewSrc = ref<string | undefined>();
const text = computed(() => getUiText(props.language));
const customGifLightPreview = computed(() => customGifLightPreviewSrc.value ?? props.customCompanionGif.light);
const customGifDarkPreview = computed(() => customGifDarkPreviewSrc.value ?? props.customCompanionGif.dark);
const preferenceOpen = ref<"zones" | "appearance" | null>(null);
let keepPreferenceOpen = false;
const SystemThemeIcon: Component = () => h("svg", { width: 16, height: 16, viewBox: "0 0 24 24", "aria-hidden": "true" }, [
  h("circle", { cx: 12, cy: 12, r: 8, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }),
  h("path", { d: "M12 4 A8 8 0 0 1 12 20 Z", fill: "currentColor" }),
]);
const appearanceIcons: Record<ThemeMode, Component> = { light: Sun, dark: Moon, auto: SystemThemeIcon };
const appearanceOptions = computed(() => (["light", "dark", "auto"] as const).map((mode) => ({
  label: selectionLabel(text.value.settings[mode], props.theme === mode),
  key: `theme:${mode}`,
  icon: renderIcon(appearanceIcons[mode]),
  props: { role: "menuitemradio", "aria-checked": props.theme === mode },
})));
const zoneIcons = { assets: ImagesAreaIcon, notes: QuickAreaIcon, tasks: RemindersAreaIcon, workspace: NotesAreaIcon };
function selectionLabel(label: string, selected: boolean) {
  return () => h("span", { class: "settings-zone-label" }, [
    h("span", label),
    selected ? h(CheckmarkOutline, { class: "settings-zone-check", size: 15, "aria-hidden": "true" }) : null,
  ]);
}
function gifIcon(theme: CompanionGifTheme) {
  if (theme === "none" || theme === "custom") return renderIcon(theme === "none" ? Ban : ImagePlus);
  return () => h("span", {
    class: "settings-gif-preview",
    "aria-hidden": "true",
    style: {
      "--still": `url("${getCompanionNotificationIconSrc(theme, "light")}")`,
      "--motion": `url("${getCompanionGifSrc(theme, "light")}")`,
      "--still-dark": `url("${getCompanionNotificationIconSrc(theme, "dark")}")`,
      "--motion-dark": `url("${getCompanionGifSrc(theme, "dark")}")`,
    },
  });
}
const zoneOptions = computed(() => [
  ...(["assets", "notes", "tasks", "workspace"] as const).map((zone) => ({
    label: () => h("span", { class: "settings-zone-label" }, [
      h("span", text.value.zoneVisibility[zone]),
      props.zoneVisibility[zone] ? h(CheckmarkOutline, { class: "settings-zone-check", size: 15, "aria-hidden": "true" }) : null,
    ]),
    key: `zone:${zone}`,
    icon: renderIcon(zoneIcons[zone]),
    props: { role: "menuitemcheckbox", "aria-checked": props.zoneVisibility[zone] },
  })),
]);
function handlePreferenceShow(kind: "zones" | "appearance", show: boolean): void {
  if (!show && preferenceOpen.value !== kind) return;
  if (!show && keepPreferenceOpen) { keepPreferenceOpen = false; return; }
  keepPreferenceOpen = false;
  preferenceOpen.value = show ? kind : null;
  if (show) menuOpen.value = false;
}
function handlePreferenceSelect(key: string): void {
  if (key.startsWith("theme:")) {
    keepPreferenceOpen = false;
    preferenceOpen.value = null;
    emit("theme", key.slice(6) as ThemeMode);
    return;
  }
  keepPreferenceOpen = true;
  emit("toggleZone", key.slice(5) as ZoneKey);
}

function cleanupLabel(label: string, includeDescription: boolean) {
  return () => h("span", { class: "settings-cleanup-label" }, [
    h("span", label),
    h("span", {
      class: "settings-cleanup-dot",
      ...(includeDescription
        ? { role: "img", "aria-label": text.value.settings.storageCleanupAvailable.replace("{count}", String(props.orphanCount)) }
        : { "aria-hidden": "true" }),
    }),
  ]);
}

const options = computed(() => [
  {
    label: props.orphanCount ? cleanupLabel(text.value.settings.data, true) : text.value.settings.data,
    key: "data",
    icon: renderIcon(ServerOutline),
    children: [
      { type: "render" as const, key: "data-storage-hint", render: () => h("div", { class: "settings-data-hint" }, text.value.settings.dataStorageHint) },
      { label: text.value.settings.import, key: "import", icon: renderIcon(CloudUploadOutline) },
      { label: text.value.settings.exportCurrentWorkspace, key: "export-workspace", icon: renderIcon(CloudDownloadOutline) },
      { label: text.value.settings.exportAll, key: "export-all", icon: renderIcon(CloudDownloadOutline) },
      { label: props.orphanCount ? cleanupLabel(text.value.settings.storageCleanupAvailable.replace("{count}", String(props.orphanCount)), false) : text.value.settings.storageUsage, key: "storage-usage", icon: renderIcon(ServerOutline) },
      { label: text.value.settings.clearData, key: "clear-data", icon: renderIcon(TrashOutline, true) },
    ],
  },
  {
    label: text.value.settings.language,
    key: "language",
    icon: renderIcon(GlobeOutline),
    children: [
      {
        label: text.value.settings.chinese,
        key: "language:zh",
        icon: normalizeLanguage(props.language) === "zh" ? renderIcon(CheckmarkOutline) : undefined,
        props: { role: "menuitemradio", "aria-checked": normalizeLanguage(props.language) === "zh" },
      },
      {
        label: text.value.settings.english,
        key: "language:en",
        icon: normalizeLanguage(props.language) === "en" ? renderIcon(CheckmarkOutline) : undefined,
        props: { role: "menuitemradio", "aria-checked": normalizeLanguage(props.language) === "en" },
      },
    ],
  },
  {
    label: text.value.settings.gifTheme,
    key: "gif-theme",
    icon: renderIcon(ImagesOutline),
    children: COMPANION_GIF_THEME_OPTIONS.map((option) => ({
      label: selectionLabel(getCompanionGifThemeLabel(option.value), option.value === props.companionGifTheme),
      key: `gif-theme:${option.value}`,
      icon: gifIcon(option.value),
      props: { role: "menuitemradio", "aria-checked": option.value === props.companionGifTheme },
    })),
  },
  { type: "divider", key: "preferences-divider" },
  ...(!props.offline ? [
    {
      label: text.value.settings.aiFeatures,
      key: "toggle-ai",
      icon: () => h("span", { class: "settings-ai-switch", "aria-hidden": "true" }),
      props: { role: "menuitemcheckbox", "aria-checked": props.aiEnabled },
    },
    { label: text.value.app.inboxPair, key: "pair-inbox", icon: renderIcon(PhonePortraitOutline) },
    { type: "divider" as const, key: "help-divider" },
  ] : []),
  { label: text.value.settings.shortcutHelp, key: "shortcut-help", icon: renderIcon(KeyOutline) },
  { label: text.value.settings.suggest, key: "suggest", icon: renderIcon(SuggestionIcon) },
  { label: text.value.settings.about, key: "about", icon: renderIcon(InformationCircleOutline) },
  { type: "divider", key: "version-divider" },
  {
    label: () =>
      h("span", { class: "settings-version-item", "data-testid": "settings-version" }, [
        h("span", { class: "settings-version-check" }, text.value.settings.checkUpdate),
        h("span", { class: "settings-version-number" }, `v${props.appVersion}`),
        props.updateAvailable
          ? h("span", { class: "settings-version-badge", role: "img", "aria-label": text.value.settings.updateAvailable })
          : null,
      ]),
    key: "version",
    icon: () => h(NIcon, { size: 16 }, { default: () => h(RefreshOutline, { class: { "settings-update-spinning": props.updateChecking } }) }),
  },
]);

function handleSelect(key: string): void {
  if (props.offline && ["toggle-ai", "pair-inbox"].includes(key)) return;
  keepOpenAfterPreferenceSelect = key === "toggle-ai" || key === "about" || key === "version" || key.startsWith("language:") || (key.startsWith("gif-theme:") && key !== "gif-theme:custom");
  if (!keepOpenAfterPreferenceSelect) menuOpen.value = false;
  if (key === "toggle-ai") emit("toggleAi", triggerRef.value ?? undefined);
  if (key === "create-workspace") emit("createWorkspace");
  if (key === "export-workspace") emit("exportWorkspace", triggerRef.value ?? undefined);
  if (key === "export-all") emit("exportAll", triggerRef.value ?? undefined);
  if (key === "storage-usage") emit("storageUsage");
  if (key === "import") emit("import", triggerRef.value ?? undefined);
  if (key === "pair-inbox") emit("pairInbox", triggerRef.value ?? undefined);
  if (key === "clear-data") emit("clearData", triggerRef.value ?? undefined);
  if (key === "suggest") emit("suggest", triggerRef.value ?? undefined);
  if (key === "about") emit("about", triggerRef.value ?? undefined);
  if (key === "shortcut-help") {
    emit("shortcutHelp");
    return;
  }
  if (key === "version") {
    emit("checkUpdate");
    return;
  }
  if (key.startsWith("language:")) {
    const menu = document.querySelector<HTMLElement>(".settings-preferences-menu");
    const previousWidth = menu?.getBoundingClientRect().width;
    emit("language", normalizeLanguage(key.replace("language:", "")), triggerRef.value ?? undefined);
    void nextTick(() => {
      if (!menu?.isConnected || !previousWidth || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      const nextWidth = menu.getBoundingClientRect().width;
      if (nextWidth && nextWidth !== previousWidth && typeof menu.animate === "function") {
        menu.animate([{ width: `${previousWidth}px` }, { width: `${nextWidth}px` }], { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE });
      }
    });
    return;
  }
  if (key === "gif-theme:custom") {
    if (props.hasCustomCompanionGif) {
      emit("gifTheme", "custom", triggerRef.value ?? undefined);
      customGifDialogOpen.value = true;
      return;
    }
    customGifDialogOpen.value = true;
    return;
  }
  if (key.startsWith("gif-theme:")) {
    const theme = key.replace("gif-theme:", "") as CompanionGifTheme;
    emit("gifTheme", theme, triggerRef.value ?? undefined);
  }
}

function handleDropdownShow(value: boolean): void {
  if (value) { preferenceOpen.value = null; keepPreferenceOpen = false; }
  if (!value && keepOpenAfterPreferenceSelect) {
    keepOpenAfterPreferenceSelect = false;
    return;
  }
  menuOpen.value = value;
  if (value) emit("menuOpen");
}

function handleCustomGifUpload(fileList: UploadFileInfo[], mode: "light" | "dark"): void {
  const file = fileList[0]?.file ?? undefined;
  if (mode === "light") {
    customGifLightFile.value = file;
    setCustomGifPreview("light", file);
    return;
  }
  customGifDarkFile.value = file;
  setCustomGifPreview("dark", file);
}

function confirmCustomGif(): void {
  if (!customGifLightFile.value && !customGifDarkFile.value) {
    if (props.hasCustomCompanionGif) {
      emit("gifTheme", "custom", triggerRef.value ?? undefined);
      customGifDialogOpen.value = false;
    } else {
      emit("customGifMissing");
    }
    return;
  }
  emit(
    "customGif",
    {
      light: customGifLightFile.value,
      dark: customGifDarkFile.value,
    },
    triggerRef.value ?? undefined,
  );
  customGifDialogOpen.value = false;
  customGifLightFile.value = undefined;
  customGifDarkFile.value = undefined;
  clearCustomGifPreviews();
}

function closeCustomGifDialog(): void {
  customGifDialogOpen.value = false;
  customGifLightFile.value = undefined;
  customGifDarkFile.value = undefined;
  clearCustomGifPreviews();
}

function setCustomGifPreview(mode: "light" | "dark", file?: File): void {
  revokeCustomGifPreview(mode);
  const preview = file && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : undefined;
  if (mode === "light") customGifLightPreviewSrc.value = preview;
  else customGifDarkPreviewSrc.value = preview;
}

function revokeCustomGifPreview(mode: "light" | "dark"): void {
  const preview = mode === "light" ? customGifLightPreviewSrc.value : customGifDarkPreviewSrc.value;
  if (preview && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(preview);
  if (mode === "light") customGifLightPreviewSrc.value = undefined;
  else customGifDarkPreviewSrc.value = undefined;
}

function clearCustomGifPreviews(): void {
  revokeCustomGifPreview("light");
  revokeCustomGifPreview("dark");
}

// Sortable notebook tabs prevent pointerdown's default action, so close before
// the dropdown's outside-click handling can miss the interaction.
function closeOnNotebookTabPointerDown(event: PointerEvent): void {
  if (event.button === 0 && event.target instanceof Element && event.target.closest(".space-tab[role=tab], .space-card-head, .todo-heading, .quick-tag-heading, .image-group-heading")) {
    menuOpen.value = false;
    keepOpenAfterPreferenceSelect = false;
  }
}
onMounted(() => document.addEventListener("pointerdown", closeOnNotebookTabPointerDown, true));
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", closeOnNotebookTabPointerDown, true);
  clearCustomGifPreviews();
  menuAim.stop();
});

function focusCustomGifDialog(): void {
  document.querySelector<HTMLElement>(".gif-theme-custom-modal")?.focus({ preventScroll: true });
}

function getCompanionGifThemeLabel(theme: CompanionGifTheme): string {
  const labels = {
    cat: text.value.settings.gifThemeDefault,
    hermes: text.value.settings.gifThemeOne,
    ikun: text.value.settings.gifThemeTwo,
    custom: text.value.settings.gifThemeCustom,
    none: text.value.settings.gifQuietMode,
  };
  return labels[theme];
}

</script>

<template>
  <div class="settings-toolbar">
    <NDropdown trigger="click" placement="bottom-end" :show="preferenceOpen === 'zones'"
      :z-index="CONTEXT_MENU_Z_INDEX" :options="zoneOptions" :menu-props="headerPopupMenuProps"
      @select="handlePreferenceSelect" @update:show="(show) => handlePreferenceShow('zones', show)">
      <button type="button" class="icon-button" data-testid="zone-visibility-trigger"
        :aria-label="text.zoneVisibility.title" :title="text.zoneVisibility.title"
        :aria-expanded="preferenceOpen === 'zones'">
        <NIcon :component="GridOutline" />
      </button>
    </NDropdown>
    <NDropdown trigger="click" placement="bottom-end" :show="preferenceOpen === 'appearance'"
      :z-index="CONTEXT_MENU_Z_INDEX" :options="appearanceOptions" :menu-props="headerPopupMenuProps"
      @select="handlePreferenceSelect" @update:show="(show) => handlePreferenceShow('appearance', show)">
      <button type="button" class="icon-button appearance-button" data-testid="appearance-controls"
        :data-theme-mode="theme" :aria-label="`${text.settings.appearance}: ${text.settings[theme]}`"
        :title="`${text.settings.appearance}: ${text.settings[theme]}`"
        :aria-expanded="preferenceOpen === 'appearance'">
        <NIcon :component="appearanceIcons[theme]" :data-testid="theme === 'auto' ? 'appearance-system-icon' : undefined" />
      </button>
    </NDropdown>
  <NDropdown
    trigger="click"
    placement="bottom-end"
    :show="menuOpen"
    :z-index="CONTEXT_MENU_Z_INDEX"
    :options="options"
    :menu-props="settingsMenuProps"
    :node-props="settingsNodeProps"
    @select="handleSelect"
    @update:show="handleDropdownShow"
  >
    <span ref="triggerRef" class="settings-trigger">
      <NBadge :show="(updateAvailable || Boolean(orphanCount)) && !menuOpen" dot>
        <button
          type="button"
          class="settings-btn icon-button"
          :aria-label="text.settings.button"
          :data-update-available="updateAvailable && !menuOpen ? 'true' : undefined"
          @click="emit('guide', 'settings', $event.currentTarget as HTMLElement)"
        >
          <NIcon :component="SettingsOutline" />
        </button>
      </NBadge>
    </span>
  </NDropdown>
  </div>
  <NModal :show="customGifDialogOpen" preset="card" class="quick-dialog gif-theme-custom-modal"
    :z-index="CONTEXT_MENU_Z_INDEX + 1" :mask-closable="false" :auto-focus="false" tabindex="-1"
    :title="text.settings.customGif" :aria-label="text.settings.customGif"
    @after-enter="focusCustomGifDialog" @close="closeCustomGifDialog" @esc="closeCustomGifDialog">
  <section class="gif-theme-custom-dialog">
    <label>
      <span>{{ text.settings.lightGif }}</span>
      <span v-if="customGifLightPreview" class="gif-theme-custom-preview">
        <img :src="customGifLightPreview" alt="" />
      </span>
      <NUpload
        accept="image/gif,.gif"
        :max="1"
        :default-upload="false"
        :show-file-list="false"
        @update:file-list="(files) => handleCustomGifUpload(files, 'light')"
      >
        <NButton size="small" class="gif-theme-upload-button">{{ text.settings.chooseLightGif }}</NButton>
      </NUpload>
    </label>
    <label>
      <span>{{ text.settings.darkGif }}</span>
      <span v-if="customGifDarkPreview" class="gif-theme-custom-preview">
        <img :src="customGifDarkPreview" alt="" />
      </span>
      <NUpload
        accept="image/gif,.gif"
        :max="1"
        :default-upload="false"
        :show-file-list="false"
        @update:file-list="(files) => handleCustomGifUpload(files, 'dark')"
      >
        <NButton size="small" class="gif-theme-upload-button">{{ text.settings.chooseDarkGif }}</NButton>
      </NUpload>
    </label>
    <div class="dialog-actions">
      <NButton class="quick-dialog-action gif-theme-custom-cancel" @click="closeCustomGifDialog">{{ text.common.cancel }}</NButton>
      <NButton class="quick-dialog-action quick-dialog-submit gif-theme-custom-confirm" type="primary" @click="confirmCustomGif">{{ text.common.save }}</NButton>
    </div>
  </section>
  </NModal>
</template>
