import { expect, it } from "vitest";
import { trackPointerButtonFocus } from "../utils/pointerButtonFocus";

it("suppresses pointer-origin focus rings until focus changes or Tab navigation begins", () => {
  const dispose = trackPointerButtonFocus(document);
  const button = document.createElement("button");
  const icon = document.createElement("span");
  button.append(icon);
  document.body.append(button);
  try {
    icon.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    button.focus();
    button.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(button.hasAttribute("data-pointer-focus")).toBe(true);
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(button.hasAttribute("data-pointer-focus")).toBe(false);
    icon.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    button.blur();
    expect(button.hasAttribute("data-pointer-focus")).toBe(false);
  } finally {
    dispose();
    button.remove();
  }
});

it("removes existing and dynamically added buttons from the Tab order while leaving inputs available", async () => {
  const container = document.createElement("div");
  container.innerHTML = '<button>Existing</button><input type="text">';
  document.body.append(container);
  const dispose = trackPointerButtonFocus(document);
  try {
    expect(container.querySelector("button")!.tabIndex).toBe(-1);
    expect(container.querySelector("input")!.tabIndex).toBe(0);
    const button = document.createElement("button");
    container.append(button);
    await Promise.resolve();
    expect(button.tabIndex).toBe(-1);
    button.tabIndex = 0;
    await Promise.resolve();
    expect(button.tabIndex).toBe(-1);
  } finally {
    dispose();
    container.remove();
  }
});

it("keeps the first-run choices in keyboard order without changing board actions", async () => {
  const dispose = trackPointerButtonFocus(document);
  const choices = document.createElement("div");
  try {
    choices.innerHTML = '<button data-tab-stop>Blank</button><button data-tab-stop>Example</button><button>Ordinary</button>';
    document.body.append(choices);
    await Promise.resolve();
    expect(Array.from(choices.querySelectorAll("button"), button => button.tabIndex)).toEqual([0, 0, -1]);
  } finally {
    dispose();
    choices.remove();
  }
});
