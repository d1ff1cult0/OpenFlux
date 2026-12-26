let loading: Promise<typeof import("./echarts").echarts> | null = null;

/** The chart library, loaded once. A page that will need it for certain calls this early. */
export function loadEcharts() {
  loading ??= import("./echarts").then(
    (m) => m.echarts,
    (e) => {
      // A failed download may work the next time.
      loading = null;
      throw e;
    },
  );
  return loading;
}
