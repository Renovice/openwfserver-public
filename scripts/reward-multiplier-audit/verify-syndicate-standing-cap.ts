import assert from "node:assert/strict";
import fs from "node:fs";
import { Types } from "mongoose";
import { ExportSyndicates } from "warframe-public-export-plus";
import { config, loadConfig } from "../../src/services/configService.ts";
import {
    getActiveDailyStandingCap,
    getMaxStanding,
    getMinStanding,
    getSyndicateConfigPayload,
    reconcileInventorySyndicateCurves
} from "../../src/helpers/syndicateStandingHelper.ts";
import { Inventory } from "../../src/models/inventoryModels/inventoryModel.ts";
import { addStanding, eStandingSource } from "../../src/services/inventoryService.ts";
import { BV_LATEST } from "../../src/constants/gameVersions.ts";
import type { IAffiliationMods } from "../../src/types/purchaseTypes.ts";
import { initLogger, deinitLogger } from "../../src/utils/logger.ts";

loadConfig();
config.logger.files = false;
config.logger.consoleLevel = "error";
initLogger();
const qol = config.serversideQualityOfLife;
assert.ok(qol, "Declare serversideQualityOfLife in the local test config");
const originalCurve = qol.syndicateRankCurve;
const originalSpecial = qol.specialSyndicateRankCurve;
const originalNoRivalLoss = qol.noSyndicateRivalLoss;
const results: { tag: string; check: string; status: string }[] = [];

try {
    // 1. Standard curve toggle ON with vanilla R0-R4 and R5=999999
    qol.syndicateRankCurve = {
        enabled: true,
        R0: 5000,
        R1: 22000,
        R2: 44000,
        R3: 70000,
        R4: 99000,
        R5: 999999
    };
    qol.specialSyndicateRankCurve = {
        enabled: true,
        plagueStar: { R0: 1000, R1: 2000, R2: 3000, R3: 999999 },
        simaris: { maxStanding: 999999 }
    };
    qol.noSyndicateRivalLoss = false;

    const standard5Rank = [
        "ArbitersSyndicate",
        "CephalonSudaSyndicate",
        "ConclaveSyndicate",
        "EntratiSyndicate",
        "EntratiLabSyndicate",
        "HexSyndicate",
        "NewLokaSyndicate",
        "CetusSyndicate",
        "QuillsSyndicate",
        "PerrinSyndicate",
        "RedVeilSyndicate",
        "SolarisSyndicate",
        "VentKidsSyndicate",
        "VoxSyndicate",
        "SteelMeridianSyndicate",
        "ZarimanSyndicate"
    ] as const;

    for (const tag of standard5Rank) {
        const data = ExportSyndicates[tag];
        assert.equal(getMinStanding(data, 5), 240000, tag);
        assert.equal(getMaxStanding(data, 5), 240000 + 999999, tag);
        const inventory = new Inventory({
            accountOwnerId: new Types.ObjectId(),
            noDailyStandingLimits: true,
            Affiliations: [{ Tag: tag, Title: 5, Standing: 240000 + 950000 }]
        });
        const mods: IAffiliationMods[] = [];
        await addStanding(inventory, BV_LATEST, tag, 100000, mods, eStandingSource.Misc);
        const affiliation = inventory.Affiliations.find(x => x.Tag == tag)!;
        assert.equal(affiliation.Standing - 240000, 999999, tag);
        assert.equal(mods[0].Standing, 49999, tag);
        await inventory.validate();
        results.push({ tag, check: "standard curve R5=999999 grant and cap", status: "PASS" });
    }

    // 2. Custom R0-R5 curve affects both 5-rank and 3-rank Necraloid + negative ranks
    qol.syndicateRankCurve = {
        enabled: true,
        R0: 1000,
        R1: 2000,
        R2: 30000,
        R3: 500000,
        R4: 4000,
        R5: 50000
    };
    assert.equal(getMinStanding(ExportSyndicates.HexSyndicate, 0), 0);
    assert.equal(getMaxStanding(ExportSyndicates.HexSyndicate, 0), 1000);
    assert.equal(getMinStanding(ExportSyndicates.HexSyndicate, 1), 1000);
    assert.equal(getMaxStanding(ExportSyndicates.HexSyndicate, 1), 3000);
    assert.equal(getMinStanding(ExportSyndicates.HexSyndicate, 2), 3000);
    assert.equal(getMaxStanding(ExportSyndicates.HexSyndicate, 2), 33000);
    assert.equal(getMinStanding(ExportSyndicates.HexSyndicate, 3), 33000);
    assert.equal(getMaxStanding(ExportSyndicates.HexSyndicate, 3), 533000);
    assert.equal(getMinStanding(ExportSyndicates.HexSyndicate, 4), 533000);
    assert.equal(getMaxStanding(ExportSyndicates.HexSyndicate, 4), 537000);
    assert.equal(getMinStanding(ExportSyndicates.HexSyndicate, 5), 537000);
    assert.equal(getMaxStanding(ExportSyndicates.HexSyndicate, 5), 587000);
    // Necraloid (3-rank) uses R0-R3 cleanly
    assert.equal(getMinStanding(ExportSyndicates.NecraloidSyndicate, 3), 33000);
    assert.equal(getMaxStanding(ExportSyndicates.NecraloidSyndicate, 3), 533000);
    // Negative-rank faction centers Title 0 around 0
    assert.equal(getMinStanding(ExportSyndicates.ArbitersSyndicate, 0), -1000);
    assert.equal(getMaxStanding(ExportSyndicates.ArbitersSyndicate, 0), 1000);
    assert.equal(getMinStanding(ExportSyndicates.ArbitersSyndicate, -1), -3000);
    assert.equal(getMaxStanding(ExportSyndicates.ArbitersSyndicate, -1), -1000);
    results.push({ tag: "customCurve", check: "R0-R5 + 3-rank Necraloid + negative rank symmetry", status: "PASS" });

    // 3. Lossless save-file rebase & overflow preservation
    const rebaseInv = new Inventory({
        accountOwnerId: new Types.ObjectId(),
        noDailyStandingLimits: true,
        Affiliations: [{ Tag: "HexSyndicate", Title: 5, Standing: 240000 + 100000 }]
    });
    // Rebase from vanilla floor (240,000) to custom floor (537,000) while R5 cap is 50,000:
    // Must keep ALL 100,000 spendable standing (overflow preserved!).
    const changedToCustom = await reconcileInventorySyndicateCurves(rebaseInv, BV_LATEST);
    assert.equal(changedToCustom, true);
    assert.equal(rebaseInv.Affiliations[0].Standing, 537000 + 100000);
    assert.equal(rebaseInv.Affiliations[0].Title, 5);

    // Earning while over-cap (100,000 > 50,000) must grant 0 and NOT delete overflow
    const overMods: IAffiliationMods[] = [];
    await addStanding(rebaseInv, BV_LATEST, "HexSyndicate", 5000, overMods, eStandingSource.Misc);
    assert.equal(overMods[0].Standing, 0);
    assert.equal(rebaseInv.Affiliations[0].Standing, 537000 + 100000);

    // Toggle curve OFF (back to vanilla) -> must slide right back to vanilla floor (240,000) + 100,000!
    qol.syndicateRankCurve.enabled = false;
    qol.specialSyndicateRankCurve.enabled = false;
    const changedToVanilla = await reconcileInventorySyndicateCurves(rebaseInv, BV_LATEST);
    assert.equal(changedToVanilla, true);
    assert.equal(rebaseInv.Affiliations[0].Standing, 240000 + 100000);
    assert.equal(getMaxStanding(ExportSyndicates.HexSyndicate, 5), 372000);
    assert.equal(getMaxStanding(ExportSyndicates.EventSyndicate, 3), 500000);
    assert.equal(getMaxStanding(ExportSyndicates.LibrarySyndicate, 0), 125000);
    results.push({ tag: "saveProtection", check: "lossless rebase + overflow preservation + vanilla restore", status: "PASS" });

    // 4. Progression tracks untouched
    for (const [tag, data] of Object.entries(ExportSyndicates)) {
        if (data.dailyChallenges || tag == "KahlSyndicate" || tag == "NightcapJournalSyndicate") {
            for (const title of data.titles ?? []) {
                assert.equal(getMaxStanding(data, title.level), title.maxStanding);
            }
            results.push({ tag, check: "progression-track bounds unchanged", status: "PASS" });
        }
    }

    // 5. noSyndicateRivalLoss keeps Allied (+50%) and skips Opposed (-50%) & Enemy (-100%)
    qol.noSyndicateRivalLoss = true;
    const rivalInv = new Inventory({
        accountOwnerId: new Types.ObjectId(),
        noDailyStandingLimits: true,
        Affiliations: [
            { Tag: "SteelMeridianSyndicate", Title: 5, Standing: 240000 },
            { Tag: "RedVeilSyndicate", Title: 5, Standing: 240000 },
            { Tag: "NewLokaSyndicate", Title: 5, Standing: 240000 + 10000 },
            { Tag: "PerrinSyndicate", Title: 5, Standing: 240000 + 10000 }
        ]
    });
    const rivalMods: IAffiliationMods[] = [];
    await addStanding(rivalInv, BV_LATEST, "SteelMeridianSyndicate", 10000, rivalMods, eStandingSource.Misc);
    assert.equal(rivalInv.Affiliations.find(x => x.Tag == "SteelMeridianSyndicate")!.Standing, 240000 + 10000);
    assert.equal(rivalInv.Affiliations.find(x => x.Tag == "RedVeilSyndicate")!.Standing, 240000 + 5000);
    assert.equal(rivalInv.Affiliations.find(x => x.Tag == "NewLokaSyndicate")!.Standing, 240000 + 10000);
    assert.equal(rivalInv.Affiliations.find(x => x.Tag == "PerrinSyndicate")!.Standing, 240000 + 10000);
    results.push({ tag: "noSyndicateRivalLoss", check: "Allied +50% kept, Opposed/Enemy loss skipped", status: "PASS" });

    // 6. Custom daily standing cap helper + config payload
    assert.equal(getActiveDailyStandingCap(20, { customDailyStandingLimit: { enabled: true, cap: 50000 } }), 50000);
    assert.equal(getActiveDailyStandingCap(20, { customDailyStandingLimit: { enabled: false, cap: 50000 } }), 26000);
    const payload = getSyndicateConfigPayload();
    assert.equal(typeof payload.dailyUnlimited, "boolean");
    assert.equal(typeof payload.noRivalLoss, "boolean");
    results.push({ tag: "dailyCap", check: "custom finite cap, vanilla fallback, and config payload", status: "PASS" });

    const output = {
        status: "PASS",
        cases: results.length,
        dbConnections: 0,
        playerInventoryWrites: 0,
        results
    };
    if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(output, null, 2) + "\n");
    console.log(JSON.stringify(output, null, 2));
} finally {
    qol.syndicateRankCurve = originalCurve;
    qol.specialSyndicateRankCurve = originalSpecial;
    qol.noSyndicateRivalLoss = originalNoRivalLoss;
    deinitLogger();
}
