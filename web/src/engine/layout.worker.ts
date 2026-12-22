// Must not import layout.ts, which starts this worker: the bundler would never finish.
import { computeLayout, type LayoutInput } from "./forceLayout";

self.onmessage = (e: MessageEvent<LayoutInput>) => self.postMessage(computeLayout(e.data));
