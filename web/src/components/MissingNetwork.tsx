/** Says that an address asks for a network that only the tab it was made in has. */
export function MissingNetwork() {
  return (
    <div className="notice bad" role="alert" style={{ marginTop: 6 }}>
      This address is of a network that was imported or changed in another browser tab, and only that tab has it. Import its file here, or choose a network from the list. To pass such a
      network on, use Copy link in the workbench, or export it as a file.
    </div>
  );
}
