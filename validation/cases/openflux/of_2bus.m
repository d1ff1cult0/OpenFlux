% OpenFlux-authored test case (MIT OR Apache-2.0, part of the OpenFlux project).
%
% Two-bus system with an analytical solution: slack bus 1 feeds a constant-
% power load at bus 2 through a series impedance r + jx (no line charging).
% With V1 = 1 pu and S2 = P + jQ (load, per unit), the receiving-end voltage
% magnitude v = |V2| is the larger root of
%     v^4 + (2(P r + Q x) - 1) v^2 + (r^2 + x^2)(P^2 + Q^2) = 0.
% Here P = 0.5, Q = 0.2, r = 0.01, x = 0.1  =>  v = 0.973091... (see the openflux-solver analytical tests).
function mpc = of_2bus
mpc.version = '2';
mpc.baseMVA = 100;

%% bus data
%	bus_i	type	Pd	Qd	Gs	Bs	area	Vm	Va	baseKV	zone	Vmax	Vmin
mpc.bus = [
	1	3	0	0	0	0	1	1	0	110	1	1.1	0.9;
	2	1	50	20	0	0	1	1	0	110	1	1.1	0.9;
];

%% generator data
%	bus	Pg	Qg	Qmax	Qmin	Vg	mBase	status	Pmax	Pmin
mpc.gen = [
	1	0	0	300	-300	1	100	1	250	0;
];

%% branch data
%	fbus	tbus	r	x	b	rateA	rateB	rateC	ratio	angle	status	angmin	angmax
mpc.branch = [
	1	2	0.01	0.1	0	100	100	100	0	0	1	-360	360;
];
