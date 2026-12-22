% OpenFlux-authored synthetic test case (Apache-2.0, part of the OpenFlux project).
%
% Two energized islands that are not connected, each with its own slack bus at
% a different angle (0 and -20 degrees), with their rows interleaved, and one
% isolated bus (type 4). The Jacobian is block diagonal and the losses of each
% island have to be covered by its own slack.
function mpc = ofd_two_islands
mpc.version = '2';
mpc.baseMVA = 100;

%% bus data
%	bus_i	type	Pd	Qd	Gs	Bs	area	Vm	Va	baseKV	zone	Vmax	Vmin
mpc.bus = [
	1	3	0	0	0	0	1	1.03	0	150	1	1.1	0.9;
	101	1	45	15	0	0	2	1	-20	150	1	1.1	0.9;
	2	2	20	5	0	0	1	1.01	0	150	1	1.1	0.9;
	102	3	10	2	0	0	2	1.02	-20	150	1	1.1	0.9;
	3	1	70	20	0	0	1	1	0	150	1	1.1	0.9;
	103	2	30	10	0	0	2	1	-20	150	1	1.1	0.9;
	900	4	0	0	0	0	3	1	0	150	1	1.1	0.9;
	4	1	50	12	0	10	1	1	0	150	1	1.1	0.9;
];

%% generator data
%	bus	Pg	Qg	Qmax	Qmin	Vg	mBase	status	Pmax	Pmin
mpc.gen = [
	102	0	0	150	-150	1.02	100	1	300	0;
	1	0	0	200	-200	1.03	100	1	300	0;
	2	60	0	60	-40	1.01	100	1	100	0;
	103	25	0	40	-30	1.00	100	1	60	0;
];

%% branch data
%	fbus	tbus	r	x	b	rateA	rateB	rateC	ratio	angle	status	angmin	angmax
mpc.branch = [
	1	2	0.02	0.08	0.03	150	150	150	0	0	1	-360	360;
	101	102	0.03	0.12	0.02	150	150	150	0	0	1	-360	360;
	2	3	0.03	0.11	0.03	150	150	150	0	0	1	-360	360;
	102	103	0.02	0.09	0.02	150	150	150	0	0	1	-360	360;
	3	4	0.02	0.07	0.02	150	150	150	0	0	1	-360	360;
	103	101	0.04	0.15	0.02	150	150	150	0	0	1	-360	360;
	4	1	0.03	0.10	0.03	150	150	150	0	0	1	-360	360;
];
