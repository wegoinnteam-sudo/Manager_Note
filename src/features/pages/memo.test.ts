import { expect, it } from "vitest";
import { dateBlocks, memoText, withDate } from "./memo";

it("uses local calendar dates and a blank bullet", () => {
  expect(memoText(dateBlocks(new Date(2026, 0, 2)))).toBe("26.01.02\n• ");
});

it("initializes the blank page template only once and appends dates on demand", () => {
  const blocks = withDate([
    { id: "a", type: "heading2", text: "" },
    { id: "b", type: "paragraph", text: "" },
  ], true);
  expect(blocks.map(b => b.type)).toEqual(["heading1", "bulleted_list_item"]);
  expect(withDate(blocks, true)).toBe(blocks);
  expect(withDate(blocks, false)).toHaveLength(4);
});

it("exports Korean text and nested items without revealing secrets", () => {
  expect(memoText([
    { id: "a", type: "bulleted_list_item", text: "체크인", indent: 1 },
    { id: "b", type: "secret", label: "비밀번호" },
  ])).toBe("  • 체크인\n[비공개]");
});
