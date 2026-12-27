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
  let stored: PageCategoryDTO[] = [{ key: "ops", label: "운영(기타)", color: "#6b7280", orderKey: 0, shortcuts: [] }];
  const save = vi.spyOn(api, "setPageCategoryShortcuts").mockImplementation(async (key, shortcuts) => {
    stored = stored.map((category) => (category.key === key ? { ...category, shortcuts } : category));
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
  return { onNavigate, save, columns: () => [...container.querySelectorAll<HTMLElement>(".wdb-board__col")], sidebarRow: () => container.querySelector(".page-tree__category-row")! };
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
  expect(save).toHaveBeenLastCalledWith("ops", []);
});

it("only offers navigation on the uncategorized column", () => {
  const { columns } = setup();
  fireEvent.contextMenu(columns()[1]);
  expect(menu().getAllByRole("menuitem")).toHaveLength(3);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
});
