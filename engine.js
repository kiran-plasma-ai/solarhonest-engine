(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.SolarCalc = factory();
  }
}(typeof self !== "undefined" ? self : this, function () {
// ============================================================================
// Solar Engine v3 — 365-Day Hourly Simulation
// ============================================================================
// Each of the 365 days is simulated hour-by-hour (8,760 timesteps/year).
//
// Key features:
//   • Seasonal curves: solar, heating demand, daylight hours vary smoothly
//   • Weather variability: some days cloudy, some sunny (deterministic)
//   • Weekend/weekday: different load profiles for Sat/Sun vs Mon-Fri
//   • Battery SOC: carries over from one day to the next
//   • Heating: modelled as 24/7 load with morning/evening peaks
//
// Parameter name mapping:
//   systemSizeKwp          → system size in kWp
//   yieldKwhPerKwp         → annual production per kWp
//   annualBaseElecKwh      → base electricity demand (no heating)
//   annualHeatingElecKwh   → heating electricity demand
//   profileKey             → occupancy profile (regular, awayAllDay, etc.)
//   batteryCapacityKwh     → battery capacity
//   batteryEfficiency      → round-trip efficiency (default 0.85)
//   electricityPricePerKwh → retail electricity price
//   feedInTariffPerKwh     → feed-in tariff for export
//   netMetering            → true when exports offset imports at retail (kWh
//                            netting, e.g. Serbia annual reconciliation, Turkey
//                            monthly offsetting); only the excess gets feedIn
//   netMeteringPeriod      → 'annual' (default) or 'monthly' netting bucket
//   netMeteringFeePerKwh   → per-kWh fee deducted from the retail credit for
//                            netted kWh (e.g. Lithuania ESO option 1: 7.26 ct)
//   degradationPerYear     → panel degradation % per year
//   systemLifetime         → analysis period in years
//   discountRate           → NPV discount rate
//   exportLimitKw          → per-phase export limit
//   heatingRatedElecKw     → heating equipment electrical capacity
//   phases                 → number of phases (1 or 3)
//   hasHTarifa             → Hungary H-tarifa discount
//   hTarifaPrice           → H-tarifa discounted price
//   heatPumpElecKwh        → annual heat pump electricity consumption
//
  // --------------------------------------------------------------------------
  // Tunable constants — extracted for maintainability
  // --------------------------------------------------------------------------
  const ENGINE_CONSTANTS = {
    // Seasonal curves
    solarSeasonalAmplitude: 0.60,
    daylightBaseHours: 12,
    daylightAmplitudeHours: 4,
    solsticeDayOfYear: 172,

    // Weather variability (cloud factor)
    cloudStdDev: 0.18,
    cloudMinFactor: 0.50,
    cloudMaxFactor: 1.40,

    // Battery utilization heuristic
    batteryUtilBase: 0.35,
    batteryUtilSlope: 0.55,
    batteryUtilRatioFloor: 0.5,

    // Initial battery state of charge
    batteryInitialSocFraction: 0,

    // Heating building physics
    heatingTAvgWinter: 5,        // °C daily average in winter
    heatingTempAmplitude: 8,     // °C daily swing
    heatingTIndoor: 20,          // °C target indoor temp
    heatingInternalGainsKw: 0.3, // kW from appliances/people
    heatingSolarGainFactor: 0.15,// fraction of solar entering as heat
    heatingUA: 0.5,              // kW/°C building heat-loss coefficient
    heatingTempPeakHour: 15,     // hour of peak outdoor temp (3 PM)

    // Heating equipment capping iterations
    heatingCappingIterations: 5,
    heatingCappingTolerance: 0.001,
  };

  // --------------------------------------------------------------------------
  // Financial helpers
  // --------------------------------------------------------------------------
  function calculateNPV(upfrontCost, yearlyCashFlows, discountRate) {
    let pv = -upfrontCost;
    for (let i = 0; i < yearlyCashFlows.length; i++) {
      pv += yearlyCashFlows[i] / Math.pow(1 + discountRate, i + 1);
    }
    return pv;
  }

  function calculateROI(totalCost, totalBenefit, years) {
    const netProfit = totalBenefit - totalCost;
    const totalRoiPct = totalCost > 0 ? (netProfit / totalCost) * 100 : 0;
    const annualizedRoiPct = totalCost > 0
      ? ((Math.pow((totalBenefit / totalCost), 1 / years) - 1) * 100)
      : 0;
    return { totalRoiPct, annualizedRoiPct };
  }

  // --------------------------------------------------------------------------
  // Seasonal curves (day 0 = Jan 1, day 172 = Jun 21, day 355 = Dec 21)
  // --------------------------------------------------------------------------
  function solarSeasonalFactor(dayOfYear) {
    // Peaks at summer solstice, minimum at winter solstice
    return 1 + ENGINE_CONSTANTS.solarSeasonalAmplitude * Math.cos(2 * Math.PI * (dayOfYear - ENGINE_CONSTANTS.solsticeDayOfYear) / 365);
  }

  function heatingSeasonalFactor(dayOfYear, latitude = 47) {
    // Latitude-dependent heating season
    // 40° → ~6 months, 47° → ~8 months (Hungary: mid-Sep to mid-May), 55° → ~10 months
    const seasonHalfWidth = 95 + (latitude - 40) * 3.5;
    const peakDay = 354; // Dec 21
    const daysFromPeak = ((dayOfYear - peakDay + 365) % 365);
    const winterHalf = Math.min(daysFromPeak, 365 - daysFromPeak);
    if (winterHalf > seasonHalfWidth) return 0;
    return Math.cos((winterHalf / seasonHalfWidth) * (Math.PI / 2));
  }

  function daylightHours(dayOfYear) {
    // 8 h in winter, 16 h in summer
    return ENGINE_CONSTANTS.daylightBaseHours + ENGINE_CONSTANTS.daylightAmplitudeHours * Math.cos(2 * Math.PI * (dayOfYear - ENGINE_CONSTANTS.solsticeDayOfYear) / 365);
  }

  function isWeekend(dayOfYear) {
    // Jan 1 2024 was a Monday
    const dow = (dayOfYear + 1) % 7;
    return dow === 6 || dow === 0; // Saturday or Sunday
  }

  // --------------------------------------------------------------------------
  // Weather — deterministic pseudo-random cloud factor
  // --------------------------------------------------------------------------
  function hashFloat(n) {
    let x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function cloudFactor(dayOfYear) {
    // Moderate daily variation: mostly 0.65–1.35, occasional outliers
    // NOTE: When monthlySolarFrac is provided, cloudFactor is NOT applied because
    // the monthly fractions already include average cloud cover, snow, and soiling.
    const h1 = hashFloat(dayOfYear);
    const h2 = hashFloat(dayOfYear + 1000);
    // Box-Muller normal approximation
    const normal = Math.sqrt(-2 * Math.log(h1 + 0.001)) * Math.cos(2 * Math.PI * h2);
    const factor = 1.0 + normal * ENGINE_CONSTANTS.cloudStdDev;
    return Math.max(ENGINE_CONSTANTS.cloudMinFactor, Math.min(ENGINE_CONSTANTS.cloudMaxFactor, factor));
  }

  function dayOfYearToMonth(dayOfYear) {
    // day 0 = Jan 1, day 364 = Dec 31
    const monthStartDays = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    for (let m = 11; m >= 0; m--) {
      if (dayOfYear >= monthStartDays[m]) return m + 1; // 1-indexed month
    }
    return 1;
  }

  function dailySolarFromFrac(dayOfYear, monthlyFrac, annualProduction) {
    // Use realistic monthly fractions (PVGIS-derived, already includes winter penalties)
    // with day-to-day cloud variability on top. The monthly total stays correct on average
    // because cloudFactor has mean 1.0, but individual days vary (some sunny, some overcast).
    const cf = cloudFactor(dayOfYear);
    if (monthlyFrac && monthlyFrac['1'] != null) {
      const month = dayOfYearToMonth(dayOfYear);
      const monthKey = String(month);
      const frac = monthlyFrac[monthKey] || 0;
      const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
      return (annualProduction * frac) / daysInMonth * cf;
    }
    // Legacy synthetic curve (deprecated — kept for backward compat)
    const sf = solarSeasonalFactor(dayOfYear);
    return (annualProduction / 365) * sf * cf;
  }

  function decemberDailySolar(monthlyFrac, annualProduction) {
    // Typical December day = monthly average (PVGIS + snow/soiling penalties already baked in)
    if (monthlyFrac && monthlyFrac['12'] != null) {
      return (annualProduction * monthlyFrac['12']) / 31;
    }
    // Legacy fallback
    const winterDay = 355;
    return (annualProduction / 365) * solarSeasonalFactor(winterDay) * cloudFactor(winterDay);
  }

  // --------------------------------------------------------------------------
  // Hourly load profiles (normalized, sum = 1.0)
  // --------------------------------------------------------------------------
  const WEEKDAY_PROFILES = {
    regular:      [0.025,0.020,0.015,0.010,0.010,0.020,0.040,0.055,0.050,0.040,0.035,0.040,0.040,0.035,0.030,0.030,0.035,0.050,0.065,0.075,0.070,0.055,0.045,0.035],
    awayAllDay:   [0.020,0.015,0.010,0.005,0.005,0.010,0.030,0.060,0.055,0.020,0.015,0.015,0.015,0.015,0.015,0.015,0.025,0.060,0.085,0.090,0.085,0.060,0.045,0.030],
    workFromHome: [0.025,0.020,0.015,0.010,0.010,0.020,0.040,0.055,0.055,0.050,0.050,0.050,0.050,0.045,0.040,0.040,0.045,0.055,0.065,0.070,0.065,0.050,0.040,0.030],
    fullTime:     [0.030,0.025,0.020,0.015,0.015,0.025,0.040,0.050,0.050,0.050,0.050,0.050,0.050,0.050,0.045,0.045,0.050,0.060,0.070,0.075,0.070,0.055,0.045,0.035],
    retired:      [0.025,0.020,0.015,0.010,0.010,0.020,0.040,0.055,0.055,0.050,0.050,0.050,0.050,0.045,0.040,0.040,0.045,0.055,0.065,0.070,0.065,0.050,0.040,0.030],
    weekendOnly:  [0.015,0.010,0.005,0.005,0.005,0.010,0.020,0.030,0.030,0.025,0.020,0.020,0.020,0.020,0.020,0.020,0.025,0.035,0.045,0.050,0.045,0.035,0.025,0.020],
  };

  const WEEKEND_PROFILES = {
    regular:      [0.030,0.025,0.020,0.015,0.015,0.025,0.040,0.055,0.060,0.055,0.050,0.050,0.050,0.045,0.040,0.040,0.045,0.060,0.075,0.080,0.075,0.060,0.045,0.035],
    awayAllDay:   [0.020,0.015,0.010,0.005,0.005,0.010,0.025,0.050,0.060,0.055,0.050,0.050,0.050,0.045,0.040,0.040,0.045,0.065,0.085,0.090,0.080,0.060,0.045,0.030],
    workFromHome: [0.025,0.020,0.015,0.010,0.010,0.020,0.040,0.055,0.060,0.055,0.050,0.050,0.050,0.045,0.040,0.040,0.045,0.060,0.075,0.080,0.075,0.060,0.045,0.035],
    fullTime:     [0.030,0.025,0.020,0.015,0.015,0.025,0.040,0.050,0.055,0.055,0.055,0.055,0.055,0.050,0.045,0.045,0.050,0.065,0.075,0.080,0.075,0.060,0.045,0.035],
    retired:      [0.025,0.020,0.015,0.010,0.010,0.020,0.040,0.055,0.060,0.055,0.050,0.050,0.050,0.045,0.040,0.040,0.045,0.060,0.075,0.080,0.075,0.060,0.045,0.035],
    weekendOnly:  [0.030,0.025,0.020,0.015,0.015,0.025,0.040,0.055,0.060,0.055,0.050,0.050,0.050,0.045,0.040,0.040,0.045,0.060,0.075,0.080,0.075,0.060,0.045,0.035],
  };

  // --------------------------------------------------------------------------
  // Heating profile generator — building physics
  // --------------------------------------------------------------------------
  // Heat loss driven by outdoor temperature (min ~3 AM, max ~3 PM).
  // Solar gains through windows reduce heating need during daylight.
  // Internal gains (appliances, people) provide constant baseline heat.
  function generateHeatingHourlyProfile(dayOfYear, dailyHeating, solarProfile,
                                        heatingRatedElecKw) {
    if (dailyHeating <= 0) return new Array(24).fill(0);

    // Outdoor temperature cycle: min at 3 AM, max at 3 PM
    const T_avg = ENGINE_CONSTANTS.heatingTAvgWinter;
    const A = ENGINE_CONSTANTS.heatingTempAmplitude;
    const T_indoor = ENGINE_CONSTANTS.heatingTIndoor;
    const internalGainsKw = ENGINE_CONSTANTS.heatingInternalGainsKw;
    const solarGainFactor = ENGINE_CONSTANTS.heatingSolarGainFactor;
    const UA = ENGINE_CONSTANTS.heatingUA;
    const heatLoss = [];
    for (let h = 0; h < 24; h++) {
      const t_out = T_avg + A * Math.cos(2 * Math.PI * (h - ENGINE_CONSTANTS.heatingTempPeakHour) / 24);
      heatLoss.push(Math.max(0, (T_indoor - t_out) * UA));
    }

    // Solar gains reduce heating need during sunny hours
    const solarGains = solarProfile.map(p => p * solarGainFactor);

    // Net heating need before normalization
    let rawNeed = [];
    for (let h = 0; h < 24; h++) {
      rawNeed.push(Math.max(0, heatLoss[h] - solarGains[h] - internalGainsKw));
    }

    const rawSum = rawNeed.reduce((a, b) => a + b, 0);
    if (rawSum <= 0) return new Array(24).fill(dailyHeating / 24);

    // Normalize to daily heating total
    let profile = rawNeed.map(v => v / rawSum * dailyHeating);

    // If rated power given, cap each hour at rated power and redistribute
    // excess to other hours. This preserves the physics-based diurnal shape
    // (more heating in cold morning/evening, less at midday) while respecting
    // equipment capacity — unlike the old model that dumped everything into
    // the single coldest hours, making solar coverage near zero.
    if (heatingRatedElecKw > 0) {
      let capped = rawNeed.map(v => v / rawSum * dailyHeating);
      for (let iter = 0; iter < ENGINE_CONSTANTS.heatingCappingIterations; iter++) {
        let excess = 0;
        let headroomHours = 0;
        for (let h = 0; h < 24; h++) {
          if (capped[h] > heatingRatedElecKw) {
            excess += capped[h] - heatingRatedElecKw;
            capped[h] = heatingRatedElecKw;
          } else if (capped[h] < heatingRatedElecKw) {
            headroomHours++;
          }
        }
        if (excess < ENGINE_CONSTANTS.heatingCappingTolerance || headroomHours === 0) break;
        const addPerHour = excess / headroomHours;
        for (let h = 0; h < 24; h++) {
          if (capped[h] < heatingRatedElecKw) {
            capped[h] = Math.min(heatingRatedElecKw, capped[h] + addPerHour);
          }
        }
      }
      profile = capped;
    }

    return profile;
  }

  function normalizeProfile(profile) {
    const sum = profile.reduce((a, b) => a + b, 0);
    return profile.map(v => v / sum);
  }

  function getBaseProfile(profileKey, weekend) {
    const key = profileKey || 'regular';
    const raw = weekend
      ? (WEEKEND_PROFILES[key] || WEEKEND_PROFILES.regular)
      : (WEEKDAY_PROFILES[key] || WEEKDAY_PROFILES.regular);
    return normalizeProfile(raw);
  }

  // --------------------------------------------------------------------------
  // Hourly solar profile: half-sine during daylight hours
  // --------------------------------------------------------------------------
  function generateSolarHourlyProfile(daylight, dailyEnergy) {
    const sunrise = 12 - daylight / 2;
    const sunset = 12 + daylight / 2;
    const peakPower = dailyEnergy * Math.PI / (2 * daylight);
    const profile = new Array(24).fill(0);
    if (daylight > 0 && dailyEnergy > 0) {
      for (let h = 0; h < 24; h++) {
        if (h >= sunrise && h <= sunset) {
          const t = (h - sunrise) / daylight;
          profile[h] = Math.max(0, Math.sin(t * Math.PI) * peakPower);
        }
      }
      // Normalize so the 24 samples sum to the daily target exactly —
      // otherwise the discretization residual is booked as fake "curtailed" energy.
      const sum = profile.reduce((a, b) => a + b, 0);
      if (sum > 0) {
        const scale = dailyEnergy / sum;
        for (let h = 0; h < 24; h++) profile[h] *= scale;
      }
    }
    return profile;
  }

  // --------------------------------------------------------------------------
  // Simulate one day hour-by-hour
  // --------------------------------------------------------------------------
  function simulateDay(dayOfYear, dailySolar, dailyBase, dailyHeating,
                       batteryCap, batteryEff, startSoc, profKey, exportLimitKw,
                       heatingRatedElecKw, phases, latitude,
                       hourlyPrices = null, exportFeePerKwh = 0, importPriceFactor = 1) {
    const effectiveExportLimit = exportLimitKw * (phases || 1);
    const daylight = daylightHours(dayOfYear);
    const solarProfile = generateSolarHourlyProfile(daylight, dailySolar);
    const baseProfileNorm = getBaseProfile(profKey, isWeekend(dayOfYear));
    const baseProfile = baseProfileNorm.map(f => f * dailyBase);

    const heatingProfile = generateHeatingHourlyProfile(
      dayOfYear, dailyHeating, solarProfile, heatingRatedElecKw
    );

    let soc = startSoc;
    let directSelfCon = 0;
    let batteryDischarge = 0;
    let batteryCharge = 0;
    let exportEnergy = 0;
    let gridImport = 0;
    let importCost = 0;
    let exportRevenueValue = 0;
    let gridChargeEnergy = 0;
    let gridExportEnergy = 0;
    let gridChargeCost = 0;
    let gridExportRevenue = 0;
    const hourBase = dayOfYear * 24;
    // Daily price thresholds for optional grid trading. The battery may buy at
    // the day's cheapest import hours and/or sell at the day's best export hours
    // only when the round-trip spread clears the configured margin.
    let gridTradeActive = false;
    let gridTradeAllowExport = false;
    let dayMinImport = Infinity;
    let dayAvgImport = 0;
    let dayMaxExport = -Infinity;
    if (hourlyPrices && hourlyPrices.gridTrading && batteryCap > 0) {
      for (let h = 0; h < 24; h++) {
        const idx = hourBase + h;
        const imp = Math.max(0, hourlyPrices.importPrices[idx]) * importPriceFactor;
        const exp = Math.max(0, hourlyPrices.exportPrices[idx] - exportFeePerKwh);
        if (imp < dayMinImport) dayMinImport = imp;
        dayAvgImport += imp / 24;
        if (exp > dayMaxExport) dayMaxExport = exp;
      }
      const margin = hourlyPrices.tradeMargin || 0;
      // Buying at the day's cheapest hours is only assumed to pay off if it
      // undercuts the day's average import price after round-trip losses; selling
      // requires the best export price to clear the same bar. This avoids
      // triggering trades on days where a small import spread cannot cover
      // efficiency losses and household demand timing.
      const selfArb = dayAvgImport * batteryEff > dayMinImport + margin;
      const exportArb = dayMaxExport * batteryEff > dayMinImport + margin;
      gridTradeActive = selfArb || exportArb;
      gridTradeAllowExport = exportArb;
    }
    let heatingGridImport = 0;
    let heatingCoveredBySolar = 0;
    let batterySocHeatingSum = 0;
    let heatingSolarHourCount = 0;
    let batterySocAllHeatingSum = 0;
    let totalHeatingHours = 0;
    let batterySocWinterHeatingSum = 0;
    let winterHeatingHours = 0;

    for (let h = 0; h < 24; h++) {
      const solar = solarProfile[h];
      const base = baseProfile[h];
      const heating = heatingProfile[h];
      const demand = base + heating;

      // Track battery SOC during ALL heating hours (0 when empty)
      if (heating > 0 && batteryCap > 0) {
        batterySocAllHeatingSum += soc;
        totalHeatingHours++;
        // Winter = significant heating demand (>50% of peak), when battery charging is hardest
        if (heatingSeasonalFactor(dayOfYear, latitude) >= 0.5) {
          batterySocWinterHeatingSum += soc;
          winterHeatingHours++;
        }
      }
      const direct = Math.min(solar, demand);
      directSelfCon += direct;

      // Track how much of heating demand is covered by direct solar
      if (demand > 0 && heating > 0) {
        const heatingFraction = heating / demand;
        heatingCoveredBySolar += direct * heatingFraction;
      }

      const excess = solar - direct;
      const deficit = demand - direct;
      let dischargeToHeating = 0;

      let remainingExcess = excess;

      if (remainingExcess > 0 && batteryCap > 0) {
        const charge = Math.max(0, Math.min(remainingExcess, batteryCap - soc));
        soc += charge;
        batteryCharge += charge;
        remainingExcess -= charge;
      }

      let hourExport = 0;
      if (remainingExcess > 0) {
        const limit = effectiveExportLimit > 0 ? effectiveExportLimit : remainingExcess;
        hourExport = Math.min(remainingExcess, limit);
        exportEnergy += hourExport;
      }

      let hourGridImport = 0;
      if (deficit > 0 && batteryCap > 0) {
        const available = soc * batteryEff;
        const discharge = Math.min(deficit, available);
        const gridPortion = deficit - discharge;
        // Track battery SOC BEFORE discharge (more meaningful metric)
        if (demand > 0 && heating > 0) {
          dischargeToHeating = discharge * (heating / demand);
          heatingCoveredBySolar += dischargeToHeating;
          heatingGridImport += gridPortion * (heating / demand);
          if (dischargeToHeating > 0) {
            batterySocHeatingSum += soc;
            heatingSolarHourCount++;
          }
        }
        soc -= discharge / batteryEff;
        batteryDischarge += discharge;
        gridImport += gridPortion;
        hourGridImport = gridPortion;
      } else if (deficit > 0) {
        gridImport += deficit;
        hourGridImport = deficit;
        if (demand > 0 && heating > 0) {
          heatingGridImport += deficit * (heating / demand);
        }
      }

      if (hourlyPrices) {
        const idx = hourBase + h;
        const impPrice = Math.max(0, hourlyPrices.importPrices[idx]) * importPriceFactor;
        const expPrice = Math.max(0, hourlyPrices.exportPrices[idx] - exportFeePerKwh);
        if (gridTradeActive && batteryCap > 0) {
          const powerCap = batteryCap * 0.5; // 0.5C heuristic
          const isPeakExport = gridTradeAllowExport && expPrice > 0 && expPrice >= dayMaxExport - 0.005;
          const isCheapImport = impPrice <= dayMinImport + 0.005;
          if (isPeakExport && soc > 0) {
            const deliverable = Math.min(soc * batteryEff, powerCap);
            if (deliverable > 0) {
              soc -= deliverable / batteryEff;
              gridExportEnergy += deliverable;
              gridExportRevenue += deliverable * expPrice;
              exportRevenueValue += deliverable * expPrice;
            }
          } else if (isCheapImport) {
            const room = Math.max(0, batteryCap - soc);
            const qty = Math.min(room, powerCap);
            if (qty > 0) {
              soc += qty;
              gridImport += qty;
              hourGridImport += qty;
              gridChargeEnergy += qty;
              gridChargeCost += qty * impPrice;
            }
          }
        }
        importCost += hourGridImport * impPrice;
        exportRevenueValue += hourExport * expPrice;
      }
    }

    return {
      directSelfCon, batteryDischarge, batteryCharge,
      exportEnergy, gridImport, importCost, exportRevenueValue,
      gridChargeEnergy, gridExportEnergy, gridChargeCost, gridExportRevenue, endSoc: soc,
      heatingCoveredBySolar, batterySocHeatingSum, heatingSolarHourCount,
      heatingGridImport,
      batterySocAllHeatingSum, totalHeatingHours,
      batterySocWinterHeatingSum, winterHeatingHours,
    };
  }

  // --------------------------------------------------------------------------
  // Main calculator
  // --------------------------------------------------------------------------
  const SolarCalc = {
    solarCalculator: function(params) {
      const {
        systemSizeKwp, yieldKwhPerKwp,
        systemCost, electricityPricePerKwh,
        feedInTariffPerKwh,
        batteryCapacityKwh = 0, batteryCost = 0,
        annualElectricityPriceIncrease = 0, degradationPerYear = 0.5,
        systemLifetime = 25,
    discountRate = 0.06,
        annualBaseElecKwh = 0, annualHeatingElecKwh = 0,
        gasKwh = 0, gasPrice = 0, woodKwh = 0,
        petrolCostPerYear = 0,
        pelletPricePerTon = 0, pelletKwhPerTon = 5000,
        profileKey = 'regular',
        batteryEfficiency = 0.85,
        exportLimitKw = 0,
        // Net metering: exported kWh offset grid imports at the retail price;
        // only excess above imports is paid at feedInTariffPerKwh.
        netMetering = false,
        netMeteringPeriod = 'annual',
        netMeteringFeePerKwh = 0,
        // Optional hourly day-ahead price shapes (8760 values, EUR/kWh in year-1 money).
        // Each array's annual mean is expected to equal the stored retail / feed-in
        // value; multi-year runs scale imports with price growth and keep exports flat
        // (same convention as the flat feed-in tariff). Disabled under net metering,
        // which is an annual/monthly kWh offset, not an hourly price.
        hourlyImportPrices = null,
        hourlyExportPrices = null,
        // Per-kWh fee deducted from feed-in export payments (e.g. Dutch
        // terugleverkosten). Applied to feed-in-paid exports; net-metered kWh use
        // netMeteringFeePerKwh instead. Clamped at zero (no negative export bill).
        exportFeePerKwh = 0,
        // Optional battery grid trading with hourly prices: charge from the grid
        // in the day's cheapest hours and export battery power at the day's most
        // expensive export hours, only when the round-trip spread clears the
        // margin. Conservative heuristic (0.5C power limit, perfect same-day
        // knowledge of the price window, no capacity tariff/standing charge).
        allowBatteryGridTrading = false,
        gridTradeMarginPerKwh = 0.05,
        // Combined shading/soiling/inverter-mismatch loss (%), applied to annual production.
        systemLossPct = 0,
        heatingRatedElecKw = 0,
        phases = 1,
        // Lifecycle O&M and replacement costs (new in v3.1)
        maintenancePerYear = 0,
        insurancePerYear = 0,
        inverterCost = 0,
        inverterLifespanYears = 12,
        batteryLifespanYears = 12,
        // H-tarifa (Hungary heat pump discount cancellation)
        hasHTarifa = false,
        hTarifaPrice = 0,
        heatPumpElecKwh = 0,
        latitude = 47,
        // Pre-solar electric heating consumption credited in the NPV baseline
        // at retail price (the user's actual alternative to solar)
        npvBaselineHeatingKwh = 0,
        // Realistic monthly solar fractions (PVGIS-derived, country-specific)
        monthlySolarFrac = null,
      } = params;

      // DESIGN NOTES for the inline v3 engine:
      // - No fixed self-consumption ratio: the hourly simulation decides.
      // - gasKwh / gasPrice / woodKwh / pelletPricePerTon / petrolCostPerYear:
      //   fuel costs ARE included
      //   in totalLifetimeEnergyCost and year1TotalEnergyCost for honest cost
      //   comparison across heating types. They are NOT part of payback/NPV/ROI
      //   (those remain solar-only economics). The heating type choice DOES change
      //   the electricity demand profile: heat pump = high electricity load,
      //   gas/wood = zero electricity load. This is why switching heating types
      //   changes solar results — the system has more or less electricity to cover.
      // - exportLimitKw: multiplied by phase count (exportLimitKw * phases). We assume
      //   balanced 3-phase loads. The UI warns users with heavy single-phase loads
      //   (EV, heat pump) that real-world imbalance may reduce effective export capacity.
      // - heatingElec and baseElec have independent hourly profiles (heating follows
      //   building physics / outdoor temperature; base follows occupancy patterns).
      //   They are summed hour-by-hour, which is the correct approach for dispatch.

      const totalSystemCost = systemCost + batteryCost;
      const lossPct = Math.min(Math.max(Number(systemLossPct) || 0, 0), 50);
      const annualProduction = systemSizeKwp * yieldKwhPerKwp * (1 - lossPct / 100);

      // Value of exported kWh. Plain feed-in by default; under net metering
      // exports offset grid imports at the retail price — annually, or month by
      // month (e.g. Turkey's household monthly offsetting) — and only the surplus
      // beyond the period's imports receives the feed-in rate.
      const feedInNetRate = Math.max(0, feedInTariffPerKwh - exportFeePerKwh);
      const hasHourly = !netMetering
        && Array.isArray(hourlyImportPrices) && hourlyImportPrices.length >= 8760
        && Array.isArray(hourlyExportPrices) && hourlyExportPrices.length >= 8760;
      const hourlyPrices = hasHourly
        ? {
            importPrices: hourlyImportPrices,
            exportPrices: hourlyExportPrices,
            gridTrading: allowBatteryGridTrading === true,
            tradeMargin: Math.max(0, Number(gridTradeMarginPerKwh) || 0),
          }
        : null;
      const nettedRate = (retailPrice) => Math.max(0, retailPrice - netMeteringFeePerKwh);
      const exportRevenue = (exportsKwh, gridImportKwh, retailPrice, exportsByMonth, importsByMonth) => {
        if (!netMetering) return exportsKwh * feedInNetRate;
        if (netMeteringPeriod === 'monthly' && exportsByMonth && importsByMonth) {
          let total = 0;
          for (let m = 0; m < 12; m++) {
            const netted = Math.min(exportsByMonth[m], importsByMonth[m]);
            total += netted * nettedRate(retailPrice) + (exportsByMonth[m] - netted) * feedInNetRate;
          }
          return total;
        }
        const nettedKwh = Math.min(exportsKwh, gridImportKwh);
        return nettedKwh * nettedRate(retailPrice) + (exportsKwh - nettedKwh) * feedInNetRate;
      };

      // Split total demand into base (year-round) and heating (seasonal)
      // These are independent inputs; simply add them for total load.
      const baseElec = annualBaseElecKwh;
      const heatingElec = annualHeatingElecKwh;

      // Pre-compute heating normalization constant
      let heatingNorm = 0;
      for (let d = 0; d < 365; d++) heatingNorm += heatingSeasonalFactor(d, latitude);
      heatingNorm = heatingNorm > 0 ? heatingNorm : 1;

      // --- Year 1 simulation ---
      let year1SelfConsumed = 0;
      let year1Exported = 0;
      let year1GridImport = 0;
      let year1HourlyImportCost = 0;
      let year1HourlyExportValue = 0;
      let year1GridCharged = 0;
      let year1GridExported = 0;
      let year1GridChargeCost = 0;
      let year1GridExportRevenue = 0;
      let year1Benefit = 0;
      let year1BatteryDischarge = 0;
      let year1BatteryCharge = 0;
      let year1ActualProduction = 0;
      let year1HeatingCoveredBySolar = 0;
      let year1BatterySocHeatingSum = 0;
      let year1HeatingSolarHourCount = 0;
      let year1BatterySocAllHeatingSum = 0;
      let year1TotalHeatingHours = 0;
      let year1BatterySocWinterHeatingSum = 0;
      let year1WinterHeatingHours = 0;
      let batterySoc = batteryCapacityKwh > 0 ? batteryCapacityKwh * ENGINE_CONSTANTS.batteryInitialSocFraction : 0;
      const year1MonthExport = new Array(12).fill(0);
      const year1MonthImport = new Array(12).fill(0);

      for (let day = 0; day < 365; day++) {
        const hf = heatingSeasonalFactor(day, latitude);

        const dailySolar = dailySolarFromFrac(day, monthlySolarFrac, annualProduction);
        const dailyBase = baseElec / 365;
        const dailyHeating = heatingElec * (hf / heatingNorm);

        // Battery utilization: lower when solar vastly exceeds demand
        // (models real-world variability: not every sunny day fills the battery)
        const dailyDemand = dailyBase + dailyHeating;
        const ratio = dailyDemand > 0 ? dailySolar / dailyDemand : 1;
        const batteryUtilization = Math.min(1.0, ENGINE_CONSTANTS.batteryUtilBase + ENGINE_CONSTANTS.batteryUtilSlope / Math.max(ratio, ENGINE_CONSTANTS.batteryUtilRatioFloor));
        const effectiveBatteryCap = batteryCapacityKwh * batteryUtilization;

        const r = simulateDay(day, dailySolar, dailyBase, dailyHeating,
                              effectiveBatteryCap, batteryEfficiency, batterySoc, profileKey, exportLimitKw,
                              heatingRatedElecKw, phases, latitude, hourlyPrices, exportFeePerKwh, 1);
        batterySoc = r.endSoc;

        year1ActualProduction += dailySolar;
        year1SelfConsumed += r.directSelfCon + r.batteryDischarge;
        year1Exported += r.exportEnergy;
        year1GridImport += r.gridImport;
        year1HourlyImportCost += r.importCost;
        year1HourlyExportValue += r.exportRevenueValue;
        year1GridCharged += r.gridChargeEnergy;
        year1GridExported += r.gridExportEnergy;
        year1GridChargeCost += r.gridChargeCost;
        year1GridExportRevenue += r.gridExportRevenue;
        const monthIdx = dayOfYearToMonth(day) - 1;
        year1MonthExport[monthIdx] += r.exportEnergy;
        year1MonthImport[monthIdx] += r.gridImport;
        year1BatteryDischarge += r.batteryDischarge;
        year1BatteryCharge += r.batteryCharge;
        year1HeatingCoveredBySolar += r.heatingCoveredBySolar;
        year1BatterySocHeatingSum += r.batterySocHeatingSum;
        year1HeatingSolarHourCount += r.heatingSolarHourCount;
        year1BatterySocAllHeatingSum += r.batterySocAllHeatingSum;
        year1TotalHeatingHours += r.totalHeatingHours;
        year1BatterySocWinterHeatingSum += r.batterySocWinterHeatingSum;
        year1WinterHeatingHours += r.winterHeatingHours;
      }
      // NPV benefit: savings vs the appropriate baseline.
      // Non-H-tarifa: baseline = all electricity at retail (heating capped at HP
      //   efficiency so resistive heating cannot inflate solar economics).
      // H-tarifa (Hungary): only applies to heat-pump electricity, not resistive
      //   heating. HP portion uses discounted hTarifaPrice; remaining heating
      //   (if any) uses standard retail with the npvBaselineHeatingKwh cap.
      // After solar install H-tarifa is cancelled — all grid import is at full retail.
      const hpTarifaKwh = (hasHTarifa && heatPumpElecKwh > 0) ? heatPumpElecKwh : 0;
      const nonTarifaHeatingKwh = hpTarifaKwh > 0
        ? Math.max(0, npvBaselineHeatingKwh - hpTarifaKwh)
        : npvBaselineHeatingKwh;
      const year1ImportCost = hasHourly
        ? year1HourlyImportCost
        : year1GridImport * electricityPricePerKwh;
      const year1ExportIncome = hasHourly
        ? year1HourlyExportValue
        : exportRevenue(year1Exported, year1GridImport, electricityPricePerKwh, year1MonthExport, year1MonthImport);
      year1Benefit = (baseElec * electricityPricePerKwh
                      + hpTarifaKwh * hTarifaPrice
                      + nonTarifaHeatingKwh * electricityPricePerKwh)
                     - year1ImportCost
                     + year1ExportIncome;

      const totalSelfConsumption = annualProduction > 0
        ? Math.min((year1SelfConsumed / annualProduction) * 100, 100)
        : 0;

      const heatingCoveredBySolarPct = heatingElec > 0
        ? (year1HeatingCoveredBySolar / heatingElec) * 100
        : 0;
      const batteryAvgSocDuringHeatingSolar = year1WinterHeatingHours > 0
        ? (year1BatterySocWinterHeatingSum / year1WinterHeatingHours) / batteryCapacityKwh * 100
        : 0;
      // Energy balance: production = selfConsumed + exported + batteryLosses + curtailed
      const batteryLossesKwh = Math.max(0, year1BatteryCharge - year1BatteryDischarge);
      const curtailedKwh = Math.max(0, year1ActualProduction - year1SelfConsumed - year1Exported - batteryLossesKwh);
      const wastedKwh = batteryLossesKwh + curtailedKwh; // kept for backward compat
      const year1GasCost = gasKwh * gasPrice;
      const woodTons = pelletKwhPerTon > 0 ? woodKwh / pelletKwhPerTon : 0;
      const year1WoodCost = woodTons * pelletPricePerTon;

      const year1PetrolCost = petrolCostPerYear;

      // Total energy cost WITH solar (all fuels, grid + gas + wood + petrol)
      const year1TotalEnergyCost = year1ImportCost + year1GasCost + year1WoodCost + year1PetrolCost;

      // Baseline: total energy cost WITHOUT solar (same heating setup, no panels).
      // Pre-solar, the heat-pump portion is billed at the discounted H-tarifa rate,
      // so subtract the discount that the flat (baseElec + heatingElec) * price form misses.
      const year1BaselineEnergyCost = (baseElec + heatingElec) * electricityPricePerKwh
        - hpTarifaKwh * Math.max(0, electricityPricePerKwh - hTarifaPrice)
        + year1GasCost + year1WoodCost + year1PetrolCost;

      // Year 1 net benefit (after O&M)
      const year1OandM = maintenancePerYear + insurancePerYear;
      const year1NetBenefit = year1Benefit - year1OandM;
      const simplePaybackYears = year1NetBenefit > 0
        ? totalSystemCost / year1NetBenefit
        : null;

      // --- Winter-day reality check ---
      // Deep winter day (Dec 21): solar is minimal, heating is maximal
      const winterDay = 355;
      const winterDailySolar = decemberDailySolar(monthlySolarFrac, annualProduction);
      const winterHeatingFactor = heatingSeasonalFactor(winterDay, latitude);
      const winterDailyHeating = heatingElec > 0 && heatingNorm > 0
        ? heatingElec * (winterHeatingFactor / heatingNorm)
        : 0;
      const winterShortfall = Math.max(0, winterDailyHeating - winterDailySolar);
      // How many kWp would be needed for solar to equal heating on this winter day
      const winterSolarFactor = winterDailySolar > 0 && annualProduction > 0
        ? (winterDailySolar * 365) / annualProduction
        : 0;
      const kwpToCoverWinterHeating = (winterDailyHeating > 0 && yieldKwhPerKwp > 0 && winterSolarFactor > 0)
        ? (winterDailyHeating * 365 / yieldKwhPerKwp) / winterSolarFactor
        : 0;

      // --- Winter-day hourly reality simulation ---
      // Simulates a typical December day hour-by-hour to expose the temporal mismatch:
      // solar is concentrated in ~8 daylight hours while heating runs 24/7.
      let winterHourly = null;
      let winterHeatingOverlapPct = 0;
      let winterHeatingDuringSolarKwh = 0;
      let winterHeatingOutsideSolarKwh = 0;
      let winterSolarToHeatingKwh = 0;
      let winterBatteryToHeatingKwh = 0;
      let winterGridToHeatingKwh = 0;
      let winterDaylightHours = 0;

      if (heatingElec > 0) {
        const winterDailyBase = baseElec / 365;
        const winterDaylight = daylightHours(winterDay);
        winterDaylightHours = winterDaylight;
        const winterSolarProfile = generateSolarHourlyProfile(winterDaylight, winterDailySolar);
        const winterBaseProfileNorm = getBaseProfile(profileKey, isWeekend(winterDay));
        const winterBaseProfile = winterBaseProfileNorm.map(f => f * winterDailyBase);
        const winterHeatingProfile = generateHeatingHourlyProfile(
          winterDay, winterDailyHeating, winterSolarProfile, heatingRatedElecKw
        );

        // Use the same battery utilization as the main simulation for consistency
        const winterDailyDemand = winterDailyBase + winterDailyHeating;
        const winterRatio = winterDailyDemand > 0 ? winterDailySolar / winterDailyDemand : 1;
        const winterBatteryUtil = Math.min(1.0, ENGINE_CONSTANTS.batteryUtilBase + ENGINE_CONSTANTS.batteryUtilSlope / Math.max(winterRatio, ENGINE_CONSTANTS.batteryUtilRatioFloor));
        const winterEffectiveBatteryCap = batteryCapacityKwh * winterBatteryUtil;

        let whSoc = winterEffectiveBatteryCap > 0 ? winterEffectiveBatteryCap * ENGINE_CONSTANTS.batteryInitialSocFraction : 0;
        const whHours = [];
        let whHeatingDuringSolar = 0;
        let whHeatingOutsideSolar = 0;
        let whSolarToHeating = 0;
        let whBatteryToHeating = 0;
        let whGridToHeating = 0;

        for (let h = 0; h < 24; h++) {
          const solar = winterSolarProfile[h];
          const base = winterBaseProfile[h];
          const heating = winterHeatingProfile[h];
          const demand = base + heating;
          const hasSun = solar > 0;

          const direct = Math.min(solar, demand);
          const excess = solar - direct;
          const deficit = demand - direct;

          let charge = 0;
          let discharge = 0;
          let grid = 0;
          let batteryToHeating = 0;

          if (excess > 0 && winterEffectiveBatteryCap > 0) {
            charge = Math.max(0, Math.min(excess, winterEffectiveBatteryCap - whSoc));
            whSoc += charge;
          }

          if (deficit > 0 && winterEffectiveBatteryCap > 0) {
            const available = whSoc * batteryEfficiency;
            discharge = Math.min(deficit, available);
            whSoc -= discharge / batteryEfficiency;
            grid = deficit - discharge;
          } else if (deficit > 0) {
            grid = deficit;
          }

          if (demand > 0 && heating > 0) {
            const heatFrac = heating / demand;
            const directToHeating = direct * heatFrac;
            batteryToHeating = discharge * heatFrac;
            const gridToHeating = grid * heatFrac;
            whSolarToHeating += directToHeating;
            whBatteryToHeating += batteryToHeating;
            whGridToHeating += gridToHeating;
            if (hasSun) {
              whHeatingDuringSolar += heating;
            } else {
              whHeatingOutsideSolar += heating;
            }
          }

          whHours.push({
            hour: h,
            solar: parseFloat(solar.toFixed(2)),
            base: parseFloat(base.toFixed(2)),
            heating: parseFloat(heating.toFixed(2)),
            demand: parseFloat(demand.toFixed(2)),
            direct: parseFloat(direct.toFixed(2)),
            batteryCharge: parseFloat(charge.toFixed(2)),
            batteryDischarge: parseFloat(discharge.toFixed(2)),
            batterySoc: parseFloat(whSoc.toFixed(2)),
            gridImport: parseFloat(grid.toFixed(2)),
            hasSun,
          });
        }

        winterHourly = whHours;
        winterHeatingDuringSolarKwh = whHeatingDuringSolar;
        winterHeatingOutsideSolarKwh = whHeatingOutsideSolar;
        winterSolarToHeatingKwh = whSolarToHeating;
        winterBatteryToHeatingKwh = whBatteryToHeating;
        winterGridToHeatingKwh = whGridToHeating;
        winterHeatingOverlapPct = winterDailyHeating > 0
          ? (winterHeatingDuringSolarKwh / winterDailyHeating) * 100
          : 0;
      }

      // --- Lifecycle simulation ---
      const yearlyCashFlows = [];
      let cumulativeGrossBenefit = 0;
      let cumulativeNetBenefit = 0;
      let totalOandM = 0;
      let dynamicPaybackYear = null;
      let totalProductionLifetime = 0;
      let totalHTarifaLoss = 0;
      let totalLifetimeEnergyCost = 0;
      let totalLifetimeBaselineEnergyCost = 0;
      let totalLifetimeExportRevenue = 0;
      let totalLifetimeImportCost = 0;
      let totalLifetimeGridCharged = 0;
      let totalLifetimeGridExported = 0;

      // Carry battery SOC from previous year; start Year 1 empty (no free energy)
      let endOfYearSoc = batteryCapacityKwh > 0 ? batteryCapacityKwh * ENGINE_CONSTANTS.batteryInitialSocFraction : 0;

      for (let year = 1; year <= systemLifetime; year++) {
        const degFactor = Math.pow(1 - degradationPerYear / 100, year - 1);
        const priceFactor = Math.pow(1 + annualElectricityPriceIncrease / 100, year - 1);
        const elecPrice = electricityPricePerKwh * priceFactor;

        let yearBenefit = 0;
        let yearProduction = 0;
        let yearGridImport = 0;
        let yearExport = 0;
        let yearHourlyImportCost = 0;
        let yearHourlyExportValue = 0;
        let yearGridCharged = 0;
        let yearGridExported = 0;
        let yearHeatingGridImport = 0;
        let yearBatterySoc = endOfYearSoc;
        const monthExport = new Array(12).fill(0);
        const monthImport = new Array(12).fill(0);

        for (let day = 0; day < 365; day++) {
          const hf = heatingSeasonalFactor(day, latitude);

          const dailySolar = dailySolarFromFrac(day, monthlySolarFrac, annualProduction) * degFactor;
          // Consumption (kWh) is invariant — only cost per kWh grows with priceFactor
          const dailyBase = baseElec / 365;
          const dailyHeating = heatingElec * (hf / heatingNorm);

          const dailyDemand = dailyBase + dailyHeating;
          const ratio = dailyDemand > 0 ? dailySolar / dailyDemand : 1;
          const batteryUtilization = Math.min(1.0, ENGINE_CONSTANTS.batteryUtilBase + ENGINE_CONSTANTS.batteryUtilSlope / Math.max(ratio, ENGINE_CONSTANTS.batteryUtilRatioFloor));
          const effectiveBatteryCap = batteryCapacityKwh * batteryUtilization;

          const r = simulateDay(day, dailySolar, dailyBase, dailyHeating,
                                effectiveBatteryCap, batteryEfficiency, yearBatterySoc, profileKey, exportLimitKw,
                                heatingRatedElecKw, phases, latitude, hourlyPrices, exportFeePerKwh, priceFactor);
          yearBatterySoc = r.endSoc;

          yearProduction += dailySolar;
          yearGridImport += r.gridImport;
          yearExport += r.exportEnergy;
          yearHourlyImportCost += r.importCost;
          yearHourlyExportValue += r.exportRevenueValue;
          yearGridCharged += r.gridChargeEnergy;
          yearGridExported += r.gridExportEnergy;
          yearHeatingGridImport += r.heatingGridImport;
          const mIdx = dayOfYearToMonth(day) - 1;
          monthExport[mIdx] += r.exportEnergy;
          monthImport[mIdx] += r.gridImport;
        }
        endOfYearSoc = yearBatterySoc;

        // NPV benefit: savings vs the appropriate baseline (see Year 1 comment).
        // Deliberate choice: hTarifaPrice stays flat for the system lifetime
        // (regulated rate, ~63% of retail per prices.json's hTarifaRatio) while
        // retail grows — so the H-tarifa credit does NOT grow with elecPrice.
        const hpTarifaKwh = (hasHTarifa && heatPumpElecKwh > 0) ? heatPumpElecKwh : 0;
        const nonTarifaHtgKwh = hpTarifaKwh > 0
          ? Math.max(0, npvBaselineHeatingKwh - hpTarifaKwh)
          : npvBaselineHeatingKwh;
        const yearImportCost = hasHourly
          ? yearHourlyImportCost
          : yearGridImport * elecPrice;
        const yearExportValue = hasHourly
          ? yearHourlyExportValue
          : exportRevenue(yearExport, yearGridImport, elecPrice, monthExport, monthImport);
        yearBenefit = (baseElec * elecPrice
                       + hpTarifaKwh * hTarifaPrice
                       + nonTarifaHtgKwh * elecPrice)
                      - yearImportCost
                      + yearExportValue;

        // Track the extra cost from H-tarifa cancellation: heating import that
        // was discounted pre-solar is now billed at full retail.
        if (hasHTarifa && heatPumpElecKwh > 0) {
          totalHTarifaLoss += yearHeatingGridImport * (elecPrice - hTarifaPrice);
        }

        // O&M and replacement costs (subtracted from gross benefit)
        const yearlyMaintenance = maintenancePerYear;
        const yearlyInsurance = insurancePerYear;
        // Only replace if the new equipment will serve at least 50% of its rated life
        // Replacement cost = 50% of original (prices decline over time)
        const inverterReplacement = (systemCost > 0 && inverterCost > 0 && inverterLifespanYears > 0
          && year % inverterLifespanYears === 0 && year > 0
          && year + Math.floor(inverterLifespanYears * 0.5) <= systemLifetime) ? inverterCost * 0.5 : 0;
        const batteryReplacement = (batteryCapacityKwh > 0 && batteryCost > 0 && batteryLifespanYears > 0
          && year % batteryLifespanYears === 0 && year > 0
          && year + Math.floor(batteryLifespanYears * 0.5) <= systemLifetime) ? batteryCost * 0.5 : 0;
        const yearCosts = yearlyMaintenance + yearlyInsurance + inverterReplacement + batteryReplacement;
        const yearNetBenefit = yearBenefit - yearCosts;

        totalProductionLifetime += yearProduction;
        yearlyCashFlows.push(yearNetBenefit);
        cumulativeGrossBenefit += yearBenefit;
        cumulativeNetBenefit += yearNetBenefit;
        totalOandM += yearCosts;

        // Total energy cost this year (grid + gas + wood + petrol), with price growth
        const yearGridCost = yearImportCost;
        const yearGasCost = gasKwh * gasPrice * priceFactor;
        const yearWoodCost = woodTons * pelletPricePerTon * priceFactor;
        const yearPetrolCost = petrolCostPerYear * priceFactor;
        totalLifetimeImportCost += yearImportCost;
        totalLifetimeGridCharged += yearGridCharged;
        totalLifetimeGridExported += yearGridExported;
        totalLifetimeEnergyCost += yearGridCost + yearGasCost + yearWoodCost + yearPetrolCost;
        totalLifetimeExportRevenue += yearExportValue;

        // Baseline energy cost (same setup, no solar), with price growth.
        // Heat-pump kWh were discounted pre-solar — same H-tarifa adjustment as year 1.
        const yearBaselineEnergyCost = (baseElec + heatingElec) * elecPrice
          - hpTarifaKwh * Math.max(0, elecPrice - hTarifaPrice)
          + yearGasCost + yearWoodCost + yearPetrolCost;
        totalLifetimeBaselineEnergyCost += yearBaselineEnergyCost;

        if (dynamicPaybackYear === null && totalSystemCost > 0 && cumulativeNetBenefit >= totalSystemCost) {
          dynamicPaybackYear = year;
        }
      }

      const totalLifetimeCost = totalSystemCost + totalOandM;
      const { totalRoiPct, annualizedRoiPct } = calculateROI(
        totalSystemCost, cumulativeNetBenefit, systemLifetime
      );
      const costPerKwh = totalProductionLifetime > 0 ? totalLifetimeCost / totalProductionLifetime : 0;
      const npv = calculateNPV(totalSystemCost, yearlyCashFlows, discountRate);

      return {
        inputs: { ...params, totalSelfConsumption },
        totalSystemCost,
        annualProduction,
        selfConsumedKwh: year1SelfConsumed,
        fedInKwh: year1Exported,
        wastedKwh,
        batteryLossesKwh, curtailedKwh,
        year1Benefit,
        simplePaybackYears,
        dynamicPaybackYear,
        totalLifetimeBenefit: cumulativeGrossBenefit,
        totalHTarifaLoss,
        totalLifetimeNetBenefit: cumulativeNetBenefit,
        totalLifetimeCost: totalSystemCost + totalOandM,
        totalOandM,
        totalLifetimeEnergyCost,
        totalLifetimeBaselineEnergyCost,
        year1NetBenefit,
        hourlyTariffApplied: hasHourly,
        // Net profit = undiscounted solar-only net benefit (savings + export - O&M) minus upfront
        netProfit: cumulativeNetBenefit - totalSystemCost,
        totalRoiPct,
        annualizedRoiPct,
        costPerKwh,
        npv,
        yearlyCashFlows,
        year1GridImport,
        year1GasCost,
        year1WoodCost,
        year1PetrolCost,
        year1ExportRevenue: year1ExportIncome,
        year1TotalEnergyCost,
        totalLifetimeImportCost,
        gridChargedKwh: year1GridCharged,
        gridExportedKwh: year1GridExported,
        year1GridChargeCost,
        year1GridExportRevenue,
        totalLifetimeGridCharged,
        totalLifetimeGridExported,
        year1BaselineEnergyCost,
        totalLifetimeExportRevenue,
        heatingCoveredBySolarKwh: year1HeatingCoveredBySolar,
        heatingCoveredBySolarPct,
        batteryAvgSocDuringHeatingSolar,
        // Winter reality check
        winterDailySolar,
        winterDailyHeating,
        winterShortfall,
        winterHeatingCoveragePct: winterDailyHeating > 0 ? Math.min(100, (winterDailySolar / winterDailyHeating) * 100) : 0,
        kwpToCoverWinterHeating,
        // Winter hourly detail — temporal mismatch between solar and heating
        winterHourly,
        winterDaylightHours,
        winterHeatingOverlapPct,
        winterHeatingDuringSolarKwh,
        winterHeatingOutsideSolarKwh,
        winterSolarToHeatingKwh,
        winterBatteryToHeatingKwh,
        winterGridToHeatingKwh,
      };
    }
  };
return SolarCalc;
}));
