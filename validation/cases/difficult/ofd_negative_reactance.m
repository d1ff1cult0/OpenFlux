% OpenFlux-authored synthetic test case (Apache-2.0, part of the OpenFlux project).
%
% Negative series reactances: a series capacitor that compensates 70 % of a
% long line (30 to 40), and a three-winding transformer as a star of three
% two-winding ones whose middle winding has a small negative reactance
% (50 is the star point, 50 to 60 the negative leg). The admittance matrix is
% not diagonally dominant, and the star point has neither load nor generation.
function mpc = ofd_negative_reactance
mpc.version = '2';
mpc.baseMVA = 100;

%% bus data
%	bus_i	type	Pd	Qd	Gs	Bs	area	Vm	Va	baseKV	zone	Vmax	Vmin
mpc.bus = [
	10	3	0	0	0	0	1	1.03	0	400	1	1.1	0.9;
	20	1	60	15	0	0	1	1	0	400	1	1.1	0.9;
	30	1	0	0	0	0	1	1	0	400	1	1.1	0.9;
	40	1	80	25	0	0	1	1	0	400	1	1.1	0.9;
	50	1	0	0	0	0	1	1	0	400	1	1.1	0.9;
	60	1	90	30	0	0	1	1	0	150	1	1.1	0.9;
	70	2	10	3	0	0	1	1.01	0	30	1	1.1	0.9;
];

%% generator data
%	bus	Pg	Qg	Qmax	Qmin	Vg	mBase	status	Pmax	Pmin
mpc.gen = [
	10	0	0	300	-300	1.03	100	1	500	0;
	70	40	0	50	-40	1.01	100	1	80	0;
];

%% branch data
%	fbus	tbus	r	x	b	rateA	rateB	rateC	ratio	angle	status	angmin	angmax
mpc.branch = [
	10	20	0.004	0.05	0.40	300	300	300	0	0	1	-360	360;
	20	30	0.012	0.16	0.90	300	300	300	0	0	1	-360	360;
	30	40	0	-0.112	0	300	300	300	0	0	1	-360	360;
	10	40	0.015	0.20	1.10	300	300	300	0	0	1	-360	360;
	40	50	0.001	0.13	0	250	250	250	1.02	0	1	-360	360;
	50	60	0.001	-0.008	0	250	250	250	0	0	1	-360	360;
	50	70	0.002	0.21	0	100	100	100	0	30	1	-360	360;
];
