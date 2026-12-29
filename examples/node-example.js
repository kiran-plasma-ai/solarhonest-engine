// Minimal Node.js example.
// Run: node examples/node-example.js
const SolarCalc = require('../engine.js');

const result = SolarCalc.solarCalculator({
  systemSizeKwp: 5,
  yieldKwhPerKwp: 975,        // local PVGIS yield, kWh/kWp/year
  systemCost: 5000,           // installed EUR
  batteryCapacityKwh: 0,
  batteryCost: 0,
  electricityPricePerKwh: 0.30,
  feedInTariffPerKwh: 0.0735,
  annualBaseElecKwh: 3500,
  annualHeatingElecKwh: 0,
  annualElectricityPriceIncrease: 0,
  degradationPerYear: 0.5,
  systemLifetime: 25,
  discountRate: 0.06,
  profileKey: 'regular',
  latitude: 52,
  monthlySolarFrac: {
    '1': 0.025, '2': 0.045, '3': 0.085, '4': 0.12, '5': 0.14, '6': 0.145,
    '7': 0.145, '8': 0.125, '9': 0.085, '10': 0.055, '11': 0.02, '12': 0.01,
  },
});

console.log({
  annualProductionKwh: Math.round(result.annualProduction),
  selfConsumedKwh: Math.round(result.selfConsumedKwh),
  exportedKwh: Math.round(result.fedInKwh),
  year1NetBenefitEur: Math.round(result.year1NetBenefit),
  simplePaybackYears: result.simplePaybackYears && Number(result.simplePaybackYears.toFixed(1)),
  dynamicPaybackYear: result.dynamicPaybackYear,
  npvEur: Math.round(result.npv),
});
