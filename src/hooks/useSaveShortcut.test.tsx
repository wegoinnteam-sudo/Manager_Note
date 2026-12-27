import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useSaveShortcut } from "./useSaveShortcut";

function setup(open = false) {
  const page = { current: vi.fn(async () => true) };
  const peek = { current: vi.fn(async () => true) };
  const { unmount } = renderHook(() => useSaveShortcut(page, peek, open));
  return { page: page.current, peek: peek.current, unmount };
}

const save = { key: "s", ctrlKey: true };

it("saves once, even inside a widget that stops bubbling, and cleans up", () => {
  const { page, unmount } = setup();
  render(<div className="page-view"><textarea onKeyDown={event => event.stopPropagation()} /></div>);
  const field = screen.getByRole("textbox");
  expect(fireEvent.keyDown(field, save)).toBe(false);
  fireEvent.keyDown(field, { ...save, repeat: true });
  fireEvent.keyDown(field, { ...save, isComposing: true });
  expect(fireEvent.keyDown(field, { ...save, shiftKey: true })).toBe(true);
  unmount();
  fireEvent.keyDown(field, save);
  expect(page).toHaveBeenCalledTimes(1);
});

it("saves only the top page for Command+S with Korean input", () => {
  const { page, peek } = setup(true);
  render(<div className="wdb-peek-panel" />);
  fireEvent.keyDown(window, { key: "ㄴ", code: "KeyS", metaKey: true });
  expect(peek).toHaveBeenCalledOnce();
  expect(page).not.toHaveBeenCalled();
});

it("uses only the focused save action and respects disabled buttons", () => {
  const first = vi.fn(), second = vi.fn();
  setup();
  render(<>
    <form><input /><button type="button" data-save-shortcut="save" onClick={first} /></form>
    <form><input /><button type="button" data-save-shortcut="save" disabled onClick={second} /></form>
  </>);
  for (const field of screen.getAllByRole("textbox")) fireEvent.keyDown(field, save);
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
});

it("does not register another draft while searching", () => {
  const register = vi.fn();
  setup();
  render(<>
    <input type="search" />
    <form><button type="button" data-save-shortcut="save" onClick={register} /></form>
  </>);
  fireEvent.keyDown(screen.getByRole("searchbox"), save);
  expect(register).not.toHaveBeenCalled();
});
