import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const MAX_MARKDOWN_CHARACTERS = 120_000;
const MAX_FALLBACK_CHARACTERS = 160_000;

function nodeText(value: ReactNode): string {
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  if (Array.isArray(value)) return value.map(nodeText).join("");
  if (value && typeof value === "object" && "props" in value) {
    return nodeText((value as { props: { children?: ReactNode } }).props.children);
  }
  return "";
}

function CodeBlock({ children, ...props }: ComponentPropsWithoutRef<"pre">) {
  const text = nodeText(children).replace(/\n$/, "");
  const [copyStatus, setCopyStatus] = useState<
    "idle" | "copied" | "error"
  >("idle");
  const resetTimer = useRef<number | undefined>(undefined);
  const copySequence = useRef(0);

  useEffect(() => {
    copySequence.current += 1;
    setCopyStatus("idle");
    if (resetTimer.current !== undefined) {
      window.clearTimeout(resetTimer.current);
      resetTimer.current = undefined;
    }
  }, [text]);

  useEffect(() => {
    return () => {
      copySequence.current += 1;
      if (resetTimer.current !== undefined) {
        window.clearTimeout(resetTimer.current);
      }
    };
  }, []);

  const copy = async () => {
    const sequence = ++copySequence.current;
    let nextStatus: "copied" | "error";
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard access is unavailable");
      }
      await navigator.clipboard.writeText(text);
      nextStatus = "copied";
    } catch {
      nextStatus = "error";
    }
    if (copySequence.current !== sequence) return;
    setCopyStatus(nextStatus);
    if (resetTimer.current !== undefined) {
      window.clearTimeout(resetTimer.current);
    }
    resetTimer.current = window.setTimeout(() => {
      setCopyStatus("idle");
      resetTimer.current = undefined;
    }, 1600);
  };

  return (
    <div className="trj-code-block">
      <button
        type="button"
        className={copyStatus === "error" ? "is-error" : undefined}
        aria-label={
          copyStatus === "copied"
            ? "Code copied"
            : copyStatus === "error"
              ? "Could not copy code"
              : "Copy code"
        }
        onClick={() => void copy()}
      >
        {copyStatus === "copied"
          ? "Copied"
          : copyStatus === "error"
            ? "Copy failed"
            : "Copy"}
      </button>
      <pre {...props}>{children}</pre>
    </div>
  );
}

function markdownComponents(
  onOpenUrl: ((url: string) => void | Promise<void>) | undefined,
): Components {
  return {
    a: ({ node: _node, href, children, ...props }) => (
      <a
        {...props}
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        onClick={(event) => {
          if (!href || !/^https?:|^mailto:/i.test(href)) {
            event.preventDefault();
          } else if (onOpenUrl) {
            event.preventDefault();
            void Promise.resolve(onOpenUrl(href)).catch(() => {
              // Keep a failed desktop open from navigating its application webview.
            });
          }
        }}
      >
        {children}
      </a>
    ),
    table: ({ node: _node, ...props }) => (
      <div className="trj-table-wrap">
        <table {...props} />
      </div>
    ),
    pre: ({ node: _node, ...props }) => <CodeBlock {...props} />,
  };
}

export const TrajectoryMarkdown = memo(function TrajectoryMarkdown({
  text,
  onOpenUrl,
}: {
  text: string;
  onOpenUrl?: (url: string) => void | Promise<void>;
}) {
  const components = useMemo(() => markdownComponents(onOpenUrl), [onOpenUrl]);
  if (text.length > MAX_MARKDOWN_CHARACTERS) {
    const shown =
      text.length > MAX_FALLBACK_CHARACTERS
        ? `${text.slice(0, MAX_FALLBACK_CHARACTERS)}\n… (truncated: showing ${MAX_FALLBACK_CHARACTERS.toLocaleString()} of ${text.length.toLocaleString()} characters)`
        : text;
    return <pre className="trj-oversized-text">{shown}</pre>;
  }
  return (
    <div className="trj-markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
