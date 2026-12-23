# Load flow in MATLAB or Octave: Newton-Raphson and Gauss-Seidel

Short functions for the Y-bus, Newton-Raphson, Gauss-Seidel and the line flows, for your own
exercise or a MATPOWER case. No toolbox is needed. The code was run in GNU Octave 9.4, which is free, and uses only functions that
MATLAB has too. The files are in
[examples/matlab](https://github.com/d1ff1cult0/OpenFlux/tree/main/examples/matlab).

## The exercise as two tables

Everything is in per unit. $P$ and $Q$ are generation minus load, so a load is negative. The type is
that of MATPOWER: 1 for PQ, 2 for PV and 3 for the slack bus.

```matlab
%        number  type   P     Q     V
buses = [  1      3     0     0    1.04
           2      2    0.8    0    1.02
           3      1   -1.5  -0.6   1    ];

%        from  to    r     x
lines = [  1   2   0.02  0.08
           1   3   0.02  0.10
           2   3   0.01  0.05 ];
```

This is the network of [A 3-bus load flow problem, solved step by step](/learn/guides/three-bus-load-flow).
Lines can have three more columns: the charging $b$ of the whole line, the tap ratio at the first bus,
and the phase shift in degrees. Buses can have two more for a shunt, $G$ and $B$.

## The Y-bus

Save every function in a file with its name, here `ybus.m`.

```matlab
function Y = ybus(buses, lines)
% Admittance matrix, with the buses in the order of the rows of "buses".
%   buses: number, type, P, Q, V and if there are any shunts G, B
%   lines: from, to, r, x and if there are any b, tap ratio, phase shift in degrees
    lines(:, end+1:7) = 0;
    buses(:, end+1:7) = 0;
    Y = diag(complex(buses(:, 6), buses(:, 7)));
    for k = 1:size(lines, 1)
        f = find(buses(:, 1) == lines(k, 1));
        t = find(buses(:, 1) == lines(k, 2));
        y = 1 / complex(lines(k, 3), lines(k, 4));
        charging = 1i * lines(k, 5) / 2;
        tap = lines(k, 6);
        if tap == 0
            tap = 1;    % a line, or a transformer at its nominal ratio
        end
        tap = tap * exp(1i * lines(k, 7) * pi / 180);
        Y(f, f) = Y(f, f) + (y + charging) / abs(tap)^2;
        Y(t, t) = Y(t, t) + y + charging;
        Y(f, t) = Y(f, t) - y / conj(tap);
        Y(t, f) = Y(t, f) - y / tap;
    end
end
```

```matlab
Y = ybus(buses, lines)
```

```text
Y =

    4.8643 - 21.3801i   -2.9412 + 11.7647i   -1.9231 +  9.6154i
   -2.9412 + 11.7647i    6.7873 - 30.9955i   -3.8462 + 19.2308i
   -1.9231 +  9.6154i   -3.8462 + 19.2308i    5.7692 - 28.8462i
```

To see what every element is made of, use the [Y-bus calculator](/engineer/y-bus).

## Newton-Raphson

The unknowns are the angles at PV and PQ buses, and the voltages at PQ buses. The derivatives come from
$S = V \circ (Y V)^*$ and need no loops; [the lesson](/learn/power-flow-fundamentals/power-flow) derives
them.

```matlab
function V = newton_raphson(buses, lines)
% Newton-Raphson load flow in per unit; V has the complex voltages.
%   buses: number, type (1 = PQ, 2 = PV, 3 = slack), P, Q, V
    Y = ybus(buses, lines);
    S = complex(buses(:, 3), buses(:, 4));
    pq = find(buses(:, 2) == 1);
    pv = find(buses(:, 2) == 2);
    unknown = [pv; pq];                 % buses with an unknown angle
    magnitude = buses(:, 5);
    magnitude(pq) = 1;
    angles = zeros(size(magnitude));
    for iteration = 0:20
        V = magnitude .* exp(1i * angles);
        I = Y * V;
        missing = S - V .* conj(I);
        mismatch = [real(missing(unknown)); imag(missing(pq))];
        fprintf('iteration %d: largest mismatch %.1e pu\n', iteration, max(abs(mismatch)));
        if max(abs(mismatch)) < 1e-8
            return
        end
        by_angle = 1i * diag(V) * conj(diag(I) - Y * diag(V));
        by_magnitude = diag(V) * conj(Y * diag(V ./ abs(V))) + diag(conj(I) .* V ./ abs(V));
        J = [real(by_angle(unknown, unknown)), real(by_magnitude(unknown, pq));
             imag(by_angle(pq, unknown)),      imag(by_magnitude(pq, pq))];
        step = J \ mismatch;
        angles(unknown) = angles(unknown) + step(1:numel(unknown));
        magnitude(pq) = magnitude(pq) + step(numel(unknown)+1:end);
    end
    error('No convergence after 20 iterations.');
end
```

```matlab
V = newton_raphson(buses, lines);
fprintf('bus %d: %.4f pu, %8.4f degrees\n', [buses(:, 1), abs(V), angle(V) * 180 / pi]');
```

```text
iteration 0: largest mismatch 1.3e+00 pu
iteration 1: largest mismatch 2.9e-02 pu
iteration 2: largest mismatch 3.4e-05 pu
iteration 3: largest mismatch 4.6e-11 pu
bus 1: 1.0400 pu,   0.0000 degrees
bus 2: 1.0200 pu,  -0.3567 degrees
bus 3: 0.9955 pu,  -2.8159 degrees
```

Leave out the semicolon after `J = [...]` to print the Jacobian of every iteration. The page
[Load flow, step by step](/engineer/newton-raphson) shows the same numbers in the browser, so you can see
which element differs in your own code. If only the column of $V$ differs by a factor $V$, your book uses
$\Delta V / V$ as unknown.

## Line flows and losses

```matlab
function [from, to] = line_flows(buses, lines, V)
% Complex power into every line at its first and at its second bus. The sum of the two is its loss.
    from = zeros(size(lines, 1), 1);
    to = from;
    for k = 1:size(lines, 1)
        Y = ybus(buses(:, 1:5), lines(k, :));    % the matrix of this line alone
        S = V .* conj(Y * V);
        from(k) = S(buses(:, 1) == lines(k, 1));
        to(k) = S(buses(:, 1) == lines(k, 2));
    end
end
```

```matlab
[from, to] = line_flows(buses, lines, V);
fprintf('line %d-%d: %7.4f %+7.4fj in at the first bus, losses %.4f\n', [lines(:, 1:2), real(from), imag(from), real(from + to)]');
fprintf('all losses: %.4f pu\n', sum(real(from + to)));
```

```text
line 1-2:  0.1389 +0.2255j in at the first bus, losses 0.0013
line 1-3:  0.5805 +0.3594j in at the first bus, losses 0.0086
line 2-3:  0.9376 +0.3313j in at the first bus, losses 0.0095
all losses: 0.0194 pu
```

## Gauss-Seidel

The third input is the acceleration factor; 1 is the plain method.

```matlab
function V = gauss_seidel(buses, lines, acceleration)
% Gauss-Seidel load flow in per unit, with the same input as newton_raphson.
    Y = ybus(buses, lines);
    P = buses(:, 3);
    Q = buses(:, 4);
    V = complex(buses(:, 5));
    V(buses(:, 2) == 1) = 1;
    for sweep = 1:5000
        for i = find(buses(:, 2) ~= 3)'
            if buses(i, 2) == 2
                Q(i) = imag(V(i) * conj(Y(i, :) * V));
            end
            others = Y(i, :) * V - Y(i, i) * V(i);
            new = ((P(i) - 1i * Q(i)) / conj(V(i)) - others) / Y(i, i);
            new = V(i) + acceleration * (new - V(i));
            if buses(i, 2) == 2
                new = buses(i, 5) * new / abs(new);    % keep the angle only
            end
            V(i) = new;
        end
        missing = complex(P, Q) - V .* conj(Y * V);
        pq = buses(:, 2) == 1;
        pv = buses(:, 2) == 2;
        largest = max(abs([real(missing(pq | pv)); imag(missing(pq))]));
        if largest < 1e-8
            fprintf('solved in %d sweeps\n', sweep);
            return
        end
    end
    error('No convergence after 5000 sweeps.');
end
```

```matlab
W = gauss_seidel(buses, lines, 1);
W = gauss_seidel(buses, lines, 1.3);
fprintf('largest difference with Newton-Raphson: %.0e pu\n', max(abs(W - V)));
```

```text
solved in 22 sweeps
solved in 16 sweeps
largest difference with Newton-Raphson: 6e-11 pu
```

It stops when the *power* fits. Many programs stop when the voltages hardly change any more, which can be
[1 degree too early](/learn/guides/gauss-seidel-python).

## A MATPOWER case

A MATPOWER case is a function that returns the data, so it works without MATPOWER. Only the units and the
columns differ:

```matlab
function [buses, lines] = read_case(mpc)
% The two tables in per unit from a MATPOWER case.
    in_service = mpc.branch(:, 11) == 1;
    lines = mpc.branch(in_service, [1 2 3 4 5 9 10]);
    buses = [mpc.bus(:, 1:2), -mpc.bus(:, 3:4) / mpc.baseMVA, ones(size(mpc.bus, 1), 1), mpc.bus(:, 5:6) / mpc.baseMVA];
    for g = find(mpc.gen(:, 8) > 0)'
        i = find(buses(:, 1) == mpc.gen(g, 1));
        buses(i, 3) = buses(i, 3) + mpc.gen(g, 2) / mpc.baseMVA;
        buses(i, 4) = buses(i, 4) + mpc.gen(g, 3) / mpc.baseMVA;
        buses(i, 5) = mpc.gen(g, 6);
    end
end
```

Download [pglib_case14_ieee.m](https://openflux.eu/cases/pglib_case14_ieee.m),
[pglib_case118_ieee.m](https://openflux.eu/cases/pglib_case118_ieee.m) and their
solutions by OpenFlux ([14 buses](https://openflux.eu/cases/pglib_case14_ieee-buses.csv),
[118 buses](https://openflux.eu/cases/pglib_case118_ieee-buses.csv)) to the same folder:

```matlab
[buses, lines] = read_case(pglib_case14_ieee);
V = newton_raphson(buses, lines);
solution = csvread('pglib_case14_ieee-buses.csv', 1, 2);
fprintf('largest difference: %.0e pu\n', max(abs(abs(V) - solution(:, 1))));
W = gauss_seidel(buses, lines, 1.6);

[buses, lines] = read_case(pglib_case118_ieee);
V = newton_raphson(buses, lines);
solution = csvread('pglib_case118_ieee-buses.csv', 1, 2);
fprintf('largest difference: %.0e pu\n', max(abs(abs(V) - solution(:, 1))));
```

```text
iteration 0: largest mismatch 9.4e-01 pu
iteration 1: largest mismatch 1.1e-01 pu
iteration 2: largest mismatch 1.2e-03 pu
iteration 3: largest mismatch 1.3e-07 pu
iteration 4: largest mismatch 4.0e-15 pu
largest difference: 6e-16 pu
solved in 49 sweeps
iteration 0: largest mismatch 3.5e+00 pu
iteration 1: largest mismatch 9.1e-01 pu
iteration 2: largest mismatch 2.9e-02 pu
iteration 3: largest mismatch 3.8e-05 pu
iteration 4: largest mismatch 6.1e-11 pu
largest difference: 1e-15 pu
```

Octave warns that the name of the function in these files is not that of the file. That is harmless.
More networks are on [Test networks](/engineer/networks).

## If it does not converge

- **A sign.** Loads are negative, and $x$ is positive.
- **The units.** Divide MW by the base power, and ohm by $V_\text{base}^2 / S_\text{base}$. The
  [per-unit calculator](/engineer/per-unit) does it.
- **Too much load.** Halve $P$ and $Q$. If it converges then, the network cannot carry the original load.
- **Degrees.** The step of the angles is in radians.

These functions use full matrices and do not enforce the reactive limits of generators. For large
networks use [MATPOWER](https://matpower.org), or [OpenFlux](/engineer/install) if you have no MATLAB.
