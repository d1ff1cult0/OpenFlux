/** openflux.network v0 (see spec/formats.md). Units: MW, MVAr, pu, degrees, kV. */
export interface BusDoc {
  id: number;
  name?: string;
  kind: "pq" | "pv" | "slack" | "isolated";
  base_kv: number;
  vm_pu?: number;
  va_deg?: number;
  vm_min_pu?: number | null;
  vm_max_pu?: number | null;
  /** 1 if absent. */
  area?: number;
  zone?: number;
}
export interface BranchDoc {
  from: number;
  to: number;
  /** One or two characters that tell parallel branches apart. */
  id?: string;
  kind?: "line" | "transformer";
  r_pu: number;
  x_pu: number;
  b_pu?: number;
  tap_ratio?: number;
  phase_shift_deg?: number;
  rate_a_mva?: number | null;
  /** Ratings for a limited time after an outage. */
  rate_b_mva?: number | null;
  rate_c_mva?: number | null;
  /** Loading above which it is overloaded, in percent of the rating; 100 if absent. */
  max_loading_percent?: number;
  in_service?: boolean;
}
export interface GenDoc {
  bus: number;
  id?: string;
  p_mw?: number;
  q_mvar?: number;
  vm_setpoint_pu?: number;
  q_min_mvar?: number | null;
  q_max_mvar?: number | null;
  p_min_mw?: number | null;
  p_max_mw?: number | null;
  in_service?: boolean;
}
export interface LoadDoc {
  bus: number;
  id?: string;
  p_mw: number;
  q_mvar?: number;
  /** Parts that are a constant impedance (z) or a constant current (i); the rest is constant power. */
  const_z_p_percent?: number;
  const_i_p_percent?: number;
  const_z_q_percent?: number;
  const_i_q_percent?: number;
  in_service?: boolean;
}
export interface ShuntDoc {
  bus: number;
  g_mw?: number;
  b_mvar?: number;
  in_service?: boolean;
}
export interface NetworkDoc {
  format: "openflux.network";
  version: 0;
  name?: string;
  base_mva: number;
  buses: BusDoc[];
  branches: BranchDoc[];
  generators: GenDoc[];
  loads: LoadDoc[];
  shunts: ShuntDoc[];
}

export interface PowerFlowRequest {
  network: NetworkDoc;
  method?: "ac" | "dc";
  options?: { tolerance_pu?: number; max_iterations?: number; flat_start?: boolean; enforce_q_limits?: boolean };
}

export interface BusResult {
  id: number;
  kind: string;
  vm_pu: number;
  va_deg: number;
  p_injection_mw: number;
  q_injection_mvar: number;
}
export interface BranchResult {
  index: number;
  from: number;
  to: number;
  in_service: boolean;
  p_from_mw: number;
  q_from_mvar: number;
  p_to_mw: number;
  q_to_mvar: number;
  p_loss_mw: number;
  q_loss_mvar: number;
  loading_percent: number | null;
}
export interface Reproducibility {
  engine: string;
  engine_version: string;
  request_format: string;
  method: string;
  options: { tolerance_pu: number; max_iterations: number; initialization: string; enforce_q_limits: boolean };
  network_hash: string;
}
export interface PowerFlowResult {
  format: "openflux.powerflow-result";
  version: 0;
  case?: string;
  method?: string;
  status: "converged" | "not_converged" | "diverged" | "invalid_network" | "singular_matrix" | "reactive_limits_infeasible" | "bad_request" | "error";
  convergence?: { iterations: number; max_mismatch_pu: number; tolerance_pu: number; mismatch_history_pu: number[] };
  summary?: {
    buses: number;
    branches: number;
    generation_mw: number;
    generation_mvar: number;
    load_mw: number;
    load_mvar: number;
    branch_losses_mw: number;
    branch_losses_mvar: number;
    vm_min_pu: number;
    vm_max_pu: number;
    overloaded_branches: number;
  };
  buses?: BusResult[];
  generators?: { index: number; bus: number; in_service: boolean; p_mw: number; q_mvar: number }[];
  branches?: BranchResult[];
  notices?: { code: string; message: string }[];
  validation?: { severity: string; code: string; message: string }[];
  error?: { message: string; [k: string]: unknown };
  reproducibility?: Reproducibility;
  wall_ms?: number;
}

/** 1-based positions taken out together: branches, or an object with generators. */
export type Outage = number[] | { name?: string; branches?: number[]; generators?: number[] };

export type Rating = "a" | "b" | "c";

export interface ScreeningRequest {
  network: NetworkDoc;
  method?: "ac" | "dc";
  /** Default: every in-service branch in turn. */
  outages?: Outage[];
  /** Loading in percent of the rating above which a branch counts as overloaded; default 100. */
  overload_percent?: number;
  /** The rating that applies after an outage; the base case has rating A, the default. */
  outage_rating?: Rating;
  options?: PowerFlowRequest["options"];
}

/** Loadings and voltages against the limits; null without a solution, voltages also for DC. */
export interface NetworkLimits {
  max_loading_percent: number | null;
  max_loading_branch: number | null;
  overloads: number;
  vm_min_pu: number | null;
  vm_min_bus: number | null;
  vm_max_pu: number | null;
  vm_max_bus: number | null;
  voltage_violations: number | null;
}

export interface OutageRow extends NetworkLimits {
  branches: number[];
  /** Only for outages with generators. */
  generators?: number[];
  /** What these generators produce in the base case. */
  lost_generation_mw?: number;
  status: PowerFlowResult["status"];
  iterations: number | null;
  /** Overloaded here and not in the base case. */
  new_overloads: number;
  /** Overloaded in the base case too, and clearly more so here. */
  worse_overloads: number;
  /** The branches of both, highest loading first. */
  affected_branches: number[];
  new_voltage_violations: number;
  islands: number;
  lost_buses: number[];
  lost_load_mw: number;
  /** What the remaining generators would have to produce beyond their limits. */
  missing_generation_mw: number;
  secure: boolean;
}

/** openflux.screening-result v0: N-1 or N-2 outages against the base case (see spec/formats.md). */
export interface ScreeningResult {
  format: "openflux.screening-result";
  version: 0;
  case?: string;
  method?: string;
  status: PowerFlowResult["status"];
  base?: NetworkLimits;
  summary?: { outages: number; secure: number; with_new_violations: number; with_lost_load: number; with_missing_generation: number; without_solution: number };
  outages?: OutageRow[];
  validation?: PowerFlowResult["validation"];
  error?: { message: string; [k: string]: unknown };
  reproducibility?: Reproducibility;
}

export interface CapacityRequest {
  network: NetworkDoc;
  /** Default "generation". */
  direction?: "generation" | "load";
  /** Numbers of the buses; default all. */
  buses?: number[];
  /** Default "none"; the limits must hold after each of these too. */
  outages?: "none" | "branches";
  /** The rating that applies after an outage; default "a". */
  outage_rating?: Rating;
  /** Largest power considered; default the load of the whole network. */
  max_mw?: number;
  options?: PowerFlowRequest["options"];
}

export interface CapacityRow {
  bus: number;
  /** The largest power without a new violation. */
  max_mw: number;
  /** What a little more violates; null if nothing does up to `max_considered_mw`. */
  limit: { kind: "loading"; branch: number } | { kind: "voltage"; bus: number; vm_pu: number } | { kind: "generation" } | { kind: "no_solution" } | null;
  /** The outage in which that happens, from 1; null with everything in service. */
  outage: number | null;
}

/** "openflux.capacity-result": how much can be connected at every bus. */
export interface CapacityResult {
  format: "openflux.capacity-result";
  version: 0;
  status: PowerFlowResult["status"];
  direction: "generation" | "load";
  max_considered_mw?: number;
  buses?: CapacityRow[];
  outages?: { branches: number[]; generators: number[] }[];
  outages_without_solution?: number[];
  validation?: PowerFlowResult["validation"];
  error?: { message: string; [k: string]: unknown };
  reproducibility?: Reproducibility;
}

export interface SeriesRequest {
  network: NetworkDoc;
  /** CSV with a line per step; columns in spec/formats.md. */
  profile: string;
  /** Default true: generators without a column share the change in load. */
  generation_follows_load?: boolean;
  /** From 1. */
  first_step?: number;
  steps?: number;
  options?: PowerFlowRequest["options"];
}

export interface SeriesStep extends NetworkLimits {
  step: number;
  time: string;
  status: PowerFlowResult["status"];
  iterations: number | null;
  load_mw: number;
  generation_mw: number | null;
  slack_mw: number | null;
  branch_losses_mw: number | null;
}
export interface SeriesBranch {
  index: number;
  from: number;
  to: number;
  max_loading_percent: number | null;
  max_loading_step: number | null;
  steps_overloaded: number;
}
export interface SeriesBus {
  id: number;
  vm_min_pu: number | null;
  vm_min_step: number | null;
  vm_max_pu: number | null;
  vm_max_step: number | null;
  steps_outside_limits: number;
}

/** openflux.series-result v0: a power flow for every step of a load profile (see spec/formats.md). */
export interface SeriesResult {
  format: "openflux.series-result";
  version: 0;
  case?: string;
  method?: string;
  status: "completed" | "invalid_network" | "bad_request";
  steps?: SeriesStep[];
  branches?: SeriesBranch[];
  buses?: SeriesBus[];
  validation?: PowerFlowResult["validation"];
  error?: { message: string; [k: string]: unknown };
  reproducibility?: Reproducibility;
}

export type LoadingDirection = "load_and_generation" | "load_only";

export interface ContinuationRequest {
  network: NetworkDoc;
  direction?: LoadingDirection;
  options?: { tolerance_pu?: number; max_iterations?: number; flat_start?: boolean };
}

/** openflux.continuation-result v0: maximum loading and PV curve (see spec/formats.md). */
/** `openflux.balance-result`: the network with set points that cover the load and the losses. */
export interface BalanceResult {
  format: "openflux.balance-result";
  version: 0;
  case?: string;
  method?: string;
  status: PowerFlowResult["status"] | "generation_limits";
  summary?: { generation_before_mw: number; generation_mw: number; load_mw: number; branch_losses_mw: number; power_flows: number };
  network?: NetworkDoc;
  reproducibility?: Reproducibility;
  error?: { message: string; details?: Record<string, unknown> };
}

/** One reason why a power flow has no solution (spec/power-flow.md section 6e). */
export interface Finding {
  code: string;
  certainty: "shown" | "suspected";
  message: string;
  buses: number[];
  /** 1-based positions. */
  branches: number[];
  remedy: "start" | "balance" | "ignore_reactive_limits" | null;
}

export interface Diagnosis {
  format: "openflux.diagnosis";
  version: 0;
  case?: string;
  status: PowerFlowResult["status"];
  findings?: Finding[];
  loading_factor?: number | null;
  /** The voltages of a solution that the power flow did not reach by itself. */
  start?: { id: number; vm_pu: number; va_deg: number }[] | null;
  reproducibility?: Reproducibility;
  error?: { message: string; details?: Record<string, unknown> };
}

export interface ContinuationResult {
  format: "openflux.continuation-result";
  version: 0;
  case?: string;
  method?: string;
  direction?: LoadingDirection;
  status: PowerFlowResult["status"] | "continuation_failed";
  summary?: {
    lambda_max: number;
    base_load_mw: number;
    max_load_mw: number;
    margin_mw: number;
    critical_bus: number | null;
    steps: number;
    corrector_iterations: number;
  };
  buses?: { id: number; kind: string; vm_base_pu: number; vm_nose_pu: number; nose_dvm: number }[];
  /** `vm_pu` is in the order of `buses`. */
  curve?: { lambda: number; load_mw: number; vm_pu: number[] }[];
  base?: PowerFlowResult;
  nose?: PowerFlowResult;
  validation?: { severity: string; code: string; message: string }[];
  error?: { message: string; [k: string]: unknown };
  reproducibility?: Omit<Reproducibility, "options"> & { options: Record<string, number | string> };
}

export interface CaseInfo {
  id: string;
  name: string;
  description: string | null;
  buses: number;
  branches: number;
  source: string;
  license: string;
  tags: string[];
}
