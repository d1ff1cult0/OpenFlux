# A year of operation

The power flows of the previous chapters each describe one moment. The load of
a real network changes all the time: it is higher by day than at night, higher
on working days than at weekends, and it follows the seasons. A line that is
overloaded at one hour may have plenty of room at the next. To see how a network
does over a year, solve a power flow for each of its $365 \cdot 24 = 8760$ hours.

## Load profiles

A *load profile* gives the load at every step of a period, usually as an average
per hour or per quarter of an hour. In a study it is often a list of factors on
the loads in the network data:

```
time,load
2030-01-01 00:00,0.7891
2030-01-01 01:00,0.7741
```

A factor of 0.7891 multiplies every load by 0.7891. The generation has to follow,
or the slack bus would have to supply the whole difference. In this chapter all
generators share the change in load within their limits.

The examples use the 39-bus network of New England with a load of 6,254 MW,
after "Balance generation" has made its set points cover the load. The profile is
the *synthetic* example year of the Simulation lab: smooth curves for season, day
and weekend, scaled so that the highest hour is 1. It is made up, not measured,
and the network is not a model of today's New England. The results show how to
read such a calculation, not how a real grid behaves.

## The load duration curve

A graph of 8,760 hours in order of time is hard to read. Sort the hours from the
highest load to the lowest, and the result is the *load duration curve*.

![A curve that falls from a peak of 6,254 MW at the left to 3,147 MW after 8,760 hours. The area below it is shaded and marked as 43,327 GWh. A dashed line marks the average of 4,946 MW, and a point on the curve shows that the load is 5,000 MW or more in 4,171 hours.](load-duration-curve.svg "The load duration curve of the synthetic example year on the 39-bus network.")

There are three ways to read it:

- **Hours above a level.** Go from a load on the vertical axis to the curve, then
  down. The load is 5,000 MW or more in 4,171 hours, a little under half the year.
- **Energy as area.** Power times time is energy, so the area below the curve is
  the energy of the year: 43,327 GWh. The area between the curve and a level is
  the energy above that level. The load exceeds 6,000 MW in 463 hours, and the
  energy above 6,000 MW is only 49.5 GWh, 0.11% of the total. The top of the peak
  needs capacity but hardly any energy.
- **The shape.** A flat curve means equipment that is well used. A steep start
  means capacity that is needed for a few hours only.

Two numbers summarise the shape. The *load factor* is the average load divided
by the peak load. The *full-load hours* are the hours at peak load that would
give the same energy:

$$
\text{LF} = \frac{\bar P}{P_\text{max}} = \frac{W}{8760\,P_\text{max}},
\qquad
T = \frac{W}{P_\text{max}} = 8760 \cdot \text{LF}.
$$

For the example year $\text{LF} = 4946/6254 = 0.79$ and $T = 6928$ h.

Sorting has a price: the curve no longer says *when* an hour occurs or which hour
follows it.

::::example[Energy and load factor of a line]
In one year a line carries 100 MW for 1,000 hours, 60 MW for 3,000 hours and
30 MW for the other 4,760 hours. Find the energy, the load factor and the
full-load hours.

:::solution
The energy is the area of three rectangles:

$$
W = 100 \cdot 1000 + 60 \cdot 3000 + 30 \cdot 4760 = 422\,800\ \text{MWh}.
$$

The average is $422\,800/8760 = 48.26$ MW, so the load factor is $0.483$. The
full-load hours are $422\,800/100 = 4228$ h.
:::
::::

## Losses over a year

The losses of a line are $3RI^2$. At a fixed voltage and power factor the current
is proportional to the power, so the losses follow the *square* of the load. At
half the load they are a quarter.

So an hour above the average adds more losses than an hour equally far below it
saves. The average of a square is

$$
\overline{P^2} = \bar P^2 + \sigma^2,
$$

where $\sigma$ is the standard deviation of the load. A calculation at average
load finds only the first term. It is too low unless the load never changes, and
the error grows with the variation.

The *loss factor* is the average loss divided by the loss at peak load. If the
square law holds, it lies between two limits:

$$
\text{LsF} = \frac{\bar P_\text{loss}}{P_\text{loss,max}},
\qquad
\text{LF}^2 \le \text{LsF} \le \text{LF}.
$$

A load that is always either at its peak or zero reaches the upper limit. A load
that stays near its average and peaks only briefly comes close to the lower one.
The load factor alone therefore does not give the losses.

::::example[The loss of energy in the same line]
The line of the previous example loses 4 MW when it carries 100 MW. Find the
losses over the year and the loss factor. How far off is a calculation at the
average load?

:::solution
At 60 MW the losses are $4 \cdot 0.6^2 = 1.44$ MW, at 30 MW they are
$4 \cdot 0.3^2 = 0.36$ MW. Over the year:

$$
W_\text{loss} = 4 \cdot 1000 + 1.44 \cdot 3000 + 0.36 \cdot 4760
= 10\,034\ \text{MWh}.
$$

That is 1.145 MW on average, so the loss factor is $1.145/4 = 0.286$. It lies
between $0.483^2 = 0.233$ and $0.483$, as it should.

At the average load of 48.26 MW the losses are $4 \cdot 0.4826^2 = 0.932$ MW, or
$8163$ MWh in a year: 19% too low. Using the peak losses for every hour gives
$4 \cdot 8760 = 35\,040$ MWh, three and a half times the actual losses.
:::
::::

### In the 39-bus network

The table compares the example year with a second synthetic year that has the
same peak but larger variations. Each factor $k$ of the example year is replaced
by $1 - 1.5\,(1 - k)$. Below it is called the peaked year.

| | Example year | Peaked year |
|:--|--:|--:|
| Load factor | 0.79 | 0.69 |
| Losses at peak load | 39.7 MW | 39.7 MW |
| Loss factor | 0.63 | 0.50 |
| Average losses, from 8,760 power flows | 25.1 MW | 19.8 MW |
| Losses at average load, from one power flow | 24.6 MW | 18.6 MW |
| Error of the single power flow | -2.2% | -6.0% |

The error is modest because both loads vary much less than the line of the
example.

:::note[How square is the square law?]
Only approximately, in a whole network. At half the load the engine finds
10.4 MW of losses, where a quarter of 39.7 MW would be 9.9 MW. With almost no
load, 2.1 MW remain, because reactive power keeps flowing. The law also assumes
that all flows grow and shrink together. If the generation does not follow the
load, the losses can even rise when the load falls.
:::

## Hours of overload

At the peak hour, branch 2-3 of the 39-bus network carries 131% of its rating.
That one power flow shows that there is a problem. It does not show whether the
problem lasts for ten hours a year or for most of it. The series does:

![Two falling curves of the loading of branch 2-3 in percent of its rating, which both start at 131%. The solid curve of the example year crosses the rating of 100% after 5,641 hours, the dashed curve of the peaked year after 3,031 hours.](loading-duration-curves.svg "The loading of branch 2-3, sorted from high to low, in two synthetic years with the same peak hour.")

The peak snapshots of the two years are identical, but the branch is overloaded
in 5,641 hours of one and 3,031 hours of the other. The curves also show how
severe it is: in the example year the loading is above 130% in 88 hours only.

The difference matters for the remedy. For a few hours a year, moving some
generation may be enough. For thousands of hours, a stronger line may be cheaper.

### The worst hour is not always the peak hour

Suppose the plants at buses 30, 37 and 39 keep their output of the peak hour,
together 2,310 MW, all year. The other seven follow the load. The peak snapshot
is still the same, with 131% on branch 2-3. But now the highest loading of the
year is 168%, at 1 am on 20 July, the hour with the *lowest* load. Less of the
power of the three plants is used nearby then, and more of it flows over branch
2-3, which is overloaded in all 8,760 hours.

Voltages can also be worst at low load. In the peaked year every voltage is within
its limits at the peak, and in 718 hours of low load at least one is above its
limit of 1.06 pu. Lightly loaded lines produce more reactive power than they use.

A series finds such hours without guessing them beforehand, as long as the
profile contains them.

### Expected overload hours

So far every line was in service all year. Chapter 5 took lines out, but gave
every outage the same weight. Combine the two: if state $s$ of the network
exists for a fraction $p_s$ of the time, and the branch would be overloaded in
$H_s$ hours if that state lasted all year, the *expected overload hours* are

$$
\mathrm{E}[H] = \sum_s p_s H_s.
$$

This assumes that outages are equally likely at every hour. If a line fails more
often when the load is high, the probability has to be applied hour by hour.

::::example[A branch that is overloaded only after an outage]
Branch 10-11 of the 39-bus network never exceeds 56.4% of its rating in the
example year. Of all 46 single outages, two overload it at the peak: branch 10-13
(107.0%) and branch 13-14 (100.6%). A series for each outage gives 914 and 42
hours of overload. Assume that each of these two branches is out of service for
1% of the time, and never both at once. What are the expected overload hours of
branch 10-11?

:::solution
$$
\mathrm{E}[H] = 0.01 \cdot 914 + 0.01 \cdot 42 + 0.98 \cdot 0 = 9.6\ \text{h per year}.
$$

The peak snapshot marks both outages as violations of N-1. The hours show that the
first accounts for 96% of the result.
:::
::::

An expected value is an average over many years, not a forecast for one. It
complements the N-1 criterion and does not replace it: a rare overload can still
start a cascade.

## What an hourly series leaves out

Each of the 8,760 power flows stands alone. It describes a steady state and knows
nothing about the hour before. That leaves out:

- **Ramps.** Plants can change their output only so fast. The largest step of the
  example year is a fall of 678 MW from one hour to the next, at midnight after
  Friday 17 May. The power flows accept it without question. It is an artefact:
  the synthetic profile switches to its weekend level at midnight.
- **Unit commitment.** Plants are switched on and off, with start-up costs,
  minimum output and minimum running times. Here all ten generators run all year,
  in the lowest hour at 43% of their total capacity. A real operator would
  probably have stopped some, and the flows would be different.
- **Redispatch.** The series counts 5,641 hours of overload because nobody reacts.
  In practice the generation is moved before the line is overloaded. Read the
  number as hours in which *something must be done*, not as hours in which the
  line actually runs above its rating.
- **Dynamics.** Frequency after the loss of a plant, oscillations and the
  first seconds after a fault need a model in time, with the inertia and the
  controls of the machines.
- **Detail in the input.** An hourly average hides short peaks, and one factor for
  all loads means that they all peak together. Real loads do not. A profile can
  hold a column per bus to include this.

## Do it yourself

The Simulation lab solves all 8,760 hours in your browser. This link opens the
39-bus network with balanced generation and runs the synthetic example year:

::tool[Solve a year of the 39-bus network]{href="/engineer/lab?case=pglib_case39_epri&experiment=load-profile&balance=1&run=1"}

1. Find the hours with overloads, and branch 2-3 in the list of branches. Compare
   them with this chapter.
2. Select a step at night and one at the peak, and open each in the workbench.
   Which generators changed, and by how much?
3. Save the list of steps as a CSV file and sort it by load in a spreadsheet. You
   have the load duration curve. The sum of the column is the energy in MWh.
4. Download the example profile and replace every factor $k$ by
   $1 - 1.5\,(1 - k)$. Import the file and run it. You should find the 3,031 hours
   of overload.
5. Add columns `generation_mw@30`, `generation_mw@37` and `generation_mw@39` to
   the original profile, with 888.5, 481.8 and 939.8 in every row. Now the worst
   hour is in July.
6. Choose the measured load of a country as the profile. The network stays the
   same, so the result is still not a model of that country.

The command line does the same, and its table of steps includes the losses of
every hour:

```
openflux balance example:epri39 -o epri39.json
openflux series epri39.json openflux-example-year-synthetic.csv --format csv -o steps.csv
```

## Self-test

::::quiz
A load duration curve passes through the point (2,000 h, 80 MW). What does that
mean?

- [ ] The load is 80 MW at the 2,000th hour of the year
- [x] The load is 80 MW or more in 2,000 hours of the year
- [ ] The load is below 80 MW in 2,000 hours of the year

:::answer
The hours are sorted by load, not by time. To the left of the point are the 2,000
hours with the highest load.
:::
::::

::::quiz
A network has a peak load of 50 MW and uses 219 GWh in a year. What is its load
factor?

- [ ] 0.25
- [x] 0.50
- [ ] 4.38

:::answer
The average load is $219\,000/8760 = 25$ MW, half the peak. The full-load hours
are $219\,000/50 = 4380$ h.
:::
::::

::::quiz
A line carries 100 MW for half the year and nothing for the other half. It loses
2 MW at 100 MW. How do the average losses compare with the losses at the average
load?

- [ ] They are equal
- [x] They are twice as large
- [ ] They are four times as large

:::answer
The average losses are $2/2 = 1$ MW. At the average load of 50 MW the losses are
$2 \cdot 0.5^2 = 0.5$ MW. The loss factor is $0.5$, equal to the load factor: this
is the upper limit.
:::
::::

::::quiz
A series finds that a line is overloaded in 300 hours. Does that mean that it
will run above its rating for 300 hours in that year?

:::answer
No. The series assumes a load profile, a rule for the generation and a fixed
network, and nobody who reacts. An operator would redispatch generation or switch
lines before it came to that. The 300 hours tell how often such action would be
needed if the assumptions hold.
:::
::::
