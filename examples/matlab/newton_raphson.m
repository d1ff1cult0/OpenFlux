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
