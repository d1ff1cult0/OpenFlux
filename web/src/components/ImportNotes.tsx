/** What an imported file holds and the network leaves out or approximates; open if the file itself is not complete. */
export function ImportNotes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  // The engine writes this note first (crates/openflux-io/src/psse.rs).
  const cut = notes[0].startsWith("the file stops before");
  return (
    <details className="notice warn" style={{ marginTop: 6 }} open={cut}>
      <summary>
        {cut ? "The file may be cut off" : "The file holds more than OpenFlux can represent"} ({notes.length} {notes.length === 1 ? "note" : "notes"})
      </summary>
      <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </details>
  );
}
