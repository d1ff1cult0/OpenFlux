/** What an imported file holds and the network leaves out or approximates. */
export function ImportNotes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <details className="notice warn" style={{ marginTop: 6 }}>
      <summary>
        The file holds more than OpenFlux can represent ({notes.length} {notes.length === 1 ? "note" : "notes"})
      </summary>
      <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </details>
  );
}
