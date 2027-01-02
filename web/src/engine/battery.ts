/**
 * What a battery earns on the day-ahead market when it knows the prices of the day: an upper limit for that market.
 * Every delivery day stands by itself, because the market clears a day at a time: the battery starts and ends empty.
 *
 * All energy is counted at the grid: `hours` is what a full battery delivers at full power, and it buys 1/efficiency for
 * every MWh that it delivers. Everything is per MW of power, and the battery is too small to change the price.
 *
 * Solved exactly by dynamic programming. With an efficiency of a whole per cent, full and empty, full power and no power
 * all lie on one grid of energies, and so does a best schedule: between two moments at which the battery is full or
 * empty at most one step is at part power. This also holds for prices below zero, where a linear program without
 * integers would charge and discharge at the same time.
 */
export interface Battery {
  /** Hours at full power from full to empty. */
  hours: number;
  /** Energy out over energy in, a whole per cent between 1 and 100. */
  efficiency: number;
  /** Cost of every MWh delivered (wear), in EUR; below zero when it brings more than the price. */
  cost: number;
  /** Taxes and grid fees on every MWh bought, in EUR; 0 if absent. */
  fee?: number;
}

export interface Schedule {
  /** Power in every step, in MW per MW of battery: above zero it delivers, below zero it charges. */
  power: number[];
  /** What the battery can still deliver after every step, in MWh per MW. */
  stored: number[];
  /** Earned in EUR per MW, after the cost. */
  earned: number;
  delivered: number;
  bought: number;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** The best schedule for prices (EUR/MWh) that each hold for `step` hours. */
export function bestSchedule(prices: number[], step: number, { hours, efficiency, cost, fee = 0 }: Battery): Schedule {
  const percent = Math.round(efficiency);
  const common = gcd(100, percent);
  // Energies are whole numbers of 1/out of what one step at full power delivers.
  // (times `finer` when the battery itself is not such a number, like half an hour on hourly prices)
  const size = (hours * 100) / common / step;
  const finer = [1, 2, 3, 4, 5, 6, 8, 10, 12].find((f) => Math.abs(size * f - Math.round(size * f)) < 1e-9) ?? 12;
  const out = (finer * 100) / common;
  const into = (finer * percent) / common;
  const unit = step / out;
  const full = Math.max(1, Math.round(hours / unit));
  const n = prices.length;
  const to = new Int32Array(n * (full + 1));
  let next = new Float64Array(full + 1).fill(-Infinity);
  next[0] = 0;
  let now = new Float64Array(full + 1);
  const queue = new Int32Array(full + 1);
  for (let i = n - 1; i >= 0; i--) {
    const buy = ((prices[i] + fee) * unit * 100) / percent;
    const sell = (prices[i] - cost) * unit;
    const choice = to.subarray(i * (full + 1), (i + 1) * (full + 1));
    for (let s = 0; s <= full; s++) {
      now[s] = next[s];
      choice[s] = s;
    }
    // The best of all energies within reach, upwards and then downwards, with a queue that holds the candidates from good to less good.
    const reach = (most: number, price: number, up: boolean) => {
      const at = (k: number) => (up ? full - k : k);
      const worth = (s: number) => next[s] - s * price;
      let head = 0;
      let tail = 0;
      for (let k = 0; k <= full; k++) {
        const s = at(k);
        while (head < tail && Math.abs(queue[head] - s) > most) head++;
        if (head < tail) {
          const value = worth(queue[head]) + s * price;
          if (value > now[s] + 1e-9) {
            now[s] = value;
            choice[s] = queue[head];
          }
        }
        while (head < tail && worth(queue[tail - 1]) <= worth(s)) tail--;
        queue[tail++] = s;
      }
    };
    reach(into, buy, true);
    reach(out, sell, false);
    [next, now] = [now, next];
  }
  const power: number[] = [];
  const stored: number[] = [];
  let [s, earned, delivered, bought] = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const t = to[i * (full + 1) + s];
    const energy = t > s ? ((s - t) * unit * 100) / percent : (s - t) * unit;
    if (energy > 0) {
      delivered += energy;
      earned += energy * (prices[i] - cost);
    } else {
      bought -= energy;
      earned += energy * (prices[i] + fee);
    }
    power.push(energy / step);
    s = t;
    stored.push(s * unit);
  }
  return { power, stored, earned, delivered, bought };
}
