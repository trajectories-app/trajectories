import { ChevronDown, ChevronUp, X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  applyTrajectorySearchHighlights,
  clearTrajectorySearchHighlights,
  collectTrajectorySearchRanges,
  nearestTrajectorySearchRangeIndex,
  scrollTrajectorySearchRangeIntoView,
} from "./lib/trajectorySearch";

export function TrajectoryFind({
  active,
  root,
  resetKey,
  onOpenChange,
}: {
  active: boolean;
  root: HTMLElement | null;
  resetKey: string | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [debouncedTerm, setDebouncedTerm] = useState("");
  const [result, setResult] = useState({ index: -1, count: 0 });
  const inputRef = useRef<HTMLInputElement>(null);
  const rangesRef = useRef<Range[]>([]);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const rescanTimerRef = useRef<number | undefined>(undefined);

  const updateOpen = (nextOpen: boolean) => {
    setOpen(nextOpen);
    onOpenChange(nextOpen);
  };

  const close = () => {
    updateOpen(false);
    window.requestAnimationFrame(() => previousFocusRef.current?.focus());
  };

  useLayoutEffect(
    () => () => {
      if (document.activeElement === inputRef.current) inputRef.current?.blur();
    },
    [],
  );

  useEffect(() => {
    if (!active && open) updateOpen(false);
  }, [active, open]);

  useEffect(() => {
    if (!open) return;
    updateOpen(false);
  }, [resetKey]);

  useEffect(() => {
    if (!active) return;
    const openFind = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key.toLowerCase() !== "f" ||
        event.shiftKey ||
        event.altKey ||
        (!event.metaKey && !event.ctrlKey)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (!open) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        updateOpen(true);
      }
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    };
    window.addEventListener("keydown", openFind, true);
    return () => window.removeEventListener("keydown", openFind, true);
  }, [active, open]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [open]);

  useEffect(() => {
    if (!term) {
      setDebouncedTerm("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedTerm(term), 120);
    return () => window.clearTimeout(timer);
  }, [term]);

  const rescan = () => {
    if (!open || !root) return;
    const ranges = collectTrajectorySearchRanges(root, debouncedTerm);
    rangesRef.current = ranges;
    setResult({
      index: nearestTrajectorySearchRangeIndex(root, ranges),
      count: ranges.length,
    });
  };

  useEffect(rescan, [open, root, debouncedTerm]);

  useEffect(() => {
    if (!open || !root) return;
    const scheduleRescan = () => {
      if (!debouncedTerm || rescanTimerRef.current !== undefined) return;
      rescanTimerRef.current = window.setTimeout(() => {
        rescanTimerRef.current = undefined;
        rescan();
      }, 100);
    };
    const observer = new MutationObserver(scheduleRescan);
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    root.addEventListener("toggle", scheduleRescan, true);
    return () => {
      observer.disconnect();
      root.removeEventListener("toggle", scheduleRescan, true);
      if (rescanTimerRef.current !== undefined) {
        window.clearTimeout(rescanTimerRef.current);
        rescanTimerRef.current = undefined;
      }
    };
  }, [open, root, debouncedTerm]);

  useEffect(() => {
    if (open) return;
    if (rescanTimerRef.current !== undefined) {
      window.clearTimeout(rescanTimerRef.current);
      rescanTimerRef.current = undefined;
    }
    rangesRef.current = [];
    setResult({ index: -1, count: 0 });
    clearTrajectorySearchHighlights();
  }, [open]);

  useEffect(
    () => () => {
      if (rescanTimerRef.current !== undefined) {
        window.clearTimeout(rescanTimerRef.current);
      }
      clearTrajectorySearchHighlights();
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    applyTrajectorySearchHighlights(rangesRef.current, result.index);
    const range = rangesRef.current[result.index];
    if (root && range) scrollTrajectorySearchRangeIntoView(root, range);
    return clearTrajectorySearchHighlights;
  }, [open, result, root]);

  const step = (direction: 1 | -1) => {
    setResult((current) =>
      current.count === 0
        ? current
        : {
            ...current,
            index:
              (current.index + direction + current.count) % current.count,
          },
    );
  };

  if (!open) return null;
  const matchLabel =
    !term
      ? ""
      : result.count === 0
        ? "No results"
        : `${result.index + 1}/${result.count}`;

  return (
    <div className="trajectory-find" role="search">
      <input
        ref={inputRef}
        type="search"
        value={term}
        placeholder="Find in trajectory"
        aria-label="Find in trajectory"
        aria-keyshortcuts="Meta+F Control+F"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setTerm(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            step(event.shiftKey ? -1 : 1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            close();
          }
        }}
      />
      <span className="trajectory-find-count" aria-live="polite">
        {matchLabel}
      </span>
      <button
        type="button"
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
        disabled={result.count === 0}
        onClick={() => {
          step(-1);
          inputRef.current?.focus();
        }}
      >
        <ChevronUp size={14} />
      </button>
      <button
        type="button"
        aria-label="Next match"
        title="Next match (Enter)"
        disabled={result.count === 0}
        onClick={() => {
          step(1);
          inputRef.current?.focus();
        }}
      >
        <ChevronDown size={14} />
      </button>
      <button
        type="button"
        aria-label="Close find"
        title="Close (Esc)"
        onClick={close}
      >
        <X size={14} />
      </button>
    </div>
  );
}
