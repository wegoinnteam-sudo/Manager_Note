/** In-place name editor: Enter or clicking away submits, Escape submits the original name. */
export function RenameInput({ label, initial, onSubmit }: { label: string; initial: string; onSubmit: (value: string) => void }) {
  return (
    <input
      className="page-tree__title-input"
      aria-label={label}
      autoFocus
      maxLength={60}
      defaultValue={initial}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        event.stopPropagation();
        // Enter/Escape first belong to the Korean IME while composing.
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") event.currentTarget.blur();
        else if (event.key === "Escape") {
          event.currentTarget.value = initial;
          event.currentTarget.blur();
        }
      }}
      data-save-on-blur
      onBlur={(event) => onSubmit(event.currentTarget.value)}
    />
  );
}
