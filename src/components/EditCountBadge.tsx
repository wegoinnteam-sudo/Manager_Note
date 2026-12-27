/** Red "확인 필요 N" pill shown to the right of a category with unacked edits. */
export function EditCountBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="edit-count-badge" title={`확인하지 않은 신규·수정 ${count}건`}>
      확인 필요 {count > 99 ? "99+" : count}
    </span>
  );
}

/** Red dot shown to the right of a page with unacked edits. */
export function EditDot({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="edit-dot" role="img" aria-label="확인 필요" title="확인하지 않은 신규·수정이 있습니다" />;
}
