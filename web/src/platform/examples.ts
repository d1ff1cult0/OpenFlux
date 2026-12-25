/**
 * How the examples read a CSV of the API. The name is needed: Cloudflare, in front of openflux.eu, refuses the
 * default one of Python's urllib, which pandas uses.
 */
export const READ_CSV = `def read(url):
    return pd.read_csv(url, comment="#", index_col="timestamp_utc", parse_dates=True,
                       storage_options={"User-Agent": "pandas"})`;
