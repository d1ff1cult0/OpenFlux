% OpenFlux-authored test case (MIT OR Apache-2.0, part of the OpenFlux project).
%
% Five-bus system exercising data-handling edge cases against the oracle:
%  - non-consecutive external bus numbers (10, 20, ...), branch rows with
%    from-bus > to-bus;
%  - two in-service generators on one PV bus with different reactive ranges
%    (bus-aggregate Qg is compared; per-generator split is a convention);
%  - an out-of-service generator and an out-of-service branch;
%  - a PV bus (40) whose only generator is out of service: MATPOWER semantics
%    treat it as a PQ bus;
%  - a transformer row with an explicit nominal ratio of 1.0;
%  - a non-zero slack voltage angle (Va = 5 deg) that must be preserved.
function mpc = of_5bus_edge
mpc.version = '2';
mpc.baseMVA = 100;

%% bus data
%	bus_i	type	Pd	Qd	Gs	Bs	area	Vm	Va	baseKV	zone	Vmax	Vmin
mpc.bus = [
	10	3	0	0	0	0	1	1.04	5	138	1	1.1	0.9;
	20	2	30	10	0	0	1	1	0	138	1	1.1	0.9;
	30	1	90	30	0	-5	1	1	0	138	1	1.1	0.9;
	40	2	40	15	0	0	1	1	0	138	1	1.1	0.9;
	50	1	60	20	0	0	1	1	0	138	1	1.1	0.9;
];

%% generator data
%	bus	Pg	Qg	Qmax	Qmin	Vg	mBase	status	Pmax	Pmin
mpc.gen = [
	10	0	0	250	-100	1.04	100	1	400	0;
	20	40	0	30	-10	1.02	100	1	80	0;
	20	30	0	90	-30	1.02	100	1	60	0;
	20	50	0	50	-50	1.02	100	0	60	0;
	40	25	0	40	-40	1.01	100	0	50	0;
];

%% branch data
%	fbus	tbus	r	x	b	rateA	rateB	rateC	ratio	angle	status	angmin	angmax
mpc.branch = [
	10	20	0.02	0.06	0.03	150	150	150	0	0	1	-360	360;
	30	10	0.05	0.19	0.02	100	100	100	0	0	1	-360	360;
	20	30	0.06	0.17	0.02	100	100	100	0	0	1	-360	360;
	20	40	0.06	0.18	0.02	100	100	100	0	0	1	-360	360;
	40	30	0.01	0.04	0	100	100	100	0	0	1	-360	360;
	40	50	0.08	0.24	0.025	100	100	100	0	0	1	-360	360;
	50	30	0.03	0.10	0.01	100	100	100	0	0	0	-360	360;
	20	50	0.04	0.16	0.01	100	100	100	1.0	0	1	-360	360;
];
