import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ActivityFeedItemDTO, PageCategoryDTO, PageSummaryDTO, UserDTO } from "@shared/types";
import { useActivityFeed } from "@/hooks/useActivityFeed";
import { api } from "@/lib/api";
import { countActivityByCategory } from "@/lib/activityCategories";
import { Sidebar } from "@/features/sidebar/Sidebar";
import { WegoinnBoard } from "./WegoinnBoard";

afterEach(() => vi.restoreAllMocks());

const categories: PageCategoryDTO[] = [
  { key: "reception", label: "Reception", color: "#2563eb", orderKey: 0 },
  { key: "cleaning", label: "Cleaning", color: "#16a34a", orderKey: 1 },
];

const page = (id: string, category: string | null, parentId: string | null = null) =>
  ({ id, title: id, category, parentId, isDeleted: false, tags: [], description: null, dueDate: null, endDate: null, orderKey: 0, updatedAt: "2026-12-27" }) as unknown as PageSummaryDTO;

const pages = [page("checkin", "reception"), page("checkin-sub", null, "checkin"), page("laundry", "cleaning"), page("misc", null)];

const edit = (pageId: string): ActivityFeedItemDTO => ({
  id: `log-${pageId}`, pageId, actorId: "u", actorName: "Jane", action: "content.updated", metadata: {}, createdAt: "2026-12-27", acked: false,
});

function Harness() {
  const activityFeed = useActivityFeed("Viewer");
  const editCounts = countActivityByCategory(activityFeed.items, pages, categories);
  const user = { id: "v", role: "viewer" } as unknown as UserDTO;
  return (
    <>
    <Sidebar
      teamName="Team" user={user} pages={pages} categories={categories} editCounts={editCounts} handoverNotices={[]} activePageId={null}
      onOpenPage={() => {}} onCreatePage={() => {}} canReorder={false} onReorderPage={() => {}} onNavigate={() => {}} onSearch={() => {}}
      presenceUsers={[]} onPagesChanged={() => {}} members={[]} guestName="Viewer" guestColors={{}} onGuestColorChanged={() => {}}
      theme="light" onThemeChange={() => {}}
    />
    <WegoinnBoard
      pages={pages} members={[]} user={user} canEdit={false} categories={categories}
      onCategoriesChanged={() => {}} onOpenPage={() => {}} onPeekPage={() => {}} onPagesChanged={() => {}} onNavigate={() => {}}
      guestName="Viewer" activityFeed={activityFeed} editCounts={editCounts}
    />
    </>
  );
}

it("shows red edit counts per category and clears them with the bottom bar's acks", async () => {
  vi.spyOn(api, "listActivityFeed").mockResolvedValue({ items: ["checkin", "checkin-sub", "laundry", "misc"].map(edit) });
  const ack = vi.spyOn(api, "ackActivity").mockResolvedValue({ ok: true });
  vi.spyOn(api, "ackAllActivity").mockResolvedValue({ ok: true });
  const { container } = render(<Harness />);
  const read = (selector: string) =>
    [...container.querySelectorAll(selector)].map((el) => el.querySelector(".edit-count-badge")?.textContent ?? null);
  const badges = () => read(".wdb-board__col");
  const sidebarBadges = () => read(".page-tree__category-row");

  // The subpage has no category of its own, so it counts toward its parent's.
  await waitFor(() => expect(badges()).toEqual(["2", "1", "1"]));
  expect(sidebarBadges()).toEqual(["2", "1"]);

  const bar = within(screen.getByRole("region", { name: "최근 수정 알림" }));
  fireEvent.click(bar.getAllByRole("button", { name: "확인 (목록에서 지우기)" })[0]);
  await waitFor(() => expect(badges()).toEqual(["1", "1", "1"]));
  expect(sidebarBadges()).toEqual(["1", "1"]);
  expect(ack).toHaveBeenCalledWith("log-checkin", "Viewer");

  fireEvent.click(bar.getByRole("button", { name: "✓ 전체 확인" }));
  await waitFor(() => expect(badges()).toEqual([null, null, null]));
  expect(sidebarBadges()).toEqual([null, null]);
});
