//! Results as text for people.

use std::fmt::Write as _;

use openflux_core::{BusId, Network};
use openflux_io::balance;
use openflux_io::capacity::{self, BusCapacity, Capacities, Study};
use openflux_io::screening::{self, OutageRow, Screening};
use openflux_io::series::{self, Series};
use openflux_solver::{Diagnosis, PowerFlowError, PowerFlowSolution, Remedy};

pub fn summary(net: &Network, sol: &PowerFlowSolution, doc: &serde_json::Value) -> String {
    let s = &doc["summary"];
    let c = &sol.convergence;
    let mut out = String::new();
    out += &format!("case            {}\n", net.name);
    out += &format!("method          {}\n", sol.method.as_str());
    out += &format!(
        "status          converged in {} iteration(s), max mismatch {:.3e} pu\n",
        c.iterations, c.max_mismatch_pu
    );
    out += &format!("buses/branches  {} / {}\n", s["buses"], s["branches"]);
    out += &format!(
        "generation      {:.3} MW, {:.3} MVAr\n",
        s["generation_mw"].as_f64().unwrap_or(f64::NAN),
        s["generation_mvar"].as_f64().unwrap_or(f64::NAN)
    );
    out += &format!(
        "load            {:.3} MW, {:.3} MVAr\n",
        s["load_mw"].as_f64().unwrap_or(f64::NAN),
        s["load_mvar"].as_f64().unwrap_or(f64::NAN)
    );
    out += &format!(
        "branch losses   {:.3} MW, {:.3} MVAr\n",
        s["branch_losses_mw"].as_f64().unwrap_or(f64::NAN),
        s["branch_losses_mvar"].as_f64().unwrap_or(f64::NAN)
    );
    out += &format!(
        "voltage range   {:.4} .. {:.4} pu\n",
        s["vm_min_pu"].as_f64().unwrap_or(f64::NAN),
        s["vm_max_pu"].as_f64().unwrap_or(f64::NAN)
    );
    out += &format!("overloaded      {} branch(es)\n", s["overloaded_branches"]);
    // A few of each kind; a large network can have hundreds.
    const SHOWN: usize = 3;
    let mut kinds: Vec<(&str, usize)> = Vec::new();
    for n in &sol.notices {
        let at = kinds.iter().position(|k| k.0 == n.code).unwrap_or_else(|| {
            kinds.push((n.code, 0));
            kinds.len() - 1
        });
        kinds[at].1 += 1;
        if kinds[at].1 <= SHOWN {
            out += &format!("notice[{}]: {}\n", n.code, n.message);
        }
    }
    for (code, count) in kinds {
        if count > SHOWN {
            let more = count - SHOWN;
            out += &format!("notice[{code}]: {more} more; --format json lists them all\n");
        }
    }
    out
}

pub fn curve_summary(doc: &serde_json::Value) -> String {
    let s = &doc["summary"];
    let num = |v: &serde_json::Value| v.as_f64().unwrap_or(f64::NAN);
    let mut out = String::new();
    out += &format!("case            {}\n", doc["case"].as_str().unwrap_or(""));
    out += &format!("method          {}\n", doc["method"].as_str().unwrap_or(""));
    out += &format!(
        "direction       {}\n",
        doc["direction"].as_str().unwrap_or("")
    );
    out += &format!(
        "maximum loading lambda = {:.6} ({:.4} times the base load)\n",
        num(&s["lambda_max"]),
        1.0 + num(&s["lambda_max"])
    );
    out += &format!(
        "load            {:.3} MW base, {:.3} MW at the limit, margin {:.3} MW\n",
        num(&s["base_load_mw"]),
        num(&s["max_load_mw"]),
        num(&s["margin_mw"])
    );
    let critical = &s["critical_bus"];
    let bus = doc["buses"]
        .as_array()
        .and_then(|b| b.iter().find(|b| b["id"] == *critical));
    if let Some(b) = bus {
        out += &format!(
            "critical bus    {critical} ({:.4} pu base, {:.4} pu at the limit)\n",
            num(&b["vm_base_pu"]),
            num(&b["vm_nose_pu"])
        );
    }
    out += &format!(
        "curve           {} points, {} corrector iterations\n",
        doc["curve"].as_array().map_or(0, Vec::len),
        s["corrector_iterations"]
    );
    out += "note            generator reactive limits are not enforced along the curve\n";
    out
}

pub fn screening_summary(
    net: &Network,
    doc: &serde_json::Value,
    s: &Screening,
    top: usize,
) -> String {
    let t = &doc["summary"];
    let mut out = String::new();
    out += &format!("case            {}\n", net.name);
    out += &format!("method          {}\n", doc["method"].as_str().unwrap_or(""));
    out += &format!(
        "base case       {} overload(s), highest loading {}\n",
        s.base.overloads,
        percent(s.base.max_loading_percent)
    );
    out += &format!(
        "outages         {}: {} secure, {} with new or worse violations, {} cutting off load, {}{} without solution\n",
        t["outages"],
        t["secure"],
        t["with_new_violations"],
        t["with_lost_load"],
        match t["with_missing_generation"].as_u64() {
            None | Some(0) => String::new(),
            Some(n) => format!("{n} without enough generation, "),
        },
        t["without_solution"]
    );
    let worst: Vec<&OutageRow> = s
        .by_severity()
        .into_iter()
        .map(|i| &s.outages[i])
        .filter(|r| !r.secure)
        .take(top)
        .collect();
    if worst.is_empty() {
        return out;
    }
    let ends = |k: usize| screening::ends(net, k);
    let table: Vec<[String; 7]> = worst
        .iter()
        .map(|r| {
            let l = &r.limits;
            [
                screening::label(net, r),
                r.status.replace('_', " "),
                match l.max_loading_percent {
                    None if r.status != "converged" => String::new(),
                    loading => percent(loading),
                },
                l.max_loading_branch.map_or(String::new(), ends),
                if r.status == "converged" {
                    (r.new_overloads + r.worse_overloads).to_string()
                } else {
                    String::new()
                },
                l.vm_min_pu.map_or(String::new(), |v| {
                    format!("{v:.3} at {}", l.vm_min_bus.unwrap_or_default())
                }),
                [(r.lost_load_mw, "lost"), (r.missing_generation_mw, "short")]
                    .iter()
                    .filter(|(mw, _)| *mw != 0.0)
                    .map(|(mw, what)| format!("{mw:.1} MW {what}"))
                    .collect::<Vec<_>>()
                    .join(", "),
            ]
        })
        .collect();
    let head = [
        "outage",
        "status",
        "max loading",
        "on branch",
        "new or worse overloads",
        "lowest voltage",
        "supply",
    ]
    .map(String::from);
    out + &aligned(&head, &table)
}

pub fn capacity_summary(net: &Network, study: &Study, c: &Capacities, top: usize) -> String {
    let mut out = format!("case            {}\n", net.name);
    let direction = study.direction.as_str();
    let outages = match (c.outages.len(), c.unsolved.len()) {
        (0, _) => String::new(),
        (n, 0) => format!(", with everything in service and after {n} outages"),
        (n, k) => {
            format!(", with everything in service and after {n} outages ({k} without a solution)")
        }
    };
    out += &format!("connecting      {direction} at one bus at a time{outages}\n");
    let mut order: Vec<&BusCapacity> = c.buses.iter().collect();
    order.sort_by(|a, b| a.max_mw.total_cmp(&b.max_mw));
    let limited = order.iter().filter(|r| r.limit.is_some()).count();
    out += &format!(
        "buses           {}: {} with a limit, {} without one up to {:.1} MW\n",
        order.len(),
        limited,
        order.len() - limited,
        c.max_mw
    );
    if let (Some(low), Some(high)) = (order.first(), order.last()) {
        let middle = order[order.len() / 2];
        out += &format!(
            "room            {:.1} to {:.1} MW, median {:.1} MW\n",
            low.max_mw, high.max_mw, middle.max_mw
        );
    }
    let table: Vec<[String; 4]> = order
        .iter()
        .take(top)
        .map(|r| {
            [
                r.bus.to_string(),
                format!("{:.1} MW", r.max_mw),
                capacity::limit_text(net, r),
                capacity::outage_text(net, c, r),
            ]
        })
        .collect();
    let head = ["bus", "room", "limited by", "after the outage of"].map(String::from);
    out + &aligned(&head, &table)
}

/// A table in columns that line up, with an empty line before it.
pub fn aligned<const N: usize>(head: &[String; N], rows: &[[String; N]]) -> String {
    let all = || std::iter::once(head).chain(rows);
    let width = |c: usize| all().map(|r| r[c].chars().count()).max().unwrap_or(0);
    let widths: Vec<usize> = (0..N).map(width).collect();
    let mut out = String::from("\n");
    for r in all() {
        let line: Vec<String> = r
            .iter()
            .zip(&widths)
            .map(|(cell, w)| format!("{cell:<w$}"))
            .collect();
        out += line.join("  ").trim_end();
        out.push('\n');
    }
    out
}

pub fn series_summary(net: &Network, doc: &serde_json::Value, s: &Series, top: usize) -> String {
    let t = &doc["summary"];
    let num = |k: &str| t[k].as_f64().unwrap_or(f64::NAN);
    let mut out = format!("case            {}\n", net.name);
    let label = |r: Option<&series::StepRow>| r.map_or(String::new(), |r| r.time.clone());
    out += &format!(
        "steps           {} ({} to {})\n",
        t["steps"],
        label(s.steps.first()),
        label(s.steps.last())
    );
    out += &format!(
        "load            {:.1} to {:.1} MW\n",
        num("load_min_mw"),
        num("load_max_mw")
    );
    // Not a number without load.
    let losses = num("losses_percent_of_load");
    if losses.is_finite() {
        out += &format!("branch losses   {losses:.2} % of the load\n");
    }
    out += &format!(
        "within limits   {} step(s); {} with overloads, {} with voltage violations, {} without solution\n",
        t["within_limits"],
        t["with_overloads"],
        t["with_voltage_violations"],
        t["without_solution"]
    );
    let ends = |k: usize| screening::ends(net, k);
    let worst: Vec<[String; 7]> = s
        .by_severity()
        .into_iter()
        .map(|i| &s.steps[i])
        .filter(|r| !r.within_limits())
        .take(top)
        .map(|r| {
            let l = &r.limits;
            let highest = match (l.max_loading_percent, l.max_loading_branch) {
                (Some(p), Some(k)) => format!("{p:.1} % on {}", ends(k)),
                _ => String::new(),
            };
            let voltages = match (l.vm_min_pu, l.vm_max_pu) {
                (Some(low), Some(high)) => format!("{low:.3} to {high:.3} pu"),
                _ => String::new(),
            };
            let outside = l
                .voltage_violations
                .map_or(String::new(), |n| n.to_string());
            [
                format!("{} ({})", r.time, r.step),
                r.status.replace('_', " "),
                format!("{:.1} MW", r.load_mw),
                highest,
                l.overloads.to_string(),
                outside,
                voltages,
            ]
        })
        .collect();
    if !worst.is_empty() {
        let head = [
            "worst steps",
            "status",
            "load",
            "highest loading",
            "overloads",
            "buses outside limits",
            "voltages",
        ];
        out += &aligned(&head.map(String::from), &worst);
    }
    let mut loaded: Vec<_> = s
        .branches
        .iter()
        .filter_map(|b| Some((b, b.max_loading_percent?, b.max_loading_step?)))
        .collect();
    loaded.sort_by(|a, b| b.1.total_cmp(&a.1));
    let loaded: Vec<[String; 4]> = loaded
        .into_iter()
        .take(top)
        .map(|(b, loading, step)| {
            // Steps count from 1 in the profile; a series here always starts there.
            let time = &s.steps[step - 1].time;
            [
                format!("{} ({})", ends(b.index), b.index),
                format!("{loading:.1} %"),
                format!("{time} ({step})"),
                b.steps_overloaded.to_string(),
            ]
        })
        .collect();
    if !loaded.is_empty() {
        let head = [
            "most loaded branches",
            "highest loading",
            "at step",
            "steps overloaded",
        ];
        out += &aligned(&head.map(String::from), &loaded);
    }
    out
}

pub fn percent(v: Option<f64>) -> String {
    v.map_or(String::from("no ratings"), |v| format!("{v:.1} %"))
}

/// Why there is no result, with a hint where one helps.
pub fn failure(net: &Network, err: &PowerFlowError) -> String {
    let mut out = String::new();
    if let PowerFlowError::InvalidNetwork { errors } = err {
        for e in errors {
            out += &format!("{e}\n");
        }
    }
    out += &format!("error: {err}\n");
    let unsolved = matches!(
        err,
        PowerFlowError::NotConverged { .. } | PowerFlowError::Diverged { .. }
    );
    let (generation, load) = balance::set_points_mw(net);
    if unsolved && (generation - load).abs() > 0.1 * load.abs() {
        out += &format!(
            "hint: the generators' set points add up to {generation:.0} MW for a load of {load:.0} MW, \
             and the slack bus has to make up the difference; `openflux balance` shares it over \
             all generators\n"
        );
    }
    let limits = matches!(
        err,
        PowerFlowError::NoneWithinReactiveLimits { .. }
            | PowerFlowError::ReactiveLimitsInfeasible { .. }
    );
    if limits {
        out += "hint: it converges without --enforce-q-limits; `openflux diagnose` with that option names \
                the generators that are beyond their limits\n";
    }
    if unsolved {
        out += "hint: `openflux diagnose` looks for the reason\n";
    }
    out
}

/// What a diagnosis found, one paragraph each.
pub fn diagnosis(found: &Diagnosis) -> String {
    let err = match &found.result {
        Ok(sol) => {
            let n = sol.convergence.iterations;
            return format!("ok: the power flow converges in {n} iterations\n");
        }
        Err(e) => e,
    };
    let mut out = format!("{err}\n");
    if found.findings.is_empty() {
        out += "\nNo reason found.\n";
    }
    for f in &found.findings {
        let _ = write!(
            out,
            "\n{}[{}]: {}\n",
            f.certainty.as_str(),
            f.code,
            f.message
        );
        out += match f.remedy {
            Some(Remedy::Balance) => "  try: openflux balance\n",
            Some(Remedy::IgnoreReactiveLimits) => "  try: without --enforce-q-limits\n",
            Some(Remedy::Start) => "  the voltages of the solution are in --format json\n",
            None => "",
        };
    }
    out
}

/// A table of factors, row-major with a row per branch, as CSV. Branches are
/// numbered from 1 in the order of the case; a factor that does not exist is empty.
pub fn factors_csv(net: &Network, columns: &[u64], table: &[f64]) -> String {
    let mut text = String::from("branch,from,to");
    for column in columns {
        let _ = write!(text, ",{column}");
    }
    text.push('\n');
    for (k, branch) in net.branches().iter().enumerate() {
        let number = |bus: BusId| net.buses()[bus.index()].external_id;
        let _ = write!(
            text,
            "{},{},{}",
            k + 1,
            number(branch.from),
            number(branch.to)
        );
        for value in &table[k * columns.len()..][..columns.len()] {
            if value.is_nan() {
                text.push(',');
            } else {
                // Adding zero turns -0 into 0.
                let _ = write!(text, ",{}", value + 0.0);
            }
        }
        text.push('\n');
    }
    text
}
