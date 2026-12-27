import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { PageCategoryDTO, PageSummaryDTO, UserDTO } from "@shared/types";
import { api } from "@/lib/api";
import { collectPendingEdits } from "@/lib/activityCategories";
import { Sidebar } from "@/features/sidebar/Sidebar";
import { WegoinnBoard } from "./WegoinnBoard";

afterEach(() => vi.restoreAllMocks());

const page = { id: "p", title: "층별 배치도", category: "ops", parentId: null, isDeleted: false, tags: [], description: null, dueDate: null, endDate: null, orderKey: 0, updatedAt: "2026-12-27" } as unknown as PageSummaryDTO;

function setup(canEdit = true) {
  const onNavigate = vi.fn();
  let stored: PageCategoryDTO[] = [{ key: "ops", label: "운영(기타)", color: "#6b7280", orderKey: 0, shortcuts: [], shortcutOrder: {} }, { key: "clean", label: "Cleaning", color: "#16a34a", orderKey: 1, shortcuts: [], shortcutOrder: {} }];
  const save = vi.spyOn(api, "setPageCategoryShortcuts").mockImplementation(async (key, shortcuts, shortcutOrder) => {
    stored = stored.map((category) => (category.key === key ? { ...category, shortcuts, shortcutOrder } : category));
    return { ok: true };
  });
  const rename = vi.spyOn(api, "renamePageCategory").mockImplementation(async (key, label) => {
    stored = stored.map((category) => (category.key === key ? { ...category, label } : category));
    return { ok: true };
  });
  const user = { id: "u", role: "editor" } as unknown as UserDTO;
  function Harness() {
    const [categories, setCategories] = useState(stored);
    const refresh = () => setCategories(stored);
    const pendingEdits = collectPendingEdits([], [page], categories);
    return (
      <>
        <Sidebar
          teamName="Team" user={user} pages={[page]} categories={categories} pendingEdits={pendingEdits} handoverNotices={[]} activePageId={null}
          path="/db" onCategoriesChanged={refresh} onOpenPage={() => {}} onCreatePage={() => {}} canReorder={canEdit} onReorderPage={() => {}}
          onNavigate={onNavigate} onSearch={() => {}} presenceUsers={[]} onPagesChanged={() => {}} members={[]} guestName="" guestColors={{}}
          onGuestColorChanged={() => {}} theme="light" onThemeChange={() => {}}
        />
        <WegoinnBoard
          pages={[page]} members={[]} user={user} canEdit={canEdit} categories={categories} onCategoriesChanged={refresh}
          onOpenPage={() => {}} onPeekPage={() => {}} onPagesChanged={() => {}} onNavigate={onNavigate} guestName=""
          activityFeed={{ items: [], ack: async () => {}, ackAll: async () => {} }} pendingEdits={pendingEdits}
        />
      </>
    );
  }
  const { container } = render(<Harness />);
  return { onNavigate, save, rename, columns: () => [...container.querySelectorAll<HTMLElement>(".wdb-board__col")], sidebarRow: () => container.querySelector(".page-tree__category-row")! };
}

const menu = () => within(screen.getByRole("menu"));

it("jumps straight to another screen from a category's right-click menu", () => {
  const { onNavigate, columns } = setup();
  for (const [name, path] of [["인수인계", "/handover"], ["프로젝트", "/project"], ["취소확인", encodeURI("/취소확인")]]) {
    fireEvent.contextMenu(columns()[0]);
    fireEvent.click(menu().getByRole("menuitem", { name: new RegExp(`${name} 바로 가기`) }));
    expect(onNavigate).toHaveBeenLastCalledWith(path);
    expect(screen.queryByRole("menu")).toBeNull();
  }
});

it("pins a screen to a category, opens it on click, and unpins it from the sidebar", async () => {
  const { onNavigate, save, columns, sidebarRow } = setup();
  fireEvent.contextMenu(columns()[0]);
  fireEvent.click(menu().getByRole("menuitem", { name: "+ 취소확인 추가" }));
  fireEvent.click(await within(columns()[0]).findByRole("button", { name: /취소확인/ }));
  expect(onNavigate).toHaveBeenLastCalledWith(encodeURI("/취소확인"));

  fireEvent.contextMenu(sidebarRow());
  fireEvent.click(menu().getByRole("menuitem", { name: "✕ 취소확인 빼기" }));
  await waitFor(() => expect(within(columns()[0]).queryByRole("button", { name: /취소확인/ })).toBeNull());
  expect(save).toHaveBeenLastCalledWith("ops", [], {});
});

it("only offers navigation on the uncategorized column", () => {
  const { columns } = setup();
  fireEvent.contextMenu(columns()[2]);
  expect(menu().getAllByRole("menuitem")).toHaveLength(3);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
});

// jsdom has no layout, so every card measures 0px: clientY 1 is "lower half", -1 "upper half".
function drag(from: Element, over: Element, column: Element, half: "upper" | "lower") {
  fireEvent.dragStart(from);
  const event = new MouseEvent("dragover", { bubbles: true, cancelable: true, clientY: half === "lower" ? 1 : -1 });
  fireEvent(over, event);
  fireEvent.drop(column);
}

it("drags a shortcut below a page, and into another category", async () => {
  const { save, columns } = setup();
  const labels = (index: number) => [...columns()[index].querySelectorAll(".wdb-card")].map((card) => card.textContent!.replace("↗", ""));
  fireEvent.contextMenu(columns()[0]);
  fireEvent.click(menu().getByRole("menuitem", { name: "+ 프로젝트 추가" }));
  await waitFor(() => expect(labels(0)).toEqual(["📁 프로젝트", "층별 배치도"]));

  const cards = () => columns()[0].querySelectorAll(".wdb-card");
  drag(cards()[0], cards()[1], columns()[0], "lower");
  await waitFor(() => expect(labels(0)).toEqual(["층별 배치도", "📁 프로젝트"]));
  expect(save).toHaveBeenLastCalledWith("ops", ["project"], { project: 1 });

  fireEvent.dragStart(cards()[1]);
  fireEvent.drop(columns()[1]);
  await waitFor(() => expect(labels(1)).toEqual(["📁 프로젝트"]));
  expect(labels(0)).toEqual(["층별 배치도"]);
});

it("reorders a page around a shortcut without reporting a category change", async () => {
  const update = vi.spyOn(api, "updatePageMeta").mockResolvedValue({} as never);
  const { columns } = setup();
  fireEvent.contextMenu(columns()[0]);
  fireEvent.click(menu().getByRole("menuitem", { name: "+ 프로젝트 추가" }));
  await within(columns()[0]).findByRole("button", { name: /프로젝트/ });
  const cards = columns()[0].querySelectorAll(".wdb-card");
  drag(cards[1], cards[0], columns()[0], "upper");
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  expect(update.mock.calls[0][1]).not.toHaveProperty("category");
  expect(update.mock.calls[0][1].orderKey).toBeLessThan(-1002);
});

it("renames a sidebar category with F2, whether focused or just hovered", async () => {
  const { rename, sidebarRow } = setup();
  fireEvent.keyDown(sidebarRow(), { key: "F2" });
  const input = () => screen.getByRole("textbox", { name: "카테고리 이름" });
  fireEvent.change(input(), { target: { value: "운영" } });
  fireEvent.keyDown(input(), { key: "Enter" });
  await waitFor(() => expect(sidebarRow()).toHaveTextContent("운영"));
  expect(rename).toHaveBeenCalledWith("ops", "운영");

  fireEvent.mouseEnter(sidebarRow());
  fireEvent.keyDown(window, { key: "F2" });
  fireEvent.change(input(), { target: { value: "취소될 이름" } });
  fireEvent.keyDown(input(), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "카테고리 이름" })).toBeNull());
  expect(rename).toHaveBeenCalledTimes(1);
});

it("renames the hovered category even while the focus is in a text field or on a page row", () => {
  const { sidebarRow } = setup();
  fireEvent.click(sidebarRow());
  const pageRow = document.querySelector<HTMLElement>("[data-page-id='p']")!;
  for (const focused of [screen.getByPlaceholderText("페이지 검색"), pageRow]) {
    focused.focus();
    fireEvent.mouseEnter(sidebarRow());
    fireEvent.keyDown(focused, { key: "F2" });
    const input = screen.getByRole("textbox", { name: "카테고리 이름" });
    expect(pageRow.querySelector("input")).toBeNull();
    fireEvent.keyDown(input, { key: "Escape" });
  }
});
