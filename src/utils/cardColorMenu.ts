import { h } from "vue";
import type { DropdownOption } from "naive-ui";
import { Check, Palette } from "lucide-vue-next";
import { QUICK_COLORS } from "../state/quickColors";
import type { getUiText } from "../state/i18n";
import { renderIcon } from "./dropdownIcons";

type UiText = ReturnType<typeof getUiText>;

const COLOR_LABEL_KEYS = [
  "colorBlue",
  "colorGreen",
  "colorAmber",
  "colorPurple",
  "colorPink",
  "colorTeal",
  "colorRed",
  "colorIndigo",
] as const;

export function buildCardColorOptions(currentColor: string | undefined, uiText: UiText): DropdownOption[] {
  return [
    ...QUICK_COLORS.map((color, index) => ({
      key: `color:${color}`,
      label: uiText.space[COLOR_LABEL_KEYS[index]],
      icon: () => h("span", {
        class: ["space-color-swatch", { "is-selected": currentColor === color }],
        style: { "--space-card-color": color },
      }),
    })),
    { type: "divider", key: "color-divider" },
    {
      key: "color:clear",
      label: uiText.space.clearColor,
      icon: !currentColor ? renderIcon(Check) : undefined,
    },
  ];
}

export function buildCardColorMenuOption(currentColor: string | undefined, uiText: UiText): DropdownOption {
  return {
    label: uiText.space.color,
    key: "color",
    icon: renderIcon(Palette),
    children: buildCardColorOptions(currentColor, uiText),
  };
}

export function parseCardColorMenuKey(key: string): string | null | undefined {
  if (key === "color:clear") return null;
  if (key.startsWith("color:")) return key.slice("color:".length);
  return undefined;
}
