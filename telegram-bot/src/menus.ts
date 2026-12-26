import { InlineKeyboard } from "grammy";
import { TOOL_CATEGORIES, type ToolCategory } from "./tools/catalog.js";

export function buildMainMenuKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard();

  for (let i = 0; i < TOOL_CATEGORIES.length; i += 2) {
    const first = TOOL_CATEGORIES[i];
    const second = TOOL_CATEGORIES[i + 1];
    kb.text(first.label, `cat:${first.id}`);
    if (second) {
      kb.text(second.label, `cat:${second.id}`);
    } else {
      kb.text("All Commands", "menu:all");
    }
    kb.row();
  }

  if (TOOL_CATEGORIES.length % 2 === 0) {
    kb.text("All Commands", "menu:all").row();
  }

  return kb;
}

export function buildAllCommandsKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Back to Menu", "menu:main");
}

export function formatAllCommandsText(): string {
  const sections = TOOL_CATEGORIES.map((category) => {
    const items = category.tools.map((tool) => `• *${tool.name}* — \`${tool.usage}\``);
    return `*${category.label}*\n${items.join("\n")}`;
  });
  return [
    "*All Toolverse Bot Commands*",
    "",
    ...sections,
    "",
    "*Menu Commands:* `/start`, `/help`, `/tools`, `/commands`",
  ].join("\n\n");
}

export function buildCategoryKeyboard(category: ToolCategory): InlineKeyboard {
  const kb = new InlineKeyboard();

  for (let i = 0; i < category.tools.length; i += 2) {
    const first = category.tools[i];
    const second = category.tools[i + 1];
    kb.text(first.name, `tool:${first.id}`);
    if (second) {
      kb.text(second.name, `tool:${second.id}`);
    }
    kb.row();
  }

  kb.text("Back to Menu", "menu:main");
  return kb;
}

export function formatCategoryText(category: ToolCategory): string {
  const lines = [
    `*${category.label}*`,
    category.description,
    "",
    ...category.tools.map((tool) => `• *${tool.name}* — \`${tool.usage}\``),
    "",
    "Tap any tool below for quick usage or instant output:",
  ];
  return lines.join("\n");
}
