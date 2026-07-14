import assert from "node:assert/strict";
import { calculatorDefinitions, getCalculatorDefinition, legalCalculationDisclaimer } from "../lib/calculators/registry";

const samples: Record<string, Record<string, string>> = {
  "kidem-tazminati-hesaplama": { startDate: "2020-01-01", endDate: "2026-01-01", grossSalary: "45000", mealAllowance: "2500", transportAllowance: "1500", regularBonus: "1000", terminationReason: "employer_without_just_cause" },
  "ihbar-tazminati-hesaplama": { startDate: "2022-01-01", endDate: "2026-01-01", grossSalary: "45000", noticeGiven: "no", leavingParty: "employer" },
  "miras-payi-on-hesaplama": { hasSpouse: "yes", childrenCount: "2", motherAlive: "no", fatherAlive: "no", siblingsCount: "0", estateValue: "1200000" },
  "kira-artis-orani-hesaplama": { currentRent: "20000", increaseMonth: "2026-07", tufeRate: "45", rentalType: "residential" },
  "tebligat-sure-kontrolu": { notificationDate: "2026-07-01", processType: "itiraz", overrideDays: "7" },
  "icra-itiraz-suresi-kontrolu": { notificationDate: "2026-07-01", overrideDays: "7" }
};

function main() {
  assert.equal(calculatorDefinitions.length, 6);
  assert.equal(getCalculatorDefinition("dava-masrafi-on-bilgilendirme"), null);

  for (const definition of calculatorDefinitions) {
    const sample = samples[definition.slug];
    assert.ok(sample, `Missing workflow sample for ${definition.slug}.`);
    const result = definition.calculate(sample);
    assert.ok(result.title.trim());
    assert.ok(result.summary.trim());
    assert.ok(result.items.length > 0);
    assert.ok(result.warnings.includes(legalCalculationDisclaimer));
    const serialized = JSON.stringify(result);
    assert.equal(/NaN|Infinity/.test(serialized), false);
    assert.equal(/kesin kazan|mutlaka kazan|kazanma garantisi/i.test(serialized), false);
  }

  console.log(`Local workflow tests passed for ${calculatorDefinitions.length} verified calculator formulas.`);
}

main();
