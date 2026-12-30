import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PageSummaryDTO, UserDTO } from "@shared/types";
import { MenuLabelsContext, useMenuLabelsState } from "@/hooks/useMenuLabels";
import { collectPendingEdits } from "@/lib/activityCategories";
import { api } from "@/lib/api";
import { Sidebar } from "./Sidebar";

afterEach(() => vi.restoreAllMocks());

const page = { id: "p", title: "층별 배치도", category: "ops", parentId: null, isDeleted: false, tags: [], orderKey: 0, updatedAt: "2026-12-27" } as unknown as PageSummaryDTO;
const categories = [{ key: "ops", label: "운영", color: "#6b7280", orderKey: 0, shortcuts: ["project" as const], shortcutOrder: {} }];

function Harness({ onMove = () => {}, onOpen = () => {} }: {
  onMove?: (id: string, order: number, parent?: string | null, category?: string) => void;
  onOpen?: (id: string) => void;
} = {}) {
  return (
    <MenuLabelsContext.Provider value={useMenuLabelsState()}>
      <Sidebar
        teamName="Team" user={{ id: "u" } as unknown as UserDTO} pages={[page, { ...page, id: "q", title: "목적지", orderKey: 2 }]}
        categories={[...categories, { ...categories[0], key: "other", label: "기타", shortcuts: [] }]} pendingEdits={collectPendingEdits([], [page], categories)}
        handoverNotices={[]} activePageId={null} path="/db" onCategoriesChanged={() => {}} onOpenPage={onOpen} onCreatePage={() => {}} canReorder
        onReorderPage={onMove} onNavigate={() => {}} onSearch={() => {}} presenceUsers={[]} onPagesChanged={() => {}} members={[]} guestName=""
        guestColors={{}} onGuestColorChanged={() => {}} theme="light" onThemeChange={() => {}}
      />
    </MenuLabelsContext.Provider>
  );
}

it("renames a fixed menu with F2 or right-click, updates its shortcuts, and can restore it", async () => {
  let stored = {};
  vi.spyOn(api, "listMenuLabels").mockImplementation(async () => ({ labels: stored }));
  const save = vi.spyOn(api, "setMenuLabel").mockImplementation(async (key, label) => {
    stored = label === null ? {} : { [key]: label };
    return { ok: true };
  });
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: /운영/ }));

  fireEvent.mouseEnter(screen.getByRole("button", { name: "📁 프로젝트" }));
  fireEvent.keyDown(window, { key: "F2" });
  const input = screen.getByRole("textbox", { name: "메뉴 이름" });
  fireEvent.change(input, { target: { value: "진행 업무" } });
  fireEvent.keyDown(input, { key: "Enter" });
  const renamed = await screen.findByRole("button", { name: "📁 진행 업무" });
  expect(save).toHaveBeenCalledWith("project", "진행 업무");
  expect(screen.getByRole("button", { name: "📁 진행 업무 ↗" })).toBeInTheDocument();

  fireEvent.contextMenu(renamed);
  expect(within(screen.getByRole("menu")).getByRole("menuitem", { name: /이름 바꾸기/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("menuitem", { name: /원래 이름으로/ }));
  await waitFor(() => expect(screen.getByRole("button", { name: "📁 프로젝트" })).toBeInTheDocument());
});

it("renames the hovered page with F2 without opening it first", () => {
  vi.spyOn(api, "listMenuLabels").mockResolvedValue({ labels: {} });
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: /운영/ }));
  const row = () => document.querySelector<HTMLElement>("[data-page-id='p']")!;
  fireEvent.mouseEnter(row());
  fireEvent.keyDown(window, { key: "F2" });
  expect(within(row()).getByRole("textbox")).toHaveValue("층별 배치도");
});

it("opens on click and moves a whole row into a page or a collapsed category on drop", async () => {
  vi.spyOn(api, "listMenuLabels").mockResolvedValue({ labels: {} });
  const move = vi.fn();
  const open = vi.fn();
  render(<Harness onMove={move} onOpen={open} />);
  fireEvent.click(screen.getByRole("button", { name: /운영/ }));
  const title = screen.getByText(page.title, { selector: ".page-tree__title" });
  const row = title.closest("[data-page-id]")!;
  expect(row).toHaveAttribute("draggable", "true");
  fireEvent.click(title);
  expect(open).toHaveBeenCalledTimes(1);
  const dataTransfer = { setData: vi.fn() };
  fireEvent.dragStart(row, { dataTransfer });
  const target = screen.getByText("목적지", { selector: ".page-tree__title" });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
  expect(move).toHaveBeenCalledWith("p", 0, "q", undefined);
  fireEvent.dragStart(row, { dataTransfer });
  const other = screen.getByRole("button", { name: /기타/ });
  fireEvent.dragOver(other, { dataTransfer });
  fireEvent.drop(other, { dataTransfer });
  expect(move).toHaveBeenLastCalledWith("p", 0, undefined, "other");
  expect(other).toHaveAttribute("aria-expanded", "true");
  expect(open).toHaveBeenCalledTimes(1);
});

it("nests the selected page on the next right-click and supports Escape", () => {
  vi.spyOn(api, "listMenuLabels").mockResolvedValue({ labels: {} });
  const move = vi.fn();
  render(<Harness onMove={move} />);
  fireEvent.click(screen.getByRole("button", { name: /운영/ }));
  const start = () => {
    fireEvent.contextMenu(screen.getByText(page.title, { selector: ".page-tree__title" }));
    fireEvent.click(screen.getByRole("button", { name: "페이지 넣기" }));
  };
  start();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByText("취소 (Esc)")).toBeNull();
  expect(move).not.toHaveBeenCalled();
  start();
  vi.spyOn(window, "alert").mockImplementation(() => {});
  fireEvent.contextMenu(screen.getByText(page.title, { selector: ".page-tree__title" }));
  expect(move).not.toHaveBeenCalled();
  fireEvent.contextMenu(screen.getByText("목적지", { selector: ".page-tree__title" }));
  expect(move).toHaveBeenCalledTimes(1);
  expect(move).toHaveBeenCalledWith("p", 0, "q", undefined);
  expect(screen.queryByText("취소 (Esc)")).toBeNull();
  expect(screen.queryByText("페이지 넣기")).toBeNull();
});

it("anchors the drag preview at the arrow tip and uses the release point even after a fast move", () => {
  vi.spyOn(api, "listMenuLabels").mockResolvedValue({ labels: {} });
  const move = vi.fn();
  render(<Harness onMove={move} />);
  fireEvent.click(screen.getByRole("button", { name: /운영/ }));
  const row = screen.getByText(page.title, { selector: ".page-tree__title" }).closest("[data-page-id]")!;
  const target = screen.getByText("목적지", { selector: ".page-tree__title" }).closest("[data-page-id]")!;
  vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 100, height: 40 } as DOMRect);
  const dataTransfer = { setData: vi.fn(), setDragImage: vi.fn() };
  fireEvent.dragStart(row, { dataTransfer });
  expect(dataTransfer.setDragImage).toHaveBeenCalledWith(row, 0, 0);
  const point = (type: string, clientY: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
    fireEvent(target, Object.assign(event, { dataTransfer }));
  };
  point("dragover", 120);
  expect(target).toHaveClass("page-tree__row--drop-inside");
  point("drop", 139);
  expect(move).toHaveBeenCalledWith("p", 3, undefined, undefined);
});
