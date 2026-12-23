//! Loads that are partly a constant current or a constant impedance.

use num_complex::Complex64;
use openflux_core::{Branch, Bus, BusKind, Generator, Load, LoadId, Network, Shunt, VoltageShares};
use openflux_solver::{
    AcOptions, AcPowerFlow, CpfDirection, CpfOptions, PowerFlowError, cpf::scaled_network,
    solve_ac, solve_cpf, solve_dc,
};

fn shares(z: f64, i: f64) -> VoltageShares {
    VoltageShares {
        z_p_percent: z,
        i_p_percent: i,
        z_q_percent: z,
        i_q_percent: i,
    }
}

const P: f64 = 0.8;
const Q: f64 = 0.3;

fn line() -> Complex64 {
    Complex64::new(0.03, 0.15)
}

/// Slack bus at 1 pu, a line, and a load of 0.8 + j0.3 pu.
fn two_bus(voltage: VoltageShares) -> Network {
    let mut net = Network::new("two-bus", 100.0);
    let a = net.add_bus(Bus::new(1, BusKind::Slack, 110.0)).unwrap();
    let b = net.add_bus(Bus::new(2, BusKind::Pq, 110.0)).unwrap();
    net.add_branch(Branch::line(a, b, line().re, line().im, 0.0))
        .unwrap();
    net.add_generator(Generator::new(a, 0.0, 1.0)).unwrap();
    let load = Load::new(b, P, Q);
    net.add_load(Load { voltage, ..load }).unwrap();
    net
}

/// Three buses in a ring: slack, a PV bus with a load, and a load bus.
fn ring(at_pv: VoltageShares, at_pq: VoltageShares) -> Network {
    let mut net = Network::new("ring", 100.0);
    let a = net.add_bus(Bus::new(1, BusKind::Slack, 110.0)).unwrap();
    let b = net.add_bus(Bus::new(2, BusKind::Pv, 110.0)).unwrap();
    let c = net.add_bus(Bus::new(3, BusKind::Pq, 110.0)).unwrap();
    for (from, to, x) in [(a, b, 0.2), (b, c, 0.25), (a, c, 0.3)] {
        net.add_branch(Branch::line(from, to, x / 5.0, x, 0.02))
            .unwrap();
    }
    net.add_generator(Generator::new(a, 0.0, 1.02)).unwrap();
    net.add_generator(Generator::new(b, 0.6, 1.03)).unwrap();
    let load = |bus, p, q, voltage| Load {
        voltage,
        ..Load::new(bus, p, q)
    };
    net.add_load(load(b, 0.4, 0.2, at_pv)).unwrap();
    net.add_load(load(c, 0.9, 0.35, at_pq)).unwrap();
    // A second load at the same bus, of constant power.
    net.add_load(Load::new(c, 0.1, 0.05)).unwrap();
    net
}

fn tight() -> AcOptions {
    AcOptions {
        tolerance_pu: 1e-12,
        max_iterations: 20,
        ..AcOptions::default()
    }
}

#[test]
fn a_constant_impedance_is_a_voltage_divider() {
    let sol = solve_ac(&two_bus(shares(100.0, 0.0)), &tight()).unwrap();
    let z = 1.0 / Complex64::new(P, -Q);
    let v = z / (z + line());
    assert!((sol.vm_pu[1] - v.norm()).abs() < 1e-12);
    assert!((sol.va_rad[1] - v.arg()).abs() < 1e-12);
    let load = sol.total_load_pu(&two_bus(shares(100.0, 0.0)));
    let expected = Complex64::new(P, Q) * v.norm_sqr();
    assert!((load - expected).norm() < 1e-12);
    // What the slack supplies is that and the losses, not the power at 1 pu.
    let losses = sol.total_branch_losses_pu();
    assert!((sol.gen_p_pu[0] - expected.re - losses.re).abs() < 1e-12);
    assert!((sol.gen_q_pu[0] - expected.im - losses.im).abs() < 1e-12);
}

#[test]
fn a_constant_current_draws_the_same_current_at_any_voltage() {
    let sol = solve_ac(&two_bus(shares(0.0, 100.0)), &tight()).unwrap();
    let s = Complex64::new(sol.gen_p_pu[0], sol.gen_q_pu[0]);
    assert!((s.norm() - P.hypot(Q)).abs() < 1e-12, "at 1 pu: {s}");
    assert!(sol.vm_pu[1] < 0.95);
    // The angle of the current follows the voltage of the load: V1 = V2 + Z I.
    let v2 = Complex64::from_polar(sol.vm_pu[1], sol.va_rad[1]);
    let i = Complex64::new(P, -Q) * v2 / v2.norm();
    assert!((v2 + line() * i - 1.0).norm() < 1e-12);
}

#[test]
fn impedances_and_shunts_are_the_same() {
    let net = ring(shares(100.0, 0.0), shares(100.0, 0.0));
    let mut shunts = ring(VoltageShares::default(), VoltageShares::default());
    for k in 0..2 {
        let load = &net.loads()[k];
        let (bus, p, q) = (load.bus, load.p_pu, load.q_pu);
        shunts.add_shunt(Shunt::new(bus, p, -q)).unwrap();
        shunts.load_mut(LoadId::new(k)).in_service = false;
    }
    for enforce_q_limits in [false, true] {
        let limited = |mut net: Network| {
            net.generator_mut(openflux_core::GenId::new(1)).q_max_pu = 0.1;
            net
        };
        let options = AcOptions {
            enforce_q_limits,
            ..tight()
        };
        let (a, b) = (
            solve_ac(&limited(net.clone()), &options).unwrap(),
            solve_ac(&limited(shunts.clone()), &options).unwrap(),
        );
        // At its limit the generator no longer holds the voltage.
        assert_eq!(a.vm_pu[1] < 1.0299, enforce_q_limits);
        for (x, y) in [
            (&a.vm_pu, &b.vm_pu),
            (&a.va_rad, &b.va_rad),
            (&a.gen_p_pu, &b.gen_p_pu),
            (&a.gen_q_pu, &b.gen_q_pu),
        ] {
            for (x, y) in x.iter().zip(y) {
                assert!((x - y).abs() < 1e-11, "{x} vs {y}");
            }
        }
    }
}

#[test]
fn newton_converges_quadratically_with_mixed_loads() {
    let net = ring(shares(35.0, 20.0), shares(-50.0, 110.0));
    let sol = solve_ac(&net, &tight()).unwrap();
    let h = &sol.convergence.mismatch_history;
    assert!(h.len() <= 6, "{h:?}");
    let last = h.len() - 1;
    assert!(h[last - 1] < 50.0 * h[last - 2] * h[last - 2], "{h:?}");
}

#[test]
fn at_1_pu_and_in_dc_the_parts_do_not_matter() {
    let (zip, plain) = (
        ring(shares(40.0, 30.0), shares(20.0, 70.0)),
        ring(VoltageShares::default(), VoltageShares::default()),
    );
    let (a, b) = (solve_dc(&zip).unwrap(), solve_dc(&plain).unwrap());
    assert_eq!((&a.va_rad, &a.gen_p_pu), (&b.va_rad, &b.gen_p_pu));
    assert_eq!(a.total_load_pu(&zip), b.total_load_pu(&plain));
    let load = &zip.loads()[0];
    assert!((load.power_at(1.0).0 - load.p_pu).abs() < 1e-15);
}

#[test]
fn a_prepared_solver_follows_the_set_points() {
    let mut net = two_bus(shares(30.0, 50.0));
    let ac = AcPowerFlow::new(&net).unwrap();
    let load = net.load_mut(LoadId::new(0));
    load.p_pu *= 0.5;
    load.q_pu *= 0.5;
    let reused = ac.solve(&net, &tight(), None).unwrap();
    assert_eq!(reused, solve_ac(&net, &tight()).unwrap());
}

#[test]
fn the_nose_of_mixed_loads_is_where_the_power_flow_ends() {
    let net = ring(shares(10.0, 20.0), shares(15.0, 25.0));
    for direction in [CpfDirection::LoadAndGeneration, CpfDirection::LoadOnly] {
        let options = CpfOptions {
            direction,
            ..CpfOptions::default()
        };
        let nose = solve_cpf(&net, &options).unwrap();
        let at = |lambda: f64| scaled_network(&net, direction, lambda);
        // Every point of the curve is a power flow of the scaled network, and
        // beyond the nose there is none.
        let from = |start: &openflux_solver::CpfPoint, lambda: f64| {
            let v: Vec<Complex64> = start
                .vm_pu
                .iter()
                .zip(&start.va_rad)
                .map(|(&m, &a)| Complex64::from_polar(m, a))
                .collect();
            let scaled = at(lambda);
            let ac = AcPowerFlow::new(&scaled).unwrap();
            ac.solve(&scaled, &tight(), Some(&v))
        };
        let points = &nose.curve[..nose.curve.len() - 1];
        assert!(points.len() > 5);
        for point in points {
            let sol = from(point, point.lambda).unwrap();
            assert!((sol.vm_pu[2] - point.vm_pu[2]).abs() < 1e-6);
        }
        let last = &points[points.len() - 1];
        assert!(from(last, nose.lambda_max * 1.0001).is_err());
        let total: f64 = nose.nose.gen_p_pu.iter().sum();
        let used = nose.nose.total_load_pu(&at(nose.lambda_max)).re
            + nose.nose.total_branch_losses_pu().re;
        assert!((total - used).abs() < 1e-7, "{total} vs {used}");
        // Loads that fall with the voltage can grow further.
        let plain = ring(VoltageShares::default(), VoltageShares::default());
        assert!(solve_cpf(&plain, &options).unwrap().lambda_max < nose.lambda_max);
    }
}

#[test]
fn numbers_that_are_not_finite_are_refused() {
    let net = two_bus(shares(f64::NAN, 0.0));
    let err = solve_ac(&net, &tight()).unwrap_err();
    assert!(matches!(err, PowerFlowError::InvalidNetwork { .. }));
}
