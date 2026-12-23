function [from, to] = line_flows(buses, lines, V)
% Complex power into every line at its first and at its second bus. The sum of the two is its loss.
    from = zeros(size(lines, 1), 1);
    to = from;
    for k = 1:size(lines, 1)
        Y = ybus(buses(:, 1:5), lines(k, :));    % the matrix of this line alone
        S = V .* conj(Y * V);
        from(k) = S(buses(:, 1) == lines(k, 1));
        to(k) = S(buses(:, 1) == lines(k, 2));
    end
end
