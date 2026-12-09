% OpenFlux-authored test case (MIT OR Apache-2.0, part of the OpenFlux project).
%
% Three-bus meshed system exercising: a PV bus, line charging, a bus shunt
% with both conductance and susceptance, an off-nominal tap-changing
% transformer and a phase-shifting transformer angle.
function mpc = of_3bus_xfmr
mpc.version = '2';
mpc.baseMVA = 100;

%% bus data
%	bus_i	type	Pd	Qd	Gs	Bs	area	Vm	Va	baseKV	zone	Vmax	Vmin
mpc.bus = [
	1	3	0	0	0	0	1	1.02	0	230	1	1.1	0.9;
	2	2	20	10	0	0	1	1	0	230	1	1.1	0.9;
	3	1	120	40	2	10	1	1	0	115	1	1.1	0.9;
];

%% generator data
%	bus	Pg	Qg	Qmax	Qmin	Vg	mBase	status	Pmax	Pmin
mpc.gen = [
	1	0	0	300	-300	1.02	100	1	300	0;
	2	60	0	100	-100	1.01	100	1	100	0;
];

%% branch data
%	fbus	tbus	r	x	b	rateA	rateB	rateC	ratio	angle	status	angmin	angmax
mpc.branch = [
	1	2	0.02	0.06	0.06	150	150	150	0	0	1	-360	360;
	1	3	0.005	0.08	0	150	150	150	0.98	-2.0	1	-360	360;
	2	3	0.03	0.12	0.04	100	100	100	0	0	1	-360	360;
];
