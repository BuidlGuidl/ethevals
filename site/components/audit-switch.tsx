"use client";

import { useMemo } from "react";
import { withoutAudit, type BoardData } from "../src/board";
import { updateQuery } from "./url-state";
import { InfoHint } from "./scores";

export function useAuditView(base: BoardData, query: URLSearchParams) {
  const included = query.get("audit") !== "0";
  const data = useMemo(() => included ? base : withoutAudit(base), [base, included]);
  return { data, included, search: included ? "" : "&audit=0" };
}

export function AuditSwitch({ included }: { included: boolean }) {
  return <div className="audit-controls">
    <button type="button" role="switch" aria-checked={included} className="audit-switch"
      onClick={() => updateQuery({ audit: included ? "0" : null })}>
      <span className="audit-switch-track" aria-hidden="true"><span /></span>Include Audit
    </button>
    <InfoHint label="Include Audit" text="Turn this off to exclude Audit tasks from every configuration." align="end" />
  </div>;
}
