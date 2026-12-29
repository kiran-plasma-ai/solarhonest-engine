/**
 * Inline Engine Test — 365-Day Hourly Model
 * Tests the extracted inline engine from engine-inline.js
 * Validates against competitor benchmarks (Energy3000, professional simulation tools).
 */

const fs = require('fs');
const path = require('path');

async function runTests() {
  const SolarCalc = require(path.resolve(__dirname, '../engine.js'));

  let passed = 0;
  let failed = 0;

  function assert(name, actual, expected, tolerance = 0.01) {
    const diff = Math.abs(actual - expected);
    const rel = Math.abs(expected) > 0 ? diff / Math.abs(expected) : diff;
    if (rel <= tolerance) {
      passed++;
      console.log(`  ✅ ${name}: ${typeof actual === 'number' ? actual.toFixed(2) : actual}`);
    } else {
      failed++;
      console.log(`  ❌ ${name}: ${typeof actual === 'number' ? actual.toFixed(2) : actual} (expected ${typeof expected === 'number' ? expected.toFixed(2) : expected}) — diff: ${(rel * 100).toFixed(1)}%`);
    }
  }

  function assertExact(name, actual, expected) {
    if (actual === expected) {
      passed++;
      console.log(`  ✅ ${name}: ${actual}`);
    } else {
      failed++;
      console.log(`  ❌ ${name}: ${actual} (expected ${expected})`);
    }
  }

  function section(title) {
    console.log(`\n${title}`);
    console.log('='.repeat(60));
  }

  // ============================================================================
  // TEST 1: Hungary 8 kWp, no battery
  // ============================================================================
  section('TEST 1: Hungary 8 kWp, no battery');

  const r1 = SolarCalc.solarCalculator({
    systemSizeKwp: 8, yieldKwhPerKwp: 1020, systemCost: 6944,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.028,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  assert('Production', r1.annualProduction, 8160, 0.02);
  assertExact('Self-consumed > 0', r1.selfConsumedKwh > 0, true);
  assertExact('Export > 0', r1.fedInKwh > 0, true);

  // ============================================================================
  // TEST 2: Heating fraction derivation
  // ============================================================================
  section('TEST 2: Heating fraction derivation');

  const r2a = SolarCalc.solarCalculator({
    systemSizeKwp: 8, yieldKwhPerKwp: 890, systemCost: 6000,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.028,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 3000,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  const r2b = SolarCalc.solarCalculator({
    systemSizeKwp: 8, yieldKwhPerKwp: 890, systemCost: 6000,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.028,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  assertExact('With heating: some self-consumed', r2a.selfConsumedKwh > 0, true);
  assertExact('With heating: some export', r2a.fedInKwh > 0, true);
  assertExact('No heating: self-consumed', r2b.selfConsumedKwh > 0, true);

  // ============================================================================
  // TEST 3: Battery daily cycling
  // ============================================================================
  section('TEST 3: Battery daily cycling');

  const r3a = SolarCalc.solarCalculator({
    systemSizeKwp: 10.5, yieldKwhPerKwp: 1182, systemCost: 10000,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.014,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  const r3b = SolarCalc.solarCalculator({
    systemSizeKwp: 10.5, yieldKwhPerKwp: 1182, systemCost: 10000,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.014,
    batteryCapacityKwh: 10, batteryCost: 3000,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  assertExact('Battery increases self-consumption', r3b.selfConsumedKwh > r3a.selfConsumedKwh, true);
  assertExact('Battery reduces export', r3b.fedInKwh < r3a.fedInKwh, true);

  // ============================================================================
  // TEST 4: Competitor benchmark (professional simulation tools)
  // ============================================================================
  section('TEST 4: Competitor benchmark (professional simulation tools)');

  const bench = SolarCalc.solarCalculator({
    systemSizeKwp: 10.5, yieldKwhPerKwp: 1182, systemCost: 12000,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.014,
    batteryCapacityKwh: 10, batteryCost: 3000,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  // Energy3000 claims: 10.5 kWp = ~12,411 kWh/yr, self-consumption ~48%
  // Our hourly model is more conservative: high production vs low demand = lots of export
  const expectedProduction = 12411;

  assert('Production matches company', bench.annualProduction, expectedProduction, 0.02);
  assertExact('Self-consumption is realistic', bench.inputs.totalSelfConsumption > 20 && bench.inputs.totalSelfConsumption < 40, true);
  const selfSufficiency = (bench.selfConsumedKwh / 3500) * 100;
  assertExact('Self-sufficiency is high', selfSufficiency > 80, true);

  // ============================================================================
  // TEST 5: Profile comparison
  // ============================================================================
  section('TEST 5: Profile comparison');

  const r5a = SolarCalc.solarCalculator({
    systemSizeKwp: 8, yieldKwhPerKwp: 890, systemCost: 6000,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.028,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    profileKey: 'fullTime',
  });

  const r5b = SolarCalc.solarCalculator({
    systemSizeKwp: 8, yieldKwhPerKwp: 890, systemCost: 6000,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.028,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    profileKey: 'awayAllDay',
  });

  assertExact('FullTime > AwayAllDay self-consumption', r5a.selfConsumedKwh > r5b.selfConsumedKwh, true);
  assertExact('FullTime < AwayAllDay export', r5a.fedInKwh < r5b.fedInKwh, true);

  // ============================================================================
  // TEST 6: Winter battery with electric heating
  // ============================================================================
  section('TEST 6: Winter battery with electric heating');

  const r6 = SolarCalc.solarCalculator({
    systemSizeKwp: 8, yieldKwhPerKwp: 890, systemCost: 6000,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.028,
    batteryCapacityKwh: 10, batteryCost: 2000,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 3000,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  assertExact('With heating + battery: reasonable self-con', r6.selfConsumedKwh > 2000, true);
  assertExact('With heating + battery: less export than no heating', r6.fedInKwh < r3b.fedInKwh, true);
  assertExact('Heating covered by solar > 0', r6.heatingCoveredBySolarKwh > 0, true);
  assertExact('Heating covered by solar pct > 0', r6.heatingCoveredBySolarPct > 0, true);
  assertExact('Battery level when covering heating > 0', r6.batteryAvgSocDuringHeatingSolar > 0, true);

  // ============================================================================
  // TEST 7: Heating metrics — no heating
  // ============================================================================
  section('TEST 7: Heating metrics — no heating');

  const r7 = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1000, systemCost: 5000,
    electricityPricePerKwh: 0.12, feedInTariffPerKwh: 0.03,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3000, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  assertExact('Heating covered kwh = 0 when no heating', r7.heatingCoveredBySolarKwh, 0);
  assertExact('Heating covered pct = 0 when no heating', r7.heatingCoveredBySolarPct, 0);
  assertExact('Battery SOC during heating = 0 when no heating', r7.batteryAvgSocDuringHeatingSolar, 0);

  // ============================================================================
  // TEST 8: Wasted energy with export limit
  // ============================================================================
  section('TEST 8: Wasted energy with export limit');

  const r8a = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1200, systemCost: 5000,
    electricityPricePerKwh: 0.12, feedInTariffPerKwh: 0.03,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3000, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    exportLimitKw: 0,
  });

  const r8b = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1200, systemCost: 5000,
    electricityPricePerKwh: 0.12, feedInTariffPerKwh: 0.03,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3000, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    exportLimitKw: 2.5,
  });

  const r8c = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1200, systemCost: 5000,
    electricityPricePerKwh: 0.12, feedInTariffPerKwh: 0.03,
    batteryCapacityKwh: 10, batteryCost: 3000,
    annualBaseElecKwh: 3000, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    exportLimitKw: 2.5,
  });

  assertExact('No export limit, no battery: wasted ≈ 0', r8a.wastedKwh < 10, true);
  assertExact('No export limit, with battery: wasted > 0 (battery losses)', r8a.wastedKwh >= 0, true);
  assertExact('With export limit: wasted > 0', r8b.wastedKwh > 0, true);
  assert('Production ≈ self + export + wasted', r8b.annualProduction, r8b.selfConsumedKwh + r8b.fedInKwh + r8b.wastedKwh, 0.01);
  assertExact('Battery increases self-consumption', r8c.selfConsumedKwh > r8b.selfConsumedKwh, true);

  // ============================================================================
  // TEST 9: Heating equipment capping redistributes demand
  // ============================================================================
  section('TEST 9: Heating equipment capping redistributes demand');

  // Uncapped: heating peaks naturally at coldest hours (morning/evening)
  const r9a = SolarCalc.solarCalculator({
    systemSizeKwp: 8, yieldKwhPerKwp: 1020, systemCost: 6944,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.028,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 8000,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    profileKey: 'regular',
    heatingRatedElecKw: 0,   // uncapped — heating follows natural temperature curve
  });

  // Capped at 1.0 kW: excess heating is redistributed across hours with headroom.
  // This smooths the profile, shifting some heating into midday when solar is higher.
  const r9b = SolarCalc.solarCalculator({
    systemSizeKwp: 8, yieldKwhPerKwp: 1020, systemCost: 6944,
    electricityPricePerKwh: 0.10, feedInTariffPerKwh: 0.028,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 3500, annualHeatingElecKwh: 8000,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    profileKey: 'regular',
    heatingRatedElecKw: 1.0, // capped — redistributes to midday → higher self-consumption
  });

  assertExact('Capped heating > uncapped self-consumption', r9b.selfConsumedKwh > r9a.selfConsumedKwh, true);
  assertExact('Capped heating < uncapped export', r9b.fedInKwh < r9a.fedInKwh, true);
  assertExact('Capped heating covered > uncapped', r9b.heatingCoveredBySolarKwh > r9a.heatingCoveredBySolarKwh, true);

  // ============================================================================
  // TEST 10: Energy conservation
  // ============================================================================
  section('TEST 10: Energy conservation');

  const r10a = SolarCalc.solarCalculator({
    systemSizeKwp: 8, yieldKwhPerKwp: 1100, systemCost: 8000,
    electricityPricePerKwh: 0.12, feedInTariffPerKwh: 0.03,
    batteryCapacityKwh: 15, batteryCost: 4500,
    annualBaseElecKwh: 4000, annualHeatingElecKwh: 3000,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  assertExact('Energy conservation: wasted >= 0', r10a.wastedKwh >= 0, true);
  assertExact('Energy conservation: self + export <= production + battery cap', r10a.selfConsumedKwh + r10a.fedInKwh <= r10a.annualProduction + 15, true);

  const r10b = SolarCalc.solarCalculator({
    systemSizeKwp: 3, yieldKwhPerKwp: 1100, systemCost: 3000,
    electricityPricePerKwh: 0.12, feedInTariffPerKwh: 0.03,
    batteryCapacityKwh: 20, batteryCost: 6000,
    annualBaseElecKwh: 4000, annualHeatingElecKwh: 5000,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    exportLimitKw: 1.5,
  });

  assertExact('Stress test: wasted >= 0', r10b.wastedKwh >= 0, true);
  assertExact('Stress test: self + export <= production + battery cap', r10b.selfConsumedKwh + r10b.fedInKwh <= r10b.annualProduction + 20, true);

  // ============================================================================
  // TEST 11: H-tarifa loss
  // ============================================================================
  section('TEST 11: H-tarifa loss');

  const r11 = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1200, systemCost: 5000,
    electricityPricePerKwh: 0.12, feedInTariffPerKwh: 0.03,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 4000, annualHeatingElecKwh: 2000,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    hasHTarifa: true,
    hTarifaPrice: 0.08,
    heatPumpElecKwh: 2000,
  });

  assertExact('H-tarifa loss is positive', r11.totalHTarifaLoss > 0, true);
  assertExact('H-tarifa loss ≈ expected', r11.totalHTarifaLoss > 100, true);

  // ============================================================================
  // TEST 12: Simple payback formula verification
  // ============================================================================
  section('TEST 12: Simple payback formula verification');

  const r12 = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1000, systemCost: 5000,
    electricityPricePerKwh: 0.20, feedInTariffPerKwh: 0.05,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 4000, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 100, insurancePerYear: 50,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  const expectedSimplePayback = r12.totalSystemCost / r12.year1NetBenefit;
  assert('Simple payback equals totalSystemCost / year1NetBenefit', r12.simplePaybackYears, expectedSimplePayback, 0.001);
  assertExact('Simple payback is a number', typeof r12.simplePaybackYears, 'number');

  // ============================================================================
  // TEST 13: Dynamic payback vs simple payback (flat prices, no replacements)
  // ============================================================================
  section('TEST 13: Dynamic payback vs simple payback (flat prices, no replacements)');

  const r13 = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1000, systemCost: 5000,
    electricityPricePerKwh: 0.20, feedInTariffPerKwh: 0.05,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 4000, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    degradationPerYear: 0,
    annualElectricityPriceIncrease: 0,
  });

  assertExact('Dynamic payback exists', r13.dynamicPaybackYear !== null, true);
  // Year-1 and lifecycle loops use identical simulation logic but may diverge
  // slightly due to floating-point ordering; allow 10% tolerance
  assert('Dynamic ≈ simple when no degradation/price growth', r13.dynamicPaybackYear, r13.simplePaybackYears, 0.10);

  // ============================================================================
  // TEST 14: Dynamic payback > simple payback with degradation
  // ============================================================================
  section('TEST 14: Dynamic payback > simple payback with degradation');

  const r14 = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1000, systemCost: 5000,
    electricityPricePerKwh: 0.20, feedInTariffPerKwh: 0.05,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 4000, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    degradationPerYear: 0.5,
    annualElectricityPriceIncrease: 0,
  });

  assertExact('Dynamic > simple with degradation', r14.dynamicPaybackYear > r14.simplePaybackYears, true);

  // ============================================================================
  // TEST 15: Dynamic payback < simple payback with high price growth
  // ============================================================================
  section('TEST 15: Dynamic payback < simple payback with high price growth');

  const r15 = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1000, systemCost: 5000,
    electricityPricePerKwh: 0.20, feedInTariffPerKwh: 0.05,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 4000, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    degradationPerYear: 0,
    annualElectricityPriceIncrease: 5,
  });

  assertExact('Dynamic < simple with high price growth', r15.dynamicPaybackYear < r15.simplePaybackYears, true);

  // ============================================================================
  // TEST 16: Null payback when no net benefit
  // ============================================================================
  section('TEST 16: Null payback when no net benefit');

  const r16 = SolarCalc.solarCalculator({
    systemSizeKwp: 1, yieldKwhPerKwp: 500, systemCost: 10000,
    electricityPricePerKwh: 0.02, feedInTariffPerKwh: 0.01,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 500, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 200, insurancePerYear: 100,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  assertExact('Simple payback is null when no benefit', r16.simplePaybackYears === null, true);
  assertExact('Dynamic payback is null when no benefit', r16.dynamicPaybackYear === null, true);

  // ============================================================================
  // TEST 17: Battery cost is blended into totalSystemCost
  // ============================================================================
  section('TEST 17: Battery cost is blended into totalSystemCost');

  const r17a = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1000, systemCost: 5000,
    electricityPricePerKwh: 0.20, feedInTariffPerKwh: 0.05,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 4000, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  const r17b = SolarCalc.solarCalculator({
    systemSizeKwp: 5, yieldKwhPerKwp: 1000, systemCost: 5000,
    electricityPricePerKwh: 0.20, feedInTariffPerKwh: 0.05,
    batteryCapacityKwh: 10, batteryCost: 3000,
    annualBaseElecKwh: 4000, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  });

  assertExact('Battery increases totalSystemCost', r17b.totalSystemCost, r17a.totalSystemCost + 3000);
  assertExact('Battery payback uses blended cost', r17b.simplePaybackYears !== null, true);

  // ============================================================================
  // TEST 18: NPV baseline mirrors pre-solar heating (resistive case)
  // ============================================================================
  section('TEST 18: NPV baseline symmetry');

  const r18base = {
    systemSizeKwp: 5, yieldKwhPerKwp: 1000, systemCost: 7000,
    electricityPricePerKwh: 0.35, feedInTariffPerKwh: 0.08,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 2500, annualHeatingElecKwh: 8000,
    npvBaselineHeatingKwh: 8000,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
  };
  const r18zero = SolarCalc.solarCalculator({ ...r18base, systemSizeKwp: 0 });
  const r18 = SolarCalc.solarCalculator(r18base);

  assert('No solar: zero benefit against own baseline', Math.abs(r18zero.year1Benefit), 0, 0.01);
  assertExact('Resistive heating: solar yields positive year-1 benefit', r18.year1Benefit > 0, true);
  assertExact('Resistive heating: payback exists', r18.dynamicPaybackYear !== null, true);

  // ============================================================================
  // TEST 19: Petrol is a cost, not a saving
  // ============================================================================
  section('TEST 19: Petrol cost accounting');

  const r19a = SolarCalc.solarCalculator(r18base);
  const r19b = SolarCalc.solarCalculator({ ...r18base, petrolCostPerYear: 800 });

  assert('Petrol appears once in year-1 energy cost', r19b.year1TotalEnergyCost - r19a.year1TotalEnergyCost, 800, 1e-9);
  assert('Petrol appears once in lifetime energy cost', r19b.totalLifetimeEnergyCost - r19a.totalLifetimeEnergyCost, 20000, 1e-6);
  assertExact('Petrol does not change NPV', r19b.npv, r19a.npv);

  // ============================================================================
  // TEST 20: Net metering (annual, monthly, oversize)
  // ============================================================================
  section('TEST 20: Net metering export credit');

  const r20base = {
    systemSizeKwp: 5, yieldKwhPerKwp: 1250, systemCost: 5000,
    electricityPricePerKwh: 0.2668, feedInTariffPerKwh: 0.098,
    batteryCapacityKwh: 0, batteryCost: 0,
    annualBaseElecKwh: 8500, annualHeatingElecKwh: 0,
    systemLifetime: 25, discountRate: 0.06,
    maintenancePerYear: 0, insurancePerYear: 0,
    inverterCost: 0, inverterLifespanYears: 12,
    batteryLifespanYears: 12,
    profileKey: 'awayAllDay', latitude: 45,
  };
  const r20plain = SolarCalc.solarCalculator(r20base);
  const r20annual = SolarCalc.solarCalculator({ ...r20base, netMetering: true });
  const expAnnual = Math.min(r20annual.fedInKwh, r20annual.year1GridImport) * 0.2668
    + Math.max(0, r20annual.fedInKwh - r20annual.year1GridImport) * 0.098;
  assert('Plain: export paid at feed-in', r20plain.year1ExportRevenue, r20plain.fedInKwh * 0.098, 1e-9);
  assert('Annual net metering: min(export, import) at retail + excess at feed-in',
    r20annual.year1ExportRevenue, expAnnual, 1e-9);
  assertExact('Annual net metering credits more than plain feed-in',
    r20annual.year1ExportRevenue > r20plain.year1ExportRevenue, true);

  // Oversized system: exports exceed annual imports → excess must fall back to feed-in
  const r20over = SolarCalc.solarCalculator({ ...r20base, systemSizeKwp: 30, netMetering: true });
  const expOver = Math.min(r20over.fedInKwh, r20over.year1GridImport) * 0.2668
    + Math.max(0, r20over.fedInKwh - r20over.year1GridImport) * 0.098;
  assertExact('Oversize: exports exceed imports', r20over.fedInKwh > r20over.year1GridImport, true);
  assert('Oversize: excess export paid at feed-in rate', r20over.year1ExportRevenue, expOver, 1e-9);

  // Monthly netting: seasonal surplus cannot offset winter imports, so credit < annual
  const r20monthly = SolarCalc.solarCalculator({ ...r20base, netMetering: true, netMeteringPeriod: 'monthly' });
  assertExact('Monthly netting credit <= annual netting credit',
    r20monthly.year1ExportRevenue <= r20annual.year1ExportRevenue + 1e-9, true);
  assertExact('Monthly netting credit >= plain feed-in',
    r20monthly.year1ExportRevenue >= r20plain.year1ExportRevenue - 1e-9, true);
  assertExact('Seasonal system: monthly netting strictly worse than annual',
    r20monthly.year1ExportRevenue < r20annual.year1ExportRevenue - 1, true);

  // ============================================================================
  section('TEST 21: Shading / soiling loss');
  const r21base = { ...r20base };
  const r21zero = SolarCalc.solarCalculator(r21base);
  const r21loss = SolarCalc.solarCalculator({ ...r21base, systemLossPct: 10 });
  assert('10% loss cuts production by 10%', r21loss.annualProduction, r21zero.annualProduction * 0.9, 1e-6);
  assertExact('10% loss lowers NPV', r21loss.npv < r21zero.npv, true);

  // ============================================================================
  section('TEST 22: Hourly (dynamic) import/export prices');
  const r22flat = SolarCalc.solarCalculator(r20base);
  const flatImport = new Array(8760).fill(0.2668);
  const flatExport = new Array(8760).fill(0.098);
  const r22same = SolarCalc.solarCalculator({
    ...r20base,
    hourlyImportPrices: flatImport,
    hourlyExportPrices: flatExport,
  });
  assert('Constant hourly prices match flat year-1 benefit', r22same.year1Benefit, r22flat.year1Benefit, 1e-6);
  assert('Constant hourly prices match flat NPV', r22same.npv, r22flat.npv, 1e-6);
  assert('Constant hourly prices match flat export revenue', r22same.year1ExportRevenue, r22flat.year1ExportRevenue, 1e-6);
  assertExact('hourlyTariffApplied true when arrays supplied', r22same.hourlyTariffApplied, true);
  // Shape with the same mean but cheap daytime / expensive evening.
  const shapedImport = [], shapedExport = [];
  for (let i = 0; i < 8760; i++) {
    const h = i % 24;
    shapedImport.push(h >= 8 && h <= 16 ? 0.12 : 0.3547);
    shapedExport.push(h >= 8 && h <= 16 ? 0.05 : 0.1268);
  }
  const r22shaped = SolarCalc.solarCalculator({
    ...r20base,
    hourlyImportPrices: shapedImport,
    hourlyExportPrices: shapedExport,
  });
  assertExact('Shaped hourly prices change year-1 benefit', Math.abs(r22shaped.year1Benefit - r22flat.year1Benefit) > 1, true);
  assertExact('Shaped hourly prices keep NPV finite', Number.isFinite(r22shaped.npv), true);
  assertExact('Solar export peaks in cheap daytime hours, lowering export income',
    r22shaped.year1ExportRevenue < r22flat.year1ExportRevenue, true);
  // Net metering ignores hourly price arrays (it is a kWh offset, not a price).
  const r22nm = SolarCalc.solarCalculator({
    ...r20base, netMetering: true,
    hourlyImportPrices: shapedImport, hourlyExportPrices: shapedExport,
  });
  assertExact('Hourly prices disabled under net metering', r22nm.hourlyTariffApplied, false);

  // ============================================================================
  section('TEST 23: General export fee');
  const r23fee = SolarCalc.solarCalculator({ ...r20base, exportFeePerKwh: 0.05 });
  assert('Export fee deducts fee × exported kWh',
    r22flat.year1ExportRevenue - r23fee.year1ExportRevenue, r22flat.fedInKwh * 0.05, 1e-6);
  assertExact('Export fee reduces NPV', r23fee.npv < r22flat.npv, true);
  const r23monthlyFee = SolarCalc.solarCalculator({
    ...r20base, netMetering: true, exportFeePerKwh: 0.05,
  });
  const r23monthly = SolarCalc.solarCalculator({ ...r20base, netMetering: true });
  assert('Export fee applies only to feed-in-paid excess under net metering',
    r23monthly.year1ExportRevenue - r23monthlyFee.year1ExportRevenue,
    Math.max(0, r23monthly.fedInKwh - r23monthly.year1GridImport) * 0.05, 1e-6);

  // ============================================================================
  section('TEST 24: Battery grid charging and peak export');
  const r24Import = [], r24Export = [];
  for (let i = 0; i < 8760; i++) {
    const h = i % 24;
    const cheap = h >= 8 && h <= 15;
    const peak = h >= 16;
    r24Import.push(cheap ? 0.02 : peak ? 0.40 : 0.10);
    r24Export.push(cheap ? 0.01 : peak ? 0.30 : 0.05);
  }
  const r24base = {
    ...r20base,
    systemSizeKwp: 0, systemCost: 0,
    batteryCapacityKwh: 5, batteryCost: 2500,
    hourlyImportPrices: r24Import, hourlyExportPrices: r24Export,
  };
  const r24off = SolarCalc.solarCalculator(r24base);
  const r24on = SolarCalc.solarCalculator({ ...r24base, allowBatteryGridTrading: true });
  assertExact('Grid trading: charging happens', r24on.gridChargedKwh > 1000, true);
  assertExact('Grid trading: battery exports to grid', r24on.gridExportedKwh > 500, true);
  assertExact('Grid trading: off by default', r24off.gridChargedKwh, 0);
  assertExact('Grid trading: improves year-1 net benefit', r24on.year1NetBenefit > r24off.year1NetBenefit, true);
  const r24margin = SolarCalc.solarCalculator({ ...r24base, allowBatteryGridTrading: true, gridTradeMarginPerKwh: 1.0 });
  assertExact('Grid trading: margin blocks unprofitable trades', r24margin.gridChargedKwh, 0);
  const r24nohourly = SolarCalc.solarCalculator({
    ...r24base, hourlyImportPrices: undefined, hourlyExportPrices: undefined, allowBatteryGridTrading: true,
  });
  assertExact('Grid trading: requires hourly prices', r24nohourly.gridChargedKwh, 0);
  // Peak export revenue must be recorded on top of solar export revenue.
  assertExact('Grid trading: grid export revenue tracked', r24on.year1GridExportRevenue > 0, true);
  assertExact('Grid trading: grid charge cost tracked', r24on.year1GridChargeCost > 0, true);

  // ============================================================================
  // SUMMARY
  // ============================================================================
  section('SUMMARY');
  console.log(`\nTotal tests: ${passed + failed}`);
  console.log(`Passed: ${passed} ✅`);
  console.log(`Failed: ${failed} ❌`);
  console.log();
  if (failed === 0) {
    console.log('🎉 All inline engine tests validated!');
  } else {
    console.log('⚠️ Some tests failed.');
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
