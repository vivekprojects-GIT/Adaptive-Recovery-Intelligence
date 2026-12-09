import type { Treatment } from "../../lib/api";

export const REQUEST_LABEL: Record<NonNullable<Treatment["review"]>, string> = {
  new: "New treatment", change: "Change", reactivate: "Reactivation",
};
export const FIELD_LABEL: Record<string, string> = {
  name: "Name", kind: "Kind", channel: "Channel", offer: "Offer or message", timing: "Timing", cost: "Cost per contact",
  human_review: "Each offer approved by a person", rules: "Eligible when",
};
