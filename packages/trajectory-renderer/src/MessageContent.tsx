import { useMemo, useState } from "react";
import {
  splitImageMarkers,
  splitTaggedInstructionBlocks,
} from "./messageSegments";
import { TrajectoryMarkdown } from "./TrajectoryMarkdown";

function ImageAwareText({
  text,
  onOpenUrl,
}: {
  text: string;
  onOpenUrl?: (url: string) => void | Promise<void>;
}) {
  const segments = useMemo(() => splitImageMarkers(text), [text]);
  if (!segments.some((segment) => segment.kind === "image")) {
    return <TrajectoryMarkdown text={text} onOpenUrl={onOpenUrl} />;
  }
  return (
    <p className="trj-message-marker-text">
      {segments.map((segment, index) =>
        segment.kind === "image" ? (
          <span key={index} className="trj-image-marker">
            [Image]
          </span>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </p>
  );
}

function TaggedInstruction({
  label,
  text,
}: {
  label: string;
  text: string;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div
      className={`trj-tagged-instruction${
        expanded ? " is-expanded" : " is-collapsed"
      }`}
    >
      <button
        type="button"
        className="trj-tagged-instruction-toggle"
        aria-expanded={expanded}
        title={expanded ? `Collapse ${label}` : `Show ${label}`}
        onClick={() => setExpanded((current) => !current)}
      >
        {label}
      </button>
      {expanded ? (
        <pre className="trj-tagged-instruction-content">{text}</pre>
      ) : null}
    </div>
  );
}

export function MessageContent({
  text,
  collapseMarkers,
  onOpenUrl,
}: {
  text: string;
  collapseMarkers: boolean;
  onOpenUrl?: (url: string) => void | Promise<void>;
}) {
  const segments = useMemo(
    () =>
      collapseMarkers
        ? splitTaggedInstructionBlocks(text)
        : [{ kind: "text" as const, text }],
    [collapseMarkers, text],
  );
  if (!collapseMarkers) {
    return <TrajectoryMarkdown text={text} onOpenUrl={onOpenUrl} />;
  }
  if (
    segments.length === 1 &&
    segments[0]?.kind === "text" &&
    !splitImageMarkers(segments[0].text).some(
      (segment) => segment.kind === "image",
    )
  ) {
    return <TrajectoryMarkdown text={text} onOpenUrl={onOpenUrl} />;
  }

  return (
    <div className="trj-message-content">
      {segments.map((segment, index) =>
        segment.kind === "tag" ? (
          <TaggedInstruction
            key={`${index}-${segment.label}`}
            label={segment.label}
            text={segment.text}
          />
        ) : segment.text.trim() ? (
          <ImageAwareText
            key={index}
            text={segment.text}
            onOpenUrl={onOpenUrl}
          />
        ) : null,
      )}
    </div>
  );
}
