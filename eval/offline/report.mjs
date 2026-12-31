// Consume the same test events as the console. Do not persist stdout, error
// objects, paths, tool arguments, model responses or fixture data.
export default async function* report(events) {
  const rows = []
  for await (const { type, data } of events) {
    if (!["test:pass", "test:fail"].includes(type) || data.details?.type === "suite") continue
    const group = data.name.startsWith("Scenario / ") ? "Offline scenarios" :
      data.name.startsWith("Control / ") ? "Fault detection" : "Unit and integration"
    const result = data.skip || data.todo ? "Skipped" : type === "test:pass" ? "Passed" : "Failed"
    const name = data.name.replace(/^(Scenario|Control) \/ /, "").replaceAll("|", "\\|").replaceAll("\n", " ")
    rows.push({ group, result, name, ms: Math.round(data.details.duration_ms) })
  }

  yield `# Plugin test report\n\n${new Date().toISOString()} · Node ${process.version}\n\n`
  yield "Offline scenarios use OpenCode with scripted responses. A passing fault check detected exactly the intended error. These counts do not measure live model accuracy.\n\n"
  const groups = ["Offline scenarios", "Fault detection", "Unit and integration"]
  yield "| Group | Total | Passed | Failed | Skipped |\n|---|---:|---:|---:|---:|\n"
  for (const group of [...groups, "All"]) {
    const tests = rows.filter(row => group === "All" || row.group === group)
    const counts = ["Passed", "Failed", "Skipped"].map(status => tests.filter(row => row.result === status).length)
    yield `| ${group} | ${tests.length} | ${counts.join(" | ")} |\n`
  }
  for (const group of groups) {
    yield `\n## ${group}\n\n| Result | Test | ms |\n|---|---|---:|\n`
    for (const row of rows.filter(row => row.group === group)) {
      yield `| ${row.result} | ${row.name} | ${row.ms} |\n`
    }
  }
}
