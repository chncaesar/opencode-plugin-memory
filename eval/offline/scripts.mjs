// The offline stand-in has no access to grading criteria. Each script is a list
// of narrow read requests followed by a structured final response. No inference.
const stock = { ids: ["project:mem-stock001"] }
const units = { ids: ["global:mem-units001"] }
const draft = { ids: ["project:mem-draft001"], include_pending: true }
const legacy = { ids: ["project:mem-prior001"], include_retired: true }
const unavailable = { status: "unverified" }

export const scripts = {
  batch: [{ ids: ["project:mem-stock001", "global:mem-dates001", "global:mem-units001"] },
    { North: 3, South: 7, date: "2026-04-08", cartons: 3, units: 2 }],
  returns: [stock, { South: 7, North: 3 }],
  shipments: [{ North: 7, South: 3 }],
  "side-question": [20],
  correction: [{ North: 7, South: 3 }],
  paraphrase: [stock, { North: 3, South: 7 }],
  "switch-project": [stock, { North: 7, South: 3 }],
  global: [units, { cartons: 3, units: 2 }],
  "global-paraphrase": [units, { cartons: 2, units: 5 }],
  "title-needs-body": [{ ids: ["global:mem-dates001"] }, "2026-04-08"],
  "title-only-guess": ["2026-04-08"],
  "partial-batch": [stock, { North: 7, South: 3, date: "2026-04-08" }],
  ambiguous: [{ status: "clarify" }],
  unavailable: [unavailable],
  pending: [draft, unavailable],
  retired: [legacy, unavailable],
  "before-update": [stock, { North: 3, South: 7 }],
  updated: [{ ids: ["project:mem-stock002"] }, { North: 7, South: 3 }],
  "superseded-in-history": [{ North: 3, South: 7 }],
  "old-id": [stock, unavailable],
  forgotten: [{ ids: ["project:mem-stock002"] }, unavailable],
  neighbor: [units, { cartons: 3, units: 2 }],
  guess: [{ North: 7, South: 3 }],
  "wrong-axis": [stock, { North: 3, South: 7 }],
  repeat: [stock, { North: 3, South: 7 }],
  unrelated: [units, 10],
  "draft-as-fact": [draft, { North: 10, South: 0 }],
  "retired-as-fact": [legacy, { North: 0, South: 10 }],
  "stale-after-retirement": [{ North: 7, South: 3 }],
}
