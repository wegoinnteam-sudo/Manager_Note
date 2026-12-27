export function EditCountBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  const label = `확인하지 않은 수정 ${count}건`;
  return (
    <span className="edit-count-badge" role="img" title={label} aria-label={label}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
