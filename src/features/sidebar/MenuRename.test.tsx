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

function Harness() {
  return (
    <MenuLabelsContext.Provider value={useMenuLabelsState()}>
      <Sidebar
        teamName="Team" user={{ id: "u" } as unknown as UserDTO} pages={[page]} categories={categories} pendingEdits={collectPendingEdits([], [page], categories)}
        handoverNotices={[]} activePageId={null} path="/db" onCategoriesChanged={() => {}} onOpenPage={() => {}} onCreatePage={() => {}} canReorder
        onReorderPage={() => {}} onNavigate={() => {}} onSearch={() => {}} presenceUsers={[]} onPagesChanged={() => {}} members={[]} guestName=""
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
