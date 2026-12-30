import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { PageBlock, PageDetailDTO } from "@shared/types";
import { api } from "@/lib/api";
import { PageView } from "./PageView";

vi.mock("@/features/comments/Comments", () => ({ Comments: () => null }));
vi.mock("@/features/history/History", () => ({ History: () => null }));
vi.mock("./HandoffTools", () => ({ HandoffTools: () => null }));
afterEach(() => vi.restoreAllMocks());

async function setup(blocks: PageBlock[]) {
  const detail = { id: "p", title: "제목", version: 1, contentVersion: 1, contentJson: { blocks } } as PageDetailDTO;
  vi.spyOn(api, "getPage").mockResolvedValue(detail);
  vi.spyOn(api, "listAttachments").mockResolvedValue({ attachments: [] });
  vi.spyOn(api, "updatePageContent").mockResolvedValue(detail);
  const save = vi.spyOn(api, "updatePageMeta").mockResolvedValue(detail);
  const { container } = render(<PageView pageId="p" canEdit canDelete members={[]} guestColors={{}}
    autoFocusTitle={false} onConsumedAutoFocus={vi.fn()} registerFileDropHandler={vi.fn()}
    onDeleted={vi.fn()} onPagesChanged={vi.fn()} onOpenPage={vi.fn()} pages={[]} presenceUsers={[]}
    onCursorReport={vi.fn()} canViewSensitive categories={[]} />);
  const title = await screen.findByLabelText("제목");
  const user = userEvent.setup();
  await user.click(title);
  return { title, user, container, save };
}

it("keeps Shift+Enter in the title and moves Enter to the start of the body", async () => {
  const { title, user, save } = await setup([{ id: "a", type: "paragraph", text: "본문" }]);
  await user.keyboard("{Shift>}{Enter}{/Shift}둘째 줄");
  expect(title).toHaveFocus();
  expect(title).toHaveValue("제목\n둘째 줄");
  await user.keyboard("{Enter}");
  expect(screen.getByDisplayValue("본문")).toHaveFocus();
  await waitFor(() => expect(save).toHaveBeenCalledWith("p", expect.objectContaining({ title: "제목\n둘째 줄" })));
});

it("ignores composition Enter and inserts a line before a non-text first block", async () => {
  const { title, user, container } = await setup([{ id: "link", type: "page_link", pageId: "other" }]);
  fireEvent.keyDown(title, { key: "Enter", isComposing: true });
  fireEvent.keyUp(title, { key: "Enter" });
  expect(title).toHaveFocus();
  await user.keyboard("{Enter}");
  const rows = container.querySelectorAll("[data-block-id]");
  expect(rows[0].querySelector("textarea")).toHaveFocus();
  expect(rows[1]).toHaveAttribute("data-block-id", "link");
});
