function [buses, lines] = read_case(mpc)
% The two tables in per unit from a MATPOWER case.
    in_service = mpc.branch(:, 11) == 1;
    lines = mpc.branch(in_service, [1 2 3 4 5 9 10]);
    buses = [mpc.bus(:, 1:2), -mpc.bus(:, 3:4) / mpc.baseMVA, ones(size(mpc.bus, 1), 1), mpc.bus(:, 5:6) / mpc.baseMVA];
    for g = find(mpc.gen(:, 8) > 0)'
        i = find(buses(:, 1) == mpc.gen(g, 1));
        buses(i, 3) = buses(i, 3) + mpc.gen(g, 2) / mpc.baseMVA;
        buses(i, 4) = buses(i, 4) + mpc.gen(g, 3) / mpc.baseMVA;
        buses(i, 5) = mpc.gen(g, 6);
    end
end
