# Electricity prices in Home Assistant, without an API key

With a dynamic tariff the price changes every quarter-hour, and tomorrow's prices are known in the early afternoon.
This guide puts them in [Home Assistant](https://www.home-assistant.io/) for 15 European price zones, and lets a
switch follow the cheapest hours. It needs no account, no key and no add-on: one request to the
[API of this website](/engineer/api) has everything.

## The sensors

Add this to `configuration.yaml`. Change `BE` in the address into your zone: `BE`, `NL`, `FR`, `DE-LU`, `AT`, `CH`, `CZ`,
`PL`, `DK1`, `DK2`, `NO2`, `SE4`, `HU`, `SI` or `IT-North`.

```yaml
rest:
  - resource: https://openflux.eu/api/v1/prices/today?zone=BE
    scan_interval: 300
    sensor:
      - name: Electricity price
        unique_id: openflux_price
        value_template: "{{ (value_json.now.price / 1000) | round(5) }}"
        unit_of_measurement: EUR/kWh
        state_class: measurement
      - name: Electricity price rank
        unique_id: openflux_price_rank
        value_template: "{{ value_json.now.rank_of_hour_today }}"
      - name: Electricity price tomorrow
        unique_id: openflux_price_tomorrow
        value_template: "{{ (value_json.tomorrow.mean / 1000) | round(5) if value_json.tomorrow else none }}"
        unit_of_measurement: EUR/kWh
      - name: Cheapest three hours
        unique_id: openflux_cheapest_three_hours
        value_template: "{% set w = value_json.cheapest | selectattr('hours', 'eq', 3) | list %}{{ w[0].start if w else none }}"
        device_class: timestamp

template:
  - binary_sensor:
      - name: Cheap electricity
        unique_id: openflux_cheap
        availability: "{{ has_value('sensor.electricity_price_rank') }}"
        state: "{{ states('sensor.electricity_price_rank') | int <= 6 }}"
```

Then restart Home Assistant. There are five new entities:

| Entity | What it is |
|---|---|
| `sensor.electricity_price` | the price now, in euro per kWh |
| `sensor.electricity_price_rank` | how cheap this hour is today: 1 is the cheapest hour, 24 the dearest |
| `sensor.electricity_price_tomorrow` | the average of tomorrow; *unknown* until it is published, at about 13 h |
| `sensor.cheapest_three_hours` | when the cheapest three hours in a row begin, from now on |
| `binary_sensor.cheap_electricity` | on during the six cheapest hours of the day |

If you already have a `rest:` or `template:` section, add these items to it, because a second section with the same name
replaces the first.

## A switch that follows the price

This turns `switch.charger` on in the six cheapest hours of the day, and off in the others. For another number of hours, change
the 6 in the sensor above. Paste it in the YAML view of a new automation:

```yaml
alias: Charge in the cheapest hours
triggers:
  - trigger: state
    entity_id: binary_sensor.cheap_electricity
    to: ["on", "off"]
  - trigger: homeassistant
    event: start
conditions:
  - "{{ has_value('binary_sensor.cheap_electricity') }}"
actions:
  - action: "switch.turn_{{ states('binary_sensor.cheap_electricity') }}"
    target:
      entity_id: switch.charger
```

The second trigger is for a restart in the middle of a cheap hour. When the prices cannot be read, the switch stays as it is,
so do not let anything depend on it that must be on, such as a freezer.

For a machine that has to run without a break, use `sensor.cheapest_three_hours` as the time of a time trigger instead. That moment can move
to the next day when the prices of tomorrow arrive and are lower.

## What you really pay

These are the prices of the day-ahead auction. Your supplier adds a margin, and there are grid costs and taxes. If your contract says,
for example, the auction price plus 1 cent, with 14 cents of grid costs and levies and 6 % VAT, the template of the price becomes:

```yaml
value_template: "{{ ((value_json.now.price / 1000 + 0.01 + 0.14) * 1.06) | round(5) }}"
```

The order of the hours stays the same as long as the additions are the same all day. With a grid tariff that differs between day and night it does not.

## The prices as a picture

The [page of your zone](/explore/prices) has a small chart of today and tomorrow for other websites, which also fits on a dashboard, in a
webpage card:

```yaml
type: iframe
url: https://openflux.eu/embed/prices/be
aspect_ratio: 60%
```

## Good to know

- **What was tested.** The sensors and the automation ran in Home Assistant 2026.12.3 on 25 December 2026, at a restart, at the end of a cheap
  hour, and with an answer without the prices of tomorrow. The automation had a test helper in place of a real switch, and the webpage card was not part of the test.
- **How often.** Once in five minutes is enough: a price holds for at least a quarter of an hour. The [limit](/engineer/api) is 60 requests a minute.
- **No guarantee.** OpenFlux is a free project without a guarantee that it is always there. If it does not answer, the sensors become *unavailable* or *unknown*.
- **Where the prices are from.** The German regulator publishes them on SMARD.de under CC BY 4.0. Zones of which the prices are not open, such as Spain, are not in the API.
- **Another system.** Anything that reads JSON can use the same address: [this is the answer for Belgium](https://openflux.eu/api/v1/prices/today?zone=BE).

To look at the prices over a longer time, go on with [a year of prices in Python](/learn/guides/day-ahead-prices-python).
