% OpenFlux-authored synthetic test case (Apache-2.0, part of the OpenFlux project).
%
% Very different branch impedances in one network: two bus couplers of
% 1e-5 pu (20 to 30 and 50 to 60) next to lines of 0.2 to 0.6 pu. The entries
% of the admittance matrix span almost five orders of magnitude, so flows
% through the couplers are small differences of large products.
function mpc = ofd_tie_impedance
mpc.version = '2';
mpc.baseMVA = 100;

%% bus data
%	bus_i	type	Pd	Qd	Gs	Bs	area	Vm	Va	baseKV	zone	Vmax	Vmin
mpc.bus = [
	10	3	0	0	0	0	1	1.02	0	220	1	1.1	0.9;
	20	1	35	10	0	0	1	1	0	220	1	1.1	0.9;
	30	1	40	12	0	0	1	1	0	220	1	1.1	0.9;
	40	2	20	5	0	0	1	1.01	0	220	1	1.1	0.9;
	50	1	30	8	0	0	1	1	0	220	1	1.1	0.9;
	60	1	25	6	0	15	1	1	0	220	1	1.1	0.9;
];

%% generator data
%	bus	Pg	Qg	Qmax	Qmin	Vg	mBase	status	Pmax	Pmin
mpc.gen = [
	10	0	0	200	-200	1.02	100	1	400	0;
	40	70	0	80	-60	1.01	100	1	120	0;
];

%% branch data
%	fbus	tbus	r	x	b	rateA	rateB	rateC	ratio	angle	status	angmin	angmax
mpc.branch = [
	10	20	0.03	0.21	0.10	150	150	150	0	0	1	-360	360;
	20	30	0	0.00001	0	400	400	400	0	0	1	-360	360;
	30	40	0.05	0.34	0.16	150	150	150	0	0	1	-360	360;
	40	50	0.04	0.28	0.13	150	150	150	0	0	1	-360	360;
	50	60	0	0.00001	0	400	400	400	0	0	1	-360	360;
	60	10	0.09	0.60	0.28	150	150	150	0	0	1	-360	360;
];
