/** Bus numbers of a branch, with the names of the buses below them if they have any. */
export function Ends({ short, names }: { short: string; names: string | null }) {
  if (!names) return short;
  return (
    <>
      {short} <span className="ends-names">{names}</span>
    </>
  );
}
