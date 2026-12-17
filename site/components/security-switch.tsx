"use client";

import { useMemo } from "react";
import { withoutSecurity, type BoardData } from "../src/board";
import { updateQuery } from "./url-state";
import { InfoHint } from "./scores";

export function useSecurityView(base: BoardData, query: URLSearchParams) {
  const included = query.get("security") !== "0";
  const data = useMemo(() => included ? base : withoutSecurity(base), [base, included]);
  return { data, included, search: included ? "" : "&security=0" };
}

const why = [
  "Some providers block security tasks or keep them defensive.",
  "Turn this off to compare every model without Security.",
];

// `reason` replaces the first line of the hint (prototype wording).
export function SecuritySwitch({ included, reason }: { included: boolean; reason?: string }) {
  return <div className="security-controls">
    <button type="button" role="switch" aria-checked={included} className="security-switch"
      onClick={() => updateQuery({ security: included ? "0" : null })}>
      <span className="security-switch-track" aria-hidden="true"><span /></span>Include Security
    </button>
    <InfoHint label="Include Security" text={reason ? [reason, ...why.slice(1)] : why} align="end" />
  </div>;
}
