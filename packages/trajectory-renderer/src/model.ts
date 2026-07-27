import type {
  RenderableTrajectory,
  TrajectoryMetaRecord,
  TrajectoryRecord,
  TrajectoryStats,
  TrajectoryTimelineItem,
  TrajectoryToolRecord,
} from "./types";

export function trajectoryMeta(
  records: TrajectoryRecord[],
): TrajectoryMetaRecord | undefined {
  return records.find(
    (record): record is TrajectoryMetaRecord => record.role === "meta",
  );
}

export function parseToolArguments(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function buildTrajectoryTimeline(
  records: TrajectoryRecord[],
): TrajectoryTimelineItem[] {
  const results = new Map<string, TrajectoryToolRecord[]>();
  for (const record of records) {
    if (record.role !== "tool") continue;
    const entries = results.get(record.tool_call_id) ?? [];
    entries.push(record);
    results.set(record.tool_call_id, entries);
  }

  const consumed = new Set<TrajectoryToolRecord>();
  const items: Array<{ position: number; item: TrajectoryTimelineItem }> = [];
  records.forEach((record, recordIndex) => {
    if (record.role === "meta" || record.role === "tool") return;
    if (record.role === "reasoning") {
      if (record.content) {
        items.push({
          position: recordIndex,
          item: {
            type: "reasoning",
            key: `reasoning-${recordIndex}`,
            content: record.content,
            timestamp: record.timestamp,
          },
        });
      }
      return;
    }
    if (record.role === "assistant") {
      if (record.content) {
        items.push({
          position: recordIndex,
          item: {
            type: "message",
            key: `message-${recordIndex}`,
            role: record.role,
            content: record.content,
            timestamp: record.timestamp,
          },
        });
      }
      record.tool_calls?.forEach((call, callIndex) => {
        const result = results
          .get(call.id)
          ?.find((candidate) => !consumed.has(candidate));
        if (result) consumed.add(result);
        items.push({
          position:
            recordIndex + (callIndex + (record.content ? 1 : 0)) / 1000,
          item: {
            type: "tool",
            key: `tool-${recordIndex}-${callIndex}-${call.id}`,
            id: call.id,
            name: call.name,
            args: parseToolArguments(call.args),
            rawArgs: call.args,
            result: result?.content,
            timestamp: record.timestamp,
            resultTimestamp: result?.timestamp,
            orphaned: false,
          },
        });
      });
      return;
    }
    if (record.content) {
      items.push({
        position: recordIndex,
        item: {
          type: "message",
          key: `message-${recordIndex}`,
          role: record.role,
          content: record.content,
          timestamp: record.timestamp,
        },
      });
    }
  });

  records.forEach((record, recordIndex) => {
    if (record.role !== "tool" || consumed.has(record)) return;
    items.push({
      position: recordIndex,
      item: {
        type: "tool",
        key: `orphan-tool-${recordIndex}-${record.tool_call_id}`,
        id: record.tool_call_id,
        name: "Unknown tool",
        args: undefined,
        rawArgs: "",
        result: record.content,
        timestamp: record.timestamp,
        resultTimestamp: record.timestamp,
        orphaned: true,
      },
    });
  });

  const timeline = items
    .sort((left, right) => left.position - right.position)
    .map(({ item }) => item);

  return timeline.reduce<TrajectoryTimelineItem[]>((coalesced, item) => {
    const previous = coalesced.at(-1);
    if (
      item.type === "message" &&
      previous?.type === "message" &&
      item.role === previous.role
    ) {
      previous.content = `${previous.content}\n\n${item.content}`;
      return coalesced;
    }
    coalesced.push(item);
    return coalesced;
  }, []);
}

export function trajectoryStats(records: TrajectoryRecord[]): TrajectoryStats {
  let userMessages = 0;
  let assistantMessages = 0;
  let reasoningSteps = 0;
  let toolCalls = 0;
  let toolResults = 0;
  let started: number | undefined;
  let ended: number | undefined;

  for (const record of records) {
    if (record.role === "meta") continue;
    const timestamp = Date.parse(record.timestamp);
    if (!Number.isNaN(timestamp)) {
      if (started === undefined || timestamp < started) started = timestamp;
      if (ended === undefined || timestamp > ended) ended = timestamp;
    }
    if (record.role === "user") userMessages += 1;
    if (record.role === "assistant") {
      if (record.content) assistantMessages += 1;
      toolCalls += record.tool_calls?.length ?? 0;
    }
    if (record.role === "reasoning") reasoningSteps += 1;
    if (record.role === "tool") toolResults += 1;
  }
  return {
    messages: userMessages + assistantMessages,
    userMessages,
    assistantMessages,
    reasoningSteps,
    toolCalls,
    toolResults,
    ...(started !== undefined
      ? { startedAt: new Date(started).toISOString() }
      : {}),
    ...(ended !== undefined ? { endedAt: new Date(ended).toISOString() } : {}),
    ...(started !== undefined && ended !== undefined
      ? { durationMs: Math.max(0, ended - started) }
      : {}),
  };
}

export function trajectorySearchText(trajectory: RenderableTrajectory): string {
  const meta = trajectoryMeta(trajectory.records);
  return [
    trajectory.id,
    trajectory.title,
    trajectory.path,
    meta?.cwd,
    meta?.git_branch,
    meta?.model,
    ...trajectory.records.flatMap((record) => {
      if (record.role === "meta") return [];
      if (record.role === "tool") return [record.content, record.tool_call_id];
      return [
        record.content ?? "",
        ...(record.tool_calls?.flatMap((call) => [
          call.name,
          call.args,
        ]) ?? []),
      ];
    }),
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
}
