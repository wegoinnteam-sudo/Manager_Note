import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ActivityFeedItemDTO, PageCategoryDTO, PageSummaryDTO, UserDTO } from "@shared/types";
import { useState } from "react";
import { useActivityFeed, useRefreshPagesOnActivity } from "@/hooks/useActivityFeed";
import { api } from "@/lib/api";
import { collectPendingEdits } from "@/lib/activityCategories";
import { Sidebar } from "@/features/sidebar/Sidebar";
import { WegoinnBoard } from "./WegoinnBoard";

afterEach(() => vi.restoreAllMocks());

const categories: PageCategoryDTO[] = [
  { key: "reception", label: "Reception", color: "#2563eb", orderKey: 0, shortcuts: [], shortcutOrder: {} },
  { key: "cleaning", label: "Cleaning", color: "#16a34a", orderKey: 1, shortcuts: [], shortcutOrder: {} },
];

const page = (id: string, category: string | null, parentId: string | null = null) =>
  ({ id, title: id, category, parentId, isDeleted: false, tags: [], description: null, dueDate: null, endDate: null, orderKey: 0, updatedAt: "2026-12-27" }) as unknown as PageSummaryDTO;

const pages = [page("checkin", "reception"), page("checkin-sub", null, "checkin"), page("laundry", "cleaning"), page("misc", null)];

const edit = (pageId: string): ActivityFeedItemDTO => ({
  id: `log-${pageId}`, pageId, actorId: "u", actorName: "Jane", action: "content.updated", metadata: {}, createdAt: "2026-12-27", acked: false, isNew: false,
});

const noRefresh = async () => {};

function Harness({ pages: current = pages, refresh = noRefresh }: { pages?: PageSummaryDTO[]; refresh?: () => Promise<void> }) {
  const activityFeed = useActivityFeed("Viewer");
  useRefreshPagesOnActivity(activityFeed.items, refresh);
  const pendingEdits = collectPendingEdits(activityFeed.items, current, categories);
  const user = { id: "v", role: "viewer" } as unknown as UserDTO;
  return (
    <>
    <Sidebar
      teamName="Team" user={user} pages={current} categories={categories} pendingEdits={pendingEdits} handoverNotices={[]} activePageId={null} path="/db" onCategoriesChanged={() => {}}
      onOpenPage={() => {}} onCreatePage={() => {}} canReorder={false} onReorderPage={() => {}} onNavigate={() => {}} onSearch={() => {}}
      presenceUsers={[]} onPagesChanged={() => {}} members={[]} guestName="Viewer" guestColors={{}} onGuestColorChanged={() => {}}
      theme="light" onThemeChange={() => {}}
    />
    <WegoinnBoard
      pages={current} members={[]} user={user} canEdit={false} categories={categories}
      onCategoriesChanged={() => {}} onOpenPage={() => {}} onPeekPage={() => {}} onPagesChanged={() => {}} onNavigate={() => {}}
      guestName="Viewer" activityFeed={activityFeed} pendingEdits={pendingEdits}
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
    [...container.querySelectorAll(selector)].map((el) => {
      const text = el.querySelector(".edit-count-badge")?.textContent;
      return text ? Number(text.replace("확인 필요 ", "")) : null;
    });
  const badges = () => read(".wdb-board__col");
  const sidebarBadges = () => read(".page-tree__category-row");

  // The subpage has no category of its own, so it counts toward its parent's.
  await waitFor(() => expect(badges()).toEqual([2, 1, 1]));
  expect(sidebarBadges()).toEqual([2, 1]);

  const bar = within(screen.getByRole("region", { name: "최근 수정 알림" }));
  fireEvent.click(bar.getAllByRole("button", { name: "확인 (목록에서 지우기)" })[0]);
  await waitFor(() => expect(badges()).toEqual([1, 1, 1]));
  expect(sidebarBadges()).toEqual([1, 1]);
  expect(ack).toHaveBeenCalledWith("log-checkin", "Viewer");

  fireEvent.click(bar.getByRole("button", { name: "✓ 전체 확인" }));
  await waitFor(() => expect(badges()).toEqual([null, null, null]));
  expect(sidebarBadges()).toEqual([null, null]);
});

it("marks the edited page itself with a red dot, in the sidebar and on its card", async () => {
  vi.spyOn(api, "listActivityFeed").mockResolvedValue({ items: [edit("checkin-sub")] });
  const { container } = render(<Harness />);
  const row = (id: string) => container.querySelector(`[data-page-id="${id}"]`)!;
  await waitFor(() => expect(container.querySelector(".page-tree__category-row")).toHaveTextContent("확인 필요 1"));
  fireEvent.click(container.querySelector(".page-tree__category-row")!);

  expect(row("checkin-sub").querySelector(".edit-dot")).not.toBeNull();
  expect(row("checkin").querySelector(".edit-dot")).toBeNull();
  // Collapsing hides the subpage, so its parent carries the dot instead.
  fireEvent.click(within(row("checkin") as HTMLElement).getByRole("button", { name: "하위 페이지 펼치기/접기" }));
  expect(row("checkin").querySelector(".edit-dot")).not.toBeNull();
  // The board only shows root cards.
  const dotted = [...container.querySelectorAll(".wdb-card")].filter((card) => card.querySelector(".edit-dot"));
  expect(dotted.map((card) => card.querySelector(".wdb-card__title")?.textContent)).toEqual(["checkin"]);
});

it("picks up a page a teammate added after this browser loaded, and labels it as new", async () => {
  vi.spyOn(api, "listActivityFeed").mockResolvedValue({ items: [{ ...edit("floor-plan"), action: "page.updated", isNew: true }] });
  const loadPages = vi.fn().mockResolvedValue([...pages, page("floor-plan", "cleaning")]);
  function Loader() {
    const [current, setCurrent] = useState(pages);
    const [refresh] = useState(() => async () => setCurrent(await loadPages()));
    return <Harness pages={current} refresh={refresh} />;
  }
  render(<Loader />);
  const bar = within(await screen.findByRole("region", { name: "최근 수정 알림" }));
  expect(await bar.findByText("신규 추가")).toBeInTheDocument();
  expect(bar.getByText("최근 수정 1건")).toBeInTheDocument();
  expect(loadPages).toHaveBeenCalledTimes(1);
});
