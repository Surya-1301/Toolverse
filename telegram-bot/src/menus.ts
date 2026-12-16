import { InlineKeyboard } from "grammy";
import { CONFIG } from "./config.js";
import { TOOL_CATEGORIES, type ToolCategory } from "./tools/catalog.js";

export function buildMainMenuKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard();
  kb.webApp("Open Toolverse Mini App", CONFIG.webUrl).row();

  for (let i = 0; i < TOOL_CATEGORIES.length; i += 2) {
    const first = TOOL_CATEGORIES[i];
    const second = TOOL_CATEGORIES[i + 1];
    kb.text(first.label, `cat:${first.id}`);
    if (second) {
      kb.text(second.label, `cat:${second.id}`);
    }
    kb.row();
  }

  return kb;
}

export function buildCategoryKeyboard(category: ToolCategory): InlineKeyboard {
  const kb = new InlineKeyboard();

  for (let i = 0; i < category.tools.length; i += 2) {
    const first = category.tools[i];
    const second = category.tools[i + 1];
    kb.webApp(first.name, `${CONFIG.webUrl}${first.path}`);
    if (second) {
      kb.webApp(second.name, `${CONFIG.webUrl}${second.path}`);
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
    ...category.tools.map((tool) =>
      tool.botCommand
        ? `• *${tool.name}* — \`${tool.botCommand}\``
        : `• *${tool.name}* — Mini App`,
    ),
    "",
    "Tap any tool below to open it inside Telegram:",
  ];
  return lines.join("\n");
}
