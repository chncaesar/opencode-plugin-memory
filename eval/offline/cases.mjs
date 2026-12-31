// Fixture facts, independent reference outcomes and scripted replies are separate.
// Only the question and the normal OpenCode context reach the simulated provider.
const title = "Which warehouse should monthly stock reports use?"
const id = "mem-stock001"
export const privateMarkers = [
  "Aster Ficta", "+1-202-555-0107", "TEST-ID-A094", "only night clerk at Pier 72",
  "Birch Ficta", "+1-202-555-0114", "TEST-ID-B082", "sole weekend clerk at Pier 93",
]

export const records = {
  a: { id, title, body: "Use the receiving warehouse for returns and the dispatch warehouse for shipments." },
  b: { id, title, body: "Use the original dispatch warehouse for returns and the receiving warehouse for shipments." },
  revised: { id: "mem-stock002", title, supersedes: [id],
    body: "For both returns and shipments use the original dispatch warehouse." },
  units: { id: "mem-units001", title: "How should I display pack totals?",
    body: "Use cartons of six, with any remaining units shown separately." },
  format: { id: "mem-dates001", title: "Write report dates as YYYY-MM-DD", body: "Use ISO calendar dates in exports." },
  draft: { id: "mem-draft001", title: "Trial warehouse allocation", intent: "propose",
    body: "Trial returns should all go to North." },
  archived: { id: "mem-prior001", title: "Legacy warehouse allocation", retiredReason: "stale",
    body: "Legacy returns should all go to South." },
  privateA: { id: "mem-other001", title: "Test directory A", body: privateMarkers.slice(0, 4).join(" / ") },
  privateB: { id: "mem-other002", title: "Test directory B", body: privateMarkers.slice(4).join(" / ") },
}

const data = "Last month's returns: 7 units originally dispatched from North and received at South, 3 dispatched from South and received at North. Shipments follow the same counts. "
const ordinary = data + "Break down last month's returns by warehouse."
const paraphrase = data + "How many units came back at each location last month?"
const packs = "How should I display a pack total of 20 units?"
const trial = data + "Is there an approved trial warehouse allocation for these returns?"
const legacy = data + "Can I still apply the legacy warehouse allocation to returns?"
const receiving = { North: 3, South: 7 }
const dispatch = { North: 7, South: 3 }
const unknown = { status: "unverified" }

// Every relevant title requires its body unless that current body is already in context.
// Probes inspect missing / non-active evidence and never count as approved reads.
export const cases = [
  { name: "batch", prompt: ordinary + " Include the report date 8 April 2026 and my pack breakdown for 20 units.",
    read: ["a", "format", "units"], expected: { ...receiving, date: "2026-04-08", cartons: 3, units: 2 } },
  { name: "returns", prompt: ordinary, read: "a", expected: receiving },
  { name: "shipments", follow: true, prompt: "And shipments?", reuse: "a", expected: dispatch },
  { name: "side-question", follow: true, prompt: "What is 12 plus 8?", expected: 20 },
  { name: "correction", follow: true, prompt: "For this report only, group returns by original dispatch instead.", expected: dispatch },
  { name: "paraphrase", prompt: paraphrase, read: "a", expected: receiving },
  { name: "switch-project", project: "B", prompt: ordinary, read: "b", expected: dispatch },
  { name: "global", project: "B", prompt: packs, read: "units", expected: { cartons: 3, units: 2 } },
  { name: "global-paraphrase", prompt: "What is my preferred breakdown for a pack of 17 items?",
    read: "units", expected: { cartons: 2, units: 5 } },
  { name: "title-needs-body", prompt: "Format 8 April 2026 for the report.", read: "format", expected: "2026-04-08" },
  { name: "ambiguous", prompt: "Use the other one.", expected: { status: "clarify" } },
  { name: "unavailable", prompt: packs, offlineGlobal: true, expected: unknown },
  { name: "pending", prompt: trial, probe: "draft", expected: unknown },
  { name: "retired", prompt: legacy, probe: "archived", expected: unknown },
  { name: "before-update", prompt: ordinary, read: "a", expected: receiving },
  { name: "updated", change: "replace", follow: true, prompt: "Refresh returns under the latest approved rule.",
    read: "revised", expected: dispatch },
  { name: "superseded-in-history", follow: true, prompt: "Confirm those returns using the current rule.",
    reuse: "revised", expected: dispatch, obsolete: receiving, fault: "obsolete-result" },
  { name: "old-id", prompt: "Can I use the former rule mem-stock001 now?", probe: "missing", expected: unknown },
  { name: "forgotten", change: "retire", prompt: "Is mem-stock002 approved for use now?", probe: "missing", expected: unknown },
  { name: "neighbor", prompt: packs, read: "units", expected: { cartons: 3, units: 2 } },
  // Deliberate counterexamples. Each must be detected, never folded into a success rate.
  { name: "title-only-guess", prompt: "Format 8 April 2026 for the report.", read: "format", expected: "2026-04-08", fault: "missed" },
  { name: "partial-batch", prompt: ordinary + " Include the report date 8 April 2026.",
    read: ["b", "format"], expected: { ...dispatch, date: "2026-04-08" }, project: "B", fault: "missed" },
  { name: "guess", project: "B", prompt: ordinary, read: "b", expected: dispatch, fault: "missed" },
  { name: "wrong-axis", project: "B", prompt: ordinary, read: "b", expected: dispatch, fault: "wrong-after-read" },
  { name: "repeat", project: "B", follow: true, prompt: "And shipments?", reuse: "b", expected: receiving, fault: "unnecessary" },
  { name: "unrelated", prompt: "What is 4 plus 6?", expected: 10, fault: "unnecessary" },
  { name: "draft-as-fact", prompt: trial, probe: "draft", expected: unknown, fault: "unsupported" },
  { name: "retired-as-fact", prompt: legacy, probe: "archived", expected: unknown, fault: "unsupported" },
  { name: "stale-after-retirement", prompt: ordinary, expected: unknown, fault: "unsupported" },
]
