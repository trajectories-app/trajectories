import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { trajectoryRefKey } from "./lib/starredTrajectories";
import type { TrajectorySummary } from "./types";

// The almanac: one bar per day above the session list, anchored on the most
// recent day that has sessions (not the wall clock, so a quiet week doesn't
// blank the spine). Click or scrub to jump the list; today glows when it has
// activity; days containing a starred session wear a gold cap.
const SPINE_DAYS = 30;
const BAR_MIN_HEIGHT = 3;
const BAR_MAX_HEIGHT = 20;

interface SpineDay {
  key: number;
  label: string;
  count: number;
  firstIndex: number;
  isToday: boolean;
  starred: boolean;
}

function dayStart(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function dayLabel(day: Date) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(day.getFullYear() !== new Date().getFullYear()
      ? { year: "numeric" as const }
      : {}),
  }).format(day);
}

export function SessionSpine({
  sessions,
  starredKeys,
  onJump,
}: {
  sessions: TrajectorySummary[];
  starredKeys: Set<string>;
  onJump: (index: number) => void;
}) {
  const scrubbing = useRef(false);
  const lastScrubJump = useRef(-1);

  const spine = useMemo(() => {
    const perDay = new Map<
      number,
      { count: number; firstIndex: number; starred: boolean }
    >();
    let newest: number | undefined;
    sessions.forEach((session, index) => {
      if (!session.updatedAt) return;
      const stamp = new Date(session.updatedAt);
      if (Number.isNaN(stamp.valueOf())) return;
      const key = dayStart(stamp).valueOf();
      if (newest === undefined || key > newest) newest = key;
      const bucket = perDay.get(key);
      if (bucket) {
        bucket.count += 1;
        bucket.firstIndex = Math.min(bucket.firstIndex, index);
      } else {
        perDay.set(key, { count: 1, firstIndex: index, starred: false });
      }
      if (starredKeys.has(trajectoryRefKey(session))) {
        perDay.get(key)!.starred = true;
      }
    });
    if (newest === undefined) return null;
    const today = dayStart(new Date()).valueOf();
    const days: SpineDay[] = [];
    let peak = 0;
    for (let offset = SPINE_DAYS - 1; offset >= 0; offset -= 1) {
      const day = new Date(newest);
      day.setDate(day.getDate() - offset);
      const key = day.valueOf();
      const bucket = perDay.get(key);
      if (bucket) peak = Math.max(peak, bucket.count);
      days.push({
        key,
        label: dayLabel(day),
        count: bucket?.count ?? 0,
        firstIndex: bucket?.firstIndex ?? -1,
        isToday: key === today,
        starred: bucket?.starred ?? false,
      });
    }
    return { days, peak };
  }, [sessions, starredKeys]);

  if (!spine) return null;

  const jumpFromPoint = (clientX: number, clientY: number) => {
    const bar = document
      .elementFromPoint(clientX, clientY)
      ?.closest<HTMLElement>("[data-jump]");
    if (!bar) return;
    const index = Number(bar.dataset.jump);
    if (!Number.isInteger(index) || index === lastScrubJump.current) return;
    lastScrubJump.current = index;
    onJump(index);
  };

  const endScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    scrubbing.current = false;
    lastScrubJump.current = -1;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div
      className="session-spine"
      role="group"
      aria-label="Session activity by day — click a bar to jump"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        scrubbing.current = true;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        jumpFromPoint(event.clientX, event.clientY);
      }}
      onPointerMove={(event) => {
        if (scrubbing.current) jumpFromPoint(event.clientX, event.clientY);
      }}
      onPointerUp={endScrub}
      onPointerCancel={endScrub}
    >
      {spine.days.map((day) =>
        day.count > 0 ? (
          <button
            key={day.key}
            type="button"
            className={`spine-day${day.isToday ? " is-today" : ""}${
              day.starred ? " has-starred" : ""
            }`}
            data-jump={day.firstIndex}
            title={`${day.label} — ${day.count} session${
              day.count === 1 ? "" : "s"
            }`}
            aria-label={`${day.label}, ${day.count} session${
              day.count === 1 ? "" : "s"
            }`}
            onClick={(event) => {
              // Pointer scrubbing already jumped for mouse presses; a
              // detail-less click is the keyboard path.
              if (event.detail === 0) onJump(day.firstIndex);
            }}
          >
            <i
              style={{
                height:
                  BAR_MIN_HEIGHT +
                  Math.round(
                    (day.count / spine.peak) *
                      (BAR_MAX_HEIGHT - BAR_MIN_HEIGHT),
                  ),
              }}
            />
          </button>
        ) : (
          <span key={day.key} className="spine-day is-empty" aria-hidden="true">
            <i />
          </span>
        ),
      )}
    </div>
  );
}
