import { renderHook, act } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useVisiblePoll } from "./useVisiblePoll";

it("pauses while hidden, resumes immediately and backs off after errors", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const refresh = vi.fn().mockResolvedValue(undefined);
  const { unmount } = renderHook(() => useVisiblePoll(refresh));
  try {
    await act(() => vi.advanceTimersByTimeAsync(20000));
    expect(refresh).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(refresh).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(false);
    refresh.mockRejectedValueOnce(new Error("offline"));
    document.dispatchEvent(new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTimeAsync(39999));
    expect(refresh).toHaveBeenCalledTimes(3);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(refresh).toHaveBeenCalledTimes(4);
  } finally {
    unmount();
    hidden.mockRestore();
    vi.useRealTimers();
  }
});
