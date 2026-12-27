import { afterEach, expect, it, vi } from "vitest";
import { GUEST_NAME_KEY, api } from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("always sends who made the edit, so teammates on the shared login get notified", async () => {
  const fetchMock = vi.fn().mockImplementation(async () => new Response("{}", { headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  localStorage.setItem(GUEST_NAME_KEY, "Jane");
  const lastBody = () => JSON.parse(fetchMock.mock.lastCall![1].body);

  await api.createPage({});
  expect(lastBody().authorName).toBe("Jane");
  await api.createPage({ authorName: "Kim" });
  expect(lastBody().authorName).toBe("Kim");
  await api.updatePageMeta("p", { expectedVersion: 1, title: "층별 배치도" });
  expect(lastBody().guestName).toBe("Jane");
  await api.updatePageContent("p", 1, { blocks: [] });
  expect(lastBody().guestName).toBe("Jane");
});
