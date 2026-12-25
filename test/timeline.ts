/** A thread's timeline as bb serves it: rows in order, paged by user turn, newest page first. */
export type FakeRow = {
  kind: string;
  role?: "user" | "assistant";
  text?: string;
  sourceSeqStart: number;
  sourceSeqEnd: number;
  [key: string]: unknown;
};

export class FakeTimeline {
  rows: FakeRow[] = [];
  calls: Array<Record<string, unknown>> = [];
  private seq = 0;

  user(text: string, extra: Record<string, unknown> = {}) {
    return this.push({ kind: "conversation", role: "user", text, initiator: "user", attachments: null,
      turnRequest: { isGrouped: false, kind: "message", status: "accepted" }, ...extra });
  }
  agent(text: string) {
    return this.push({ kind: "conversation", role: "assistant", text, attachments: null, turnRequest: null });
  }
  work(kind = "work") {
    return this.push({ kind, status: "completed", text: "SECRET TOOL OUTPUT" });
  }
  /** What bb does when a turn ends: everything but the final reply folds into one row. */
  fold(from: FakeRow) {
    const start = this.rows.indexOf(from);
    const folded = this.rows.splice(start, this.rows.length - start);
    this.rows.push({ kind: "turn", children: null, sourceSeqStart: folded[0]!.sourceSeqStart, sourceSeqEnd: folded.at(-1)!.sourceSeqEnd });
  }
  private push(row: Omit<FakeRow, "sourceSeqStart" | "sourceSeqEnd">): FakeRow {
    const sourceSeqStart = (this.seq += 2);
    this.rows.push({ ...row, kind: row.kind as string, sourceSeqStart, sourceSeqEnd: (this.seq += 1) });
    return this.rows.at(-1)!;
  }

  read = async (args: Record<string, unknown>) => {
    this.calls.push(args);
    (args.signal as AbortSignal | undefined)?.throwIfAborted();
    const before = args.beforeAnchorSeq ? Number(args.beforeAnchorSeq) : Number.POSITIVE_INFINITY;
    const rows = this.rows.filter((row) => row.sourceSeqStart < before);
    const starts = rows.flatMap((row, i) => (row.role === "user" ? [i] : []));
    const limit = Number(args.segmentLimit);
    const first = starts.length > limit ? starts[starts.length - limit]! : 0;
    const anchor = rows[first];
    return {
      rows: rows.slice(first),
      timelinePage: { olderCursor: first > 0 ? { anchorId: `a${anchor!.sourceSeqStart}`, anchorSeq: anchor!.sourceSeqStart } : null },
    };
  };
}
