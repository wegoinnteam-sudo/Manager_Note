import type { CategoryShortcut } from "@shared/types";
import { CANCELLATION_PATH } from "@/features/cancellations/cancellationUtils";

export const SHORTCUT_TARGETS: Record<CategoryShortcut, { icon: string; label: string; path: string }> = {
  handover: { icon: "📋", label: "인수인계", path: "/handover" },
  project: { icon: "📁", label: "프로젝트", path: "/project" },
  cancellations: { icon: "🧾", label: "취소확인", path: encodeURI(CANCELLATION_PATH) },
};
