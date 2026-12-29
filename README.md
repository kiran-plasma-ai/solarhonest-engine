# Solar Honest Engine

Dependency-free JavaScript engine behind the [Solar Honest](https://solarhonest.eu/calculator/) solar and battery calculator. It simulates a full year in 8,760 hourly steps (365 days × 24 hours) and returns yield, self-consumption, battery dispatch, lifetime cashflow, NPV, payback and replacement costs.

No DOM, no dependencies, no network calls. Runs in Node.js ≥18 and in the browser (UMD global `SolarCalc`).

**Status:** extracted from `solarpv-11ty` for publication; local repository only until published.

## Quick start

```js
const SolarCalc = require('./engine.js'); // or <script src="engine.js"> → window.SolarCalc

const result = SolarCalc.solarCalculator({
  systemSizeKwp: 5,
  yieldKwhPerKwp: 975,          // kWh/kWp/year from PVGIS or local data
  systemCost: 5000,             // installed EUR
  batteryCapacityKwh: 0,
  batteryCost: 0,
  electricityPricePerKwh: 0.30, // all-in retail EUR/kWh
  feedInTariffPerKwh: 0.0735,   // export EUR/kWh
  annualBaseElecKwh: 3500,      // household demand excluding heating
  annualHeatingElecKwh: 0,      // electric heating demand (after COP for heat pumps)
  systemLifetime: 25,
  discountRate: 0.06,
  profileKey: 'regular',
  latitude: 52,
  monthlySolarFrac: { '1': 0.025, /* … */ '12': 0.01 },
});

console.log(result.simplePaybackYears, result.dynamicPaybackYear, result.npv);
```

Working example: `npm run example` (`examples/node-example.js`).
Tests: `npm test` — runs the 72 engine tests in `tests/engine.test.js`.

## Inputs

Core inputs (all optional except the physical/price fields you want to model):

| Parameter | Meaning |
|---|---|
| `systemSizeKwp` | Installed PV capacity, kWp |
| `yieldKwhPerKwp` | Annual yield per kWp (PVGIS/locality) |
| `systemCost` | Installed PV cost (currency units used by caller) |
| `batteryCapacityKwh`, `batteryCost` | Battery size and cost; 0 = no battery |
| `electricityPricePerKwh` | All-in import price |
| `feedInTariffPerKwh` | Export price |
| `annualBaseElecKwh` | Household electricity without heating |
| `annualHeatingElecKwh` | Electric heating consumption |
| `annualElectricityPriceIncrease` | Price growth %/yr (default 0) |
| `degradationPerYear` | PV degradation %/yr (default 0.5) |
| `systemLifetime`, `discountRate` | Analysis period and discount rate |
| `profileKey` | `regular`, `awayAllDay`, `workFromHome`, `fullTime`, `retired`, `weekendOnly` |
| `latitude` | Latitude (heating season and daylight) |
| `monthlySolarFrac` | Optional PVGIS monthly solar fractions |

Country-policy and optional features:

| Parameter | Meaning |
|---|---|
| `netMetering`, `netMeteringPeriod` | Annual (`annual`) or monthly (`monthly`) 1:1 kWh netting; excess paid at feed-in |
| `netMeteringFeePerKwh` | Per-kWh fee deducted from the retail credit for netted kWh (e.g. Lithuania option 1) |
| `hourlyImportPrices`, `hourlyExportPrices` | Optional 8,760 hourly price arrays (ignored under net metering); each mean should equal the flat price |
| `exportFeePerKwh` | Per-kWh fee deducted from feed-in-paid exports (e.g. Dutch terugleverkosten); net-metered kWh use `netMeteringFeePerKwh` |
| `allowBatteryGridTrading`, `gridTradeMarginPerKwh` | Optional hourly-price battery grid trading: charge at the day's cheapest hours and export at the day's best export hours (0.5C cap) when the spread clears the margin after round-trip efficiency (default margin 0.05/kWh) |
| `systemLossPct` | Combined shading/soiling/inverter-mismatch loss, 0–50% |
| `exportLimitKw`, `phases` | Per-phase export limit and phase count |
| `batteryEfficiency`, `batteryLifespanYears`, `batteryCost` | Battery round-trip efficiency (default 0.85), replacement interval, cost |
| `maintenancePerYear`, `insurancePerYear`, `inverterCost`, `inverterLifespanYears` | O&M and replacement costs |
| `heatingRatedElecKw` | Heating equipment electrical capacity |
| `hasHTarifa`, `hTarifaPrice`, `heatPumpElecKwh`, `npvBaselineHeatingKwh` | Hungary H-tarifa heat-pump rules and NPV baseline cap |
| `gasKwh`, `gasPrice`, `woodKwh`, `pelletPricePerTon`, `petrolCostPerYear` | Non-electric fuels for total energy-cost table |
| `profileKey`, `latitude` | Occupancy profile and latitude |

Validation of inputs, country data and UI live in the Solar Honest site repository; this package is the calculation core only.

## Outputs

`SolarCalc.solarCalculator(input)` returns an object including:

- `annualProduction`, `selfConsumedKwh`, `fedInKwh`, `wastedKwh`
- `year1Benefit`, `year1NetBenefit`, `simplePaybackYears`, `dynamicPaybackYear`
- `npv`, `totalRoiPct`, `annualizedRoiPct`, `netProfit`, `costPerKwh`
- `totalSystemCost`, `totalOandM`, `totalLifetimeEnergyCost`, `totalLifetimeBaselineEnergyCost`, `totalLifetimeExportRevenue`
- `year1GridImport`, `year1ExportRevenue`, `year1TotalEnergyCost`, `year1BaselineEnergyCost`
- `hourlyTariffApplied`, `yearlyCashFlows`
- Battery/heating diagnostics: `batteryAvgSocDuringHeatingSolar`, `heatingCoveredBySolarPct`, `winterHourly`, `totalHTarifaLoss`

## Model summary

- **Hourly simulation:** 365 days × 24 hours. Monthly solar fractions (if given) set seasonal yield; a deterministic daily cloud factor adds day-to-day variation. Without `monthlySolarFrac`, a legacy smooth seasonal curve is used.
- **Load profiles:** weekday/weekend normalized profiles for occupancy. Heating is a 24/7 building-physics load with morning/evening peaks, optional rated-power cap and solar gains.
- **Battery:** each hour solar covers load first; surplus charges the battery up to a utilization-adjusted capacity; deficits are covered by battery then grid. Default round-trip efficiency 0.85, initial SOC 0. Replacement intervals are counted in the lifetime cashflow.
- **Net metering:** annual or monthly kWh offset at retail (minus `netMeteringFeePerKwh`); only excess receives feed-in.
- **Hourly prices:** optional 8,760 import/export arrays. Import prices scale with price growth in later years; export prices stay flat like the flat feed-in convention. Values are floored at 0 (no negative-price export/import credits).
- **Battery grid trading (optional):** with hourly prices, `allowBatteryGridTrading` charges the battery from the grid in the day's cheapest import hours and exports battery power at the day's best export hours, limited to 0.5C. Trades only fire when the daily spread clears `gridTradeMarginPerKwh` after throughput efficiency; a conservative same-day heuristic (no capacity tariff or standing charges).
- **Economics:** undiscounted simple payback (upfront ÷ year-1 net benefit) and a multi-year dynamic payback; NPV discounts yearly net cashflows; replacements (inverter/battery) are included when the new equipment serves ≥50% of its life.

Known limitations (same as the public [methodology](https://solarhonest.eu/methodology/)):

- No site shading/orientation/weather beyond `monthlySolarFrac` and `systemLossPct`; inverter clipping, inter-annual weather variability and temperature-dependent heat-pump COP are not modelled (seasonal SCOP is supplied by the caller via `annualHeatingElecKwh`).
- Battery grid trading is a conservative same-day heuristic (0.5C, margin-gated, ignores market-specific grid-charging prohibitions); capacity tariffs, dynamic net metering and negative-price curtailment are not modelled.
- Hourly price arrays are a price shape only; taxes/levies/margin are assumed constant and the annual mean is set by the flat price inputs.
- No standing charges, VAT or subsidy application; the caller supplies after-subsidy/gross costs and all-in prices as appropriate.

## Tests

```sh
npm test
```

The suite covers 72 checks across seasonal/yield behavior, self-consumption, battery dispatch, net metering (annual, monthly, oversize, LT fee), hourly pricing, export fees, H-tarifa, shading loss, payback/NPV math and replacement timing. Tests are deterministic and use no network.

## License and attribution

Status: synced with `solarpv-11ty` engine commit for battery grid trading / peak export.

Code and documentation in this repository are licensed under the **Apache License, Version 2.0** — see [LICENSE](LICENSE). You may use, modify and distribute it, including commercially, subject to the Apache 2.0 notice and attribution terms.

The Solar Honest site additionally uses country price datasets and hourly day-ahead price series with their own licences (hourly day-ahead data: Energy-Charts / Fraunhofer ISE and Energinet Energi Data Service, CC BY 4.0). Those datasets are not bundled here.
