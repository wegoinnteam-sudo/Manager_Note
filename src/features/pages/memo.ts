import type { PageBlock } from "@shared/types";

export const fonts = ["Memo Mix", "Noto Sans KR", "IBM Plex Sans KR", "Gothic A1", "Nanum Gothic", "Gowun Dodum", "Malgun Gothic"];
export const memoKey = "th_memo_style";

export function readMemoStyle() {
  try {
    const prefs = JSON.parse(localStorage.getItem(memoKey) || "{}");
    if (fonts.includes(prefs.font) && Number.isInteger(prefs.size) && prefs.size >= 14 && prefs.size <= 36) {
      return { font: String(prefs.font), size: Number(prefs.size) };
    }
  } catch { /* Browser storage may be disabled. */ }
  return { font: fonts[0], size: 22 };
}

export function dateBlocks(now = new Date()): PageBlock[] {
  const text = [now.getFullYear() % 100, now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0")).join(".");
  return [
    { id: crypto.randomUUID(), type: "heading1", text },
    { id: crypto.randomUUID(), type: "bulleted_list_item", text: "" },
  ];
}

export function withDate(blocks: PageBlock[], onlyIfEmpty: boolean): PageBlock[] {
  // A new non-system page starts with an empty heading and paragraph.
  const empty = !blocks.length ||
    (blocks.length === 1 && blocks[0].type === "paragraph" && !blocks[0].text) ||
    (blocks.length === 2 && blocks[0].type === "heading2" && !blocks[0].text &&
      blocks[1].type === "paragraph" && !blocks[1].text);
  if (onlyIfEmpty && !empty) return blocks;
  return [...(empty ? [] : blocks), ...dateBlocks()];
}

export function memoText(blocks: PageBlock[]) {
  let number = 0;
  return blocks.map((block) => {
    if (block.type !== "numbered_list_item") number = 0;
    const indent = "  ".repeat(block.indent ?? 0);
    switch (block.type) {
      case "bulleted_list_item": return indent + "• " + block.text;
      case "numbered_list_item": return indent + (++number) + ". " + block.text;
      case "checklist_item": return indent + (block.checked ? "[x] " : "[ ] ") + block.text;
      case "toggle": return indent + block.text + "\n" + block.body;
      case "columns": return block.columns.join("\t");
      case "table": return block.rows.map(row => row.join("\t")).join("\n");
      case "bookmark": case "embed": return block.url;
      case "image": return block.caption || "[이미지]";
      case "divider": return "────";
      case "secret": return "[비공개]";
      default: return "text" in block ? indent + block.text : "[" + block.type + "]";
    }
  }).join("\n");
}

export function downloadMemo(title: string, blocks: PageBlock[]) {
  const name = title.trim() || "메모";
  const text = name + "\n\n" + memoText(blocks);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\ufeff" + text.replace(/\r?\n/g, "\r\n")], { type: "text/plain;charset=utf-8" }));
  link.download = name.replace(/[\\/:*?"<>|]/g, "_") + ".txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
