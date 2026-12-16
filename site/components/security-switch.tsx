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
  "Some providers block security tasks or limit them to defensive reviews.",
  "By default, those trials count in the score.",
  "Turn this off to compare every model without Security.",
];

export function SecuritySwitch({ included }: { included: boolean }) {
  return <div className="security-controls">
    <button type="button" role="switch" aria-checked={included} className="security-switch"
      onClick={() => updateQuery({ security: included ? "0" : null })}>
      <span className="security-switch-track" aria-hidden="true"><span /></span>Include Security
    </button>
    <InfoHint label="Include Security" text={why} align="end" />
  </div>;
}
