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
