% The examples of https://openflux.eu/learn/guides/newton-raphson-matlab
% The last one needs the files of the two networks, which are linked there.

%        number  type   P     Q     V
buses = [  1      3     0     0    1.04
           2      2    0.8    0    1.02
           3      1   -1.5  -0.6   1    ];

%        from  to    r     x
lines = [  1   2   0.02  0.08
           1   3   0.02  0.10
           2   3   0.01  0.05 ];

Y = ybus(buses, lines)

V = newton_raphson(buses, lines);
fprintf('bus %d: %.4f pu, %8.4f degrees\n', [buses(:, 1), abs(V), angle(V) * 180 / pi]');

[from, to] = line_flows(buses, lines, V);
fprintf('line %d-%d: %7.4f %+7.4fj in at the first bus, losses %.4f\n', [lines(:, 1:2), real(from), imag(from), real(from + to)]');
fprintf('all losses: %.4f pu\n', sum(real(from + to)));

W = gauss_seidel(buses, lines, 1);
W = gauss_seidel(buses, lines, 1.3);
fprintf('largest difference with Newton-Raphson: %.0e pu\n', max(abs(W - V)));

[buses, lines] = read_case(pglib_case14_ieee);
V = newton_raphson(buses, lines);
solution = csvread('pglib_case14_ieee-buses.csv', 1, 2);
fprintf('largest difference: %.0e pu\n', max(abs(abs(V) - solution(:, 1))));
W = gauss_seidel(buses, lines, 1.6);

[buses, lines] = read_case(pglib_case118_ieee);
V = newton_raphson(buses, lines);
solution = csvread('pglib_case118_ieee-buses.csv', 1, 2);
fprintf('largest difference: %.0e pu\n', max(abs(abs(V) - solution(:, 1))));
