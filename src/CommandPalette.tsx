import { Search } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SourceIcon } from "./lib/sourceIcons";
import type { TrajectorySource } from "./types";

export interface PaletteSession {
  source: TrajectorySource;
  id: string;
  title: string;
  project?: string;
  model?: string;
  dateLabel?: string;
  updatedAt?: string;
}

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface PaletteEntry {
  key: string;
  section: "sessions" | "actions";
  label: ReactNode;
  right?: ReactNode;
  run: () => void;
}

const SESSION_LIMIT = 8;

function sessionHaystack(session: PaletteSession): string {
  return [session.title, session.project, session.model]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/**
 * ⌘K: one ranked list of sessions across every agent plus app actions.
 * Matching is instant against the cached summaries; the full-text index
 * stays reachable through the "Search … for" action it offers.
 */
export function CommandPalette({
  open,
  sessions,
  actions,
  makeSearchAction,
  onOpenSession,
  onClose,
}: {
  open: boolean;
  sessions: PaletteSession[];
  actions: PaletteAction[];
  makeSearchAction?: (query: string) => PaletteAction | undefined;
  onOpenSession: (session: PaletteSession) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    if (!open) return [];
    const trimmed = query.trim().toLowerCase();
    const words = trimmed.split(/\s+/).filter(Boolean);

    const matchedSessions = (
      words.length
        ? sessions
            .map((session) => {
              const haystack = sessionHaystack(session);
              if (!words.every((word) => haystack.includes(word))) {
                return undefined;
              }
              return {
                session,
                rank: session.title.toLowerCase().indexOf(words[0]),
              };
            })
            .filter((entry) => entry !== undefined)
            .sort((left, right) => {
              const leftRank = left.rank === -1 ? 999 : left.rank;
              const rightRank = right.rank === -1 ? 999 : right.rank;
              if (leftRank !== rightRank) return leftRank - rightRank;
              return (right.session.updatedAt ?? "").localeCompare(
                left.session.updatedAt ?? "",
              );
            })
            .map((entry) => entry.session)
        : sessions
    ).slice(0, SESSION_LIMIT);

    const matchedActions = words.length
      ? actions.filter((action) =>
          words.every((word) => action.label.toLowerCase().includes(word)),
        )
      : actions;
    const searchAction = trimmed ? makeSearchAction?.(query.trim()) : undefined;

    return [
      ...matchedSessions.map<PaletteEntry>((session) => ({
        key: `session:${session.source}:${session.id}`,
        section: "sessions",
        label: (
          <>
            <span
              className="palette-source"
              style={{ "--source-accent": "currentColor" } as never}
            >
              <SourceIcon source={session.source} size={13} />
            </span>
            <span className="palette-title">{session.title}</span>
          </>
        ),
        right: session.dateLabel,
        run: () => onOpenSession(session),
      })),
      ...(searchAction ? [searchAction] : [])
        .concat(matchedActions)
        .map<PaletteEntry>((action) => ({
          key: `action:${action.id}`,
          section: "actions",
          label: <span className="palette-title">{action.label}</span>,
          right: action.hint,
          run: action.run,
        })),
    ];
  }, [actions, makeSearchAction, onOpenSession, open, query, sessions]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const element = listRef.current?.querySelector('[data-active="true"]');
    if (element && typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open]);

  if (!open) return null;

  const active = entries[Math.min(activeIndex, entries.length - 1)];
  const sections: Array<{ id: "sessions" | "actions"; label: string }> = [
    { id: "sessions", label: "Sessions" },
    { id: "actions", label: "Actions" },
  ];

  return (
    <div
      className="palette-veil"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <label className="palette-input">
          <Search size={14} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            placeholder="Search sessions and actions…"
            aria-label="Search sessions and actions"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((current) =>
                  Math.min(entries.length - 1, current + 1),
                );
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((current) => Math.max(0, current - 1));
              } else if (event.key === "Enter" && active) {
                event.preventDefault();
                onClose();
                active.run();
              }
            }}
          />
        </label>
        <div className="palette-list" ref={listRef}>
          {entries.length === 0 ? (
            <div className="palette-empty">No matches in the library.</div>
          ) : (
            sections.map(({ id, label }) => {
              const sectionEntries = entries.filter(
                (entry) => entry.section === id,
              );
              if (!sectionEntries.length) return null;
              return (
                <div key={id}>
                  <div className="palette-section">{label}</div>
                  {sectionEntries.map((entry) => {
                    const index = entries.indexOf(entry);
                    const isActive = entry === active;
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        className={`palette-row${isActive ? " is-active" : ""}`}
                        data-active={isActive || undefined}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => {
                          onClose();
                          entry.run();
                        }}
                      >
                        {entry.label}
                        {entry.right ? (
                          <span className="palette-right">{entry.right}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
        <div className="palette-foot" aria-hidden="true">
          <span>↑↓ navigate</span>
          <span>⏎ open</span>
          <span>esc dismiss</span>
        </div>
      </div>
    </div>
  );
}
