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
