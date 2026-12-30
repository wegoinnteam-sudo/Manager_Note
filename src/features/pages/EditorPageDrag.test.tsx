import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PageDetailDTO, PageContent } from "@shared/types";
import { api } from "@/lib/api";
import { Editor } from "./Editor";

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "elementFromPoint");
});

async function setup() {
  const pages = ["A", "B"].map((id) => ({
    id, title: id, parentId: "root", version: 3, contentVersion: 7,
    contentJson: { blocks: [{ id: "text", type: "paragraph", text: "기존 내용" }] },
  } as PageDetailDTO));
  const content: PageContent = { blocks: pages.map((p) => ({ type: "page_link", id: "link" + p.id, pageId: p.id })) };
  vi.spyOn(api, "getPage").mockImplementation(async (id) => pages.find((p) => p.id === id)!);
  const save = vi.spyOn(api, "updatePageContent").mockResolvedValue(pages[1]);
  const parent = vi.spyOn(api, "updatePageMeta").mockResolvedValue(pages[0]);
  const change = vi.fn();
  const open = vi.fn();
  render(<Editor pageId="root" content={content} attachments={[]} editable onChange={change}
    onOpenPage={open} onPagesChanged={vi.fn()} onAttachmentUploaded={vi.fn()} pages={pages}
    members={[]} registerFileDropHandler={vi.fn()} presenceUsers={[]} onCursorReport={vi.fn()}
    canViewSensitive guestColors={{}} categories={[]} />);
  const a = await screen.findByText("A");
  const b = await screen.findByText("B");
  document.elementFromPoint = () => b;
  const drag = (button: number) => {
    fireEvent.mouseDown(a, { button, clientY: 1 });
    fireEvent.mouseMove(b, { buttons: button === 2 ? 2 : 1, clientY: 55 });
    fireEvent.mouseUp(b, { button, clientY: 55 });
  };
  return { a, drag, change, open, save, parent, content };
}

it("opens on click and only reorders blocks on left drag", async () => {
  const { a, drag, open, change, save, parent, content } = await setup();
  fireEvent.mouseDown(a);
  fireEvent.mouseUp(a);
  fireEvent.click(a);
  expect(open).toHaveBeenCalledWith("A");
  drag(0);
  expect(change).toHaveBeenCalledWith({ blocks: [...content.blocks].reverse() });
  expect(save).not.toHaveBeenCalled();
  expect(parent).not.toHaveBeenCalled();
});

it("appends inside the destination and moves the child on right drag", async () => {
  const { drag, change, save, parent, content } = await setup();
  drag(2);
  await waitFor(() => expect(change).toHaveBeenCalledWith({ blocks: [content.blocks[1]] }));
  expect(save).toHaveBeenCalledWith("B", 7, { blocks: [
    expect.objectContaining({ text: "기존 내용" }), expect.objectContaining({ type: "page_link", pageId: "A" }),
  ] }, undefined);
  expect(parent).toHaveBeenCalledWith("A", { expectedVersion: 3, parentId: "B" });
});

it("keeps the original link on destination save failure", async () => {
  const { drag, change, save, parent } = await setup();
  const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
  save.mockRejectedValueOnce(new Error("conflict"));
  drag(2);
  await waitFor(() => expect(alert).toHaveBeenCalled());
  expect(change).not.toHaveBeenCalled();
  expect(parent).not.toHaveBeenCalled();
});
