import { useCallback, useEffect, useState } from "react";
import type { Role, UserDTO } from "@shared/types";
import { api, ApiClientError } from "@/lib/api";
import type { FontFamily, FontSize, FontWeight } from "@/hooks/useDisplaySettings";

interface DisplaySettings {
  fontSize: FontSize;
  fontWeight: FontWeight;
  fontFamily: FontFamily;
  setFontSize: (size: FontSize) => void;
  setFontWeight: (weight: FontWeight) => void;
  setFontFamily: (family: FontFamily) => void;
}

const FONT_SIZE_OPTIONS: { value: FontSize; label: string }[] = [
  { value: "sm", label: "작게" },
  { value: "md", label: "보통" },
  { value: "lg", label: "크게" },
  { value: "xl", label: "아주 크게" },
];

const FONT_WEIGHT_OPTIONS: { value: FontWeight; label: string }[] = [
  { value: "normal", label: "보통" },
  { value: "bold", label: "굵게" },
];

const FONT_FAMILY_OPTIONS: { value: FontFamily; label: string }[] = [
  { value: "sans", label: "기본" },
  { value: "gothic", label: "고딕" },
  { value: "serif", label: "명조" },
  { value: "mono", label: "고정폭" },
];

function DisplaySettingsSection({ settings }: { settings: DisplaySettings }) {
  return (
    <div className="section">
      <div className="section__title">글꼴 설정 (이 기기에만 저장됨)</div>
      <div className="display-settings">
        <div className="display-settings__row">
          <span className="display-settings__label">글씨 크기</span>
          <div className="display-settings__options" role="radiogroup" aria-label="글씨 크기">
            {FONT_SIZE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={settings.fontSize === option.value}
                className={settings.fontSize === option.value ? "display-settings__btn display-settings__btn--active" : "display-settings__btn"}
                onClick={() => settings.setFontSize(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="display-settings__row">
          <span className="display-settings__label">글씨 굵기</span>
          <div className="display-settings__options" role="radiogroup" aria-label="글씨 굵기">
            {FONT_WEIGHT_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={settings.fontWeight === option.value}
                className={settings.fontWeight === option.value ? "display-settings__btn display-settings__btn--active" : "display-settings__btn"}
                onClick={() => settings.setFontWeight(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="display-settings__row">
          <span className="display-settings__label">글씨체</span>
          <div className="display-settings__options" role="radiogroup" aria-label="글씨체">
            {FONT_FAMILY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={settings.fontFamily === option.value}
                className={settings.fontFamily === option.value ? "display-settings__btn display-settings__btn--active" : "display-settings__btn"}
                onClick={() => settings.setFontFamily(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function HandoverAckRosterSection() {
  const [names, setNames] = useState<string[]>(["", "", "", ""]);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    api.listHandoverAckRoster().then((res) => {
      setNames(res.names);
      setLoaded(true);
    });
  }, []);

  const save = async () => {
    const trimmed = names.map((name) => name.trim());
    if (trimmed.some((name) => !name)) {
      setMessage("이름을 모두 입력해주세요.");
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const res = await api.setHandoverAckRoster(trimmed);
      setNames(res.names);
      setMessage("저장되었습니다.");
    } catch (err) {
      setMessage(err instanceof ApiClientError ? err.message : "저장에 실패했습니다.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-save-scope className="section">
      <div className="section__title">인수인계 "All" 담당자 이름</div>
      <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: "0 0 8px" }}>
        인수인계판에서 구분을 "All"로 선택했을 때 표시되는 4명의 확인 체크박스 이름입니다.
      </p>
      {!loaded ? (
        <p style={{ fontSize: 12 }}>불러오는 중…</p>
      ) : (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {names.map((name, i) => (
            <input
              key={i}
              value={name}
              maxLength={60}
              onChange={(e) => setNames((current) => current.map((n, idx) => (idx === i ? e.target.value : n)))}
              style={{ width: 110, padding: "6px 10px", border: "1px solid var(--color-border)", borderRadius: 6 }}
            />
          ))}
          <button
            type="button"
            data-save-shortcut="focused" onClick={save}
            disabled={saving}
            style={{ padding: "6px 14px", borderRadius: 6, border: "1px solid var(--color-border)", background: "var(--color-surface)", cursor: "pointer" }}
          >
            {saving ? "저장 중…" : "저장"}
          </button>
        </div>
      )}
      {message && <p style={{ fontSize: 12, marginTop: 8 }}>{message}</p>}
    </div>
  );
}

// The name typed into the very first "이름을 입력하세요" screen (see
// LoginScreen.tsx / useGuestIdentity) — everyone shares one login, so this
// locally-saved display name is what actually distinguishes who wrote a
// notice/comment/calendar entry. Renaming it here only affects things
// created from now on; past entries keep the name they were made with.
function MyNameSection({ guestName, onChangeGuestName }: { guestName: string; onChangeGuestName: (name: string) => void }) {
  const [value, setValue] = useState(guestName);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setValue(guestName);
  }, [guestName]);

  const save = () => {
    const trimmed = value.trim();
    if (!trimmed || trimmed === guestName) return;
    onChangeGuestName(trimmed);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div data-save-scope className="section">
      <div className="section__title">내 이름</div>
      <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: "0 0 8px" }}>
        처음 접속할 때 입력한 이름입니다. 인수인계 작성, 댓글, 캘린더 등에서 이 이름으로 활동합니다 (이 기기에만 저장됨).
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          value={value}
          maxLength={40}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
          }}
          style={{ width: 180, padding: "6px 10px", border: "1px solid var(--color-border)", borderRadius: 6 }}
        />
        <button
          type="button"
          data-save-shortcut="focused" onClick={save}
          disabled={!value.trim() || value.trim() === guestName}
          style={{ padding: "6px 14px", borderRadius: 6, border: "1px solid var(--color-border)", background: "var(--color-surface)", cursor: "pointer" }}
        >
          저장
        </button>
      </div>
      {saved && <p style={{ fontSize: 12, marginTop: 8 }}>저장되었습니다.</p>}
    </div>
  );
}

export function AdminSettings({
  displaySettings,
  guestName,
  onChangeGuestName,
}: {
  displaySettings: DisplaySettings;
  guestName: string;
  onChangeGuestName: (name: string) => void;
}) {
  const [users, setUsers] = useState<UserDTO[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("viewer");
  const [message, setMessage] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const { users: rows } = await api.adminListUsers();
    setUsers(rows);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const invite = async () => {
    setMessage(null);
    try {
      await api.adminInvite(inviteEmail.trim(), inviteRole);
      setInviteEmail("");
      await refresh();
      setMessage("초대되었습니다. 초대된 이메일로 Google 로그인하면 접속할 수 있습니다.");
    } catch (err) {
      setMessage(err instanceof ApiClientError ? err.message : "초대에 실패했습니다.");
    }
  };

  const changeRole = async (id: string, role: Role) => {
    await api.adminSetRole(id, role);
    await refresh();
  };

  const runSync = async () => {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const result = await api.driveSync();
      setSyncMessage(`동기화 완료 — 추가 ${result.filesAdded} · 갱신 ${result.filesUpdated} · 건너뜀 ${result.filesSkipped}`);
    } catch (err) {
      setSyncMessage(err instanceof ApiClientError ? err.message : "동기화에 실패했습니다.");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="page-view">
      <h2>설정</h2>

      <div className="section">
        <div className="section__title">Google 연동</div>
        <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: "0 0 8px" }}>
          Google Drive 연동이 필요하거나 연동이 끊어졌을 때 아래 버튼으로 연동해주세요.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <a href="/api/auth/google/login" style={{ fontSize: 13, padding: "6px 14px", borderRadius: 6, border: "1px solid var(--color-border)", background: "var(--color-surface)", color: "var(--color-text)", textDecoration: "none" }}>
            Google 연동 / 재연동
          </a>
          <button type="button" disabled={syncing} onClick={runSync} style={{ fontSize: 13, padding: "6px 14px", borderRadius: 6, border: "1px solid var(--color-border)", background: "var(--color-surface)", cursor: "pointer" }}>
            {syncing ? "동기화 중…" : "지금 동기화"}
          </button>
        </div>
        {syncMessage && <p style={{ fontSize: 12, marginTop: 8 }}>{syncMessage}</p>}
      </div>

      <MyNameSection guestName={guestName} onChangeGuestName={onChangeGuestName} />

      <DisplaySettingsSection settings={displaySettings} />

      <HandoverAckRosterSection />

      <div className="section">
        <div className="section__title">팀원 초대</div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            type="email"
            placeholder="email@example.com"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            style={{ flex: 1, padding: "6px 10px", border: "1px solid var(--color-border)", borderRadius: 6 }}
          />
          <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as Role)} style={{ padding: "6px 10px", borderRadius: 6 }}>
            <option value="viewer">열람자</option>
            <option value="editor">편집자</option>
            <option value="admin">관리자</option>
          </select>
          <button type="button" onClick={invite} disabled={!inviteEmail.trim()} style={{ padding: "6px 14px", borderRadius: 6, border: "1px solid var(--color-border)", background: "var(--color-surface)", cursor: "pointer" }}>
            초대
          </button>
        </div>
        {message && <p style={{ fontSize: 12, marginTop: 8 }}>{message}</p>}
      </div>

      <div className="section">
        <div className="section__title">팀원 목록</div>
        {users.map((u) => (
          <div key={u.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: "1px solid var(--color-border)", fontSize: 13 }}>
            <span>
              {u.name} · {u.email}
            </span>
            <select value={u.role} onChange={(e) => changeRole(u.id, e.target.value as Role)} style={{ fontSize: 12 }}>
              <option value="viewer">열람자</option>
              <option value="editor">편집자</option>
              <option value="admin">관리자</option>
            </select>
          </div>
        ))}
      </div>
    </div>
  );
}
