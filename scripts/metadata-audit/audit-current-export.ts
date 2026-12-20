import assert from "node:assert/strict";
import current from "../../static/generated/openwf-metadata/current-public-export.json" with { type: "json" };
import {
    currentRandomProjectionComponents,
    currentRivenContracts
} from "../../src/services/currentPublicExportService.ts";
import {
    ExportArcanes,
    ExportEnemies,
    ExportResources,
    ExportRecipes,
    ExportWarframes,
    ExportWeapons,
    ExportUpgrades,
    ExportRelics,
    ExportRewards,
    ExportKeys,
    ExportSyndicates,
    ExportEmailItems,
    ExportRegions,
    ExportFactions,
    ExportMissionTypes,
    ExportCreditBundles,
    ExportFusionBundles,
    ExportBundles,
    dict_en
} from "warframe-public-export-plus";
import {
    getExportKeys,
    getExportResources,
    getExportRecipes,
    getExportRegions,
    getExportWarframes,
    getExportWeapons,
    getExportUpgrades,
    getExportRelicArcane,
    getExportFusionBundles
} from "../../src/services/publicExportService.ts";
import {
    createUnveiledRivenFingerprint,
    randomiseRivenStats,
    resolveRivenCycleLocks
} from "../../src/helpers/rivenHelper.ts";
import { loadConfig } from "../../src/services/configService.ts";

loadConfig();
const tables = {
    ExportArcanes,
    ExportEnemyDroptables: ExportEnemies.droptables,
    ExportResources,
    ExportRecipes,
    ExportWarframes,
    ExportWeapons,
    ExportUpgrades,
    ExportRelics,
    ExportRewards,
    ExportKeys,
    ExportSyndicates,
    ExportEmailItems,
    ExportRegions,
    ExportFactions,
    ExportMissionTypes,
    ExportCreditBundles,
    ExportFusionBundles,
    ExportBundles
};
for (const [name, rows] of Object.entries(current.datasets)) {
    const table = tables[name as keyof typeof tables] as Record<string, unknown>;
    for (const key of Object.keys(rows)) assert.ok(table[key], `${name}: missing ${key}`);
}
for (const key of Object.keys(current.datasets.ExportResources)) assert.ok(ExportResources[key].productCategory);
for (const key of [...Object.keys(current.datasets.ExportWarframes), ...Object.keys(current.datasets.ExportWeapons)]) {
    const item = ExportWarframes[key] ?? ExportWeapons[key];
    assert.ok(item.name && dict_en[item.name], `Missing localized name: ${key}`);
    assert.ok(Object.hasOwn(item, "productCategory") && item.parentName, `Incomplete equipment: ${key}`);
}
for (const key of Object.keys(current.datasets.ExportRelics)) {
    const relic = ExportRelics[key];
    assert.ok(["VPQ_BRONZE", "VPQ_SILVER", "VPQ_GOLD", "VPQ_PLATINUM"].includes(relic.quality));
    assert.equal(ExportRewards[relic.rewardManifest][0].length, 6, key);
    assert.deepEqual(ExportRewards[relic.rewardManifest][0].map(row => row.rarity).sort(), [
        "COMMON",
        "COMMON",
        "COMMON",
        "RARE",
        "UNCOMMON",
        "UNCOMMON"
    ]);
}
// Exercise the actual serializers; merely inserting JSON can hide shape errors.
for (const output of [
    getExportKeys("en"),
    getExportResources("en"),
    getExportRecipes(),
    getExportRegions("en"),
    getExportWarframes("en"),
    getExportWeapons("en"),
    getExportUpgrades("en"),
    getExportRelicArcane("en"),
    getExportFusionBundles("en")
]) {
    assert.ok(JSON.stringify(output).length > 10);
}
let rolls = 0;
for (const [type, contract] of Object.entries(currentRivenContracts)) {
    const meta = ExportUpgrades[type];
    assert.ok(contract.compatibleItems.length);
    const advanced = new Set(contract.entries.filter(entry => entry.isAdvancedTrait).map(entry => entry.tag));
    for (let i = 0; i < 200; i++) {
        const fp = createUnveiledRivenFingerprint(meta, undefined);
        const before = structuredClone(fp);
        const all = [...fp.buffs, ...fp.curses];
        assert.equal(new Set(all.map(s => s.Tag)).size, all.length);
        assert.ok(all.every(s => !advanced.has(s.Tag) && s.Value >= 0 && s.Value < 0x40000000));
        const tags = all.filter((_, index) => index % 2 === 0).map(s => s.Tag);
        randomiseRivenStats(meta, fp, tags);
        assert.equal(fp.buffs.length, before.buffs.length);
        assert.equal(fp.curses.length, before.curses.length);
        for (const tag of tags)
            assert.deepEqual(
                [...fp.buffs, ...fp.curses].find(s => s.Tag === tag),
                all.find(s => s.Tag === tag)
            );
        const frozen = structuredClone(fp);
        randomiseRivenStats(
            meta,
            fp,
            [...fp.buffs, ...fp.curses].map(s => s.Tag)
        );
        assert.deepEqual(fp, frozen);
        assert.equal(resolveRivenCycleLocks(meta, fp, tags).costMultiplier, 2 * tags.length);
        assert.throws(() => resolveRivenCycleLocks(meta, fp, ["absent"]));
        rolls++;
    }
    const tag = contract.entries.find(entry => entry.isAdvancedTrait && entry.canBeBuff)?.tag;
    if (tag) {
        const fp = createUnveiledRivenFingerprint(meta, undefined);
        fp.buffs[0] = { Tag: tag, Value: 123456 };
        // locked spliced trait (the client lists it in LockedTraits): kept, and free
        const lock = resolveRivenCycleLocks(meta, fp, [tag]);
        assert.equal(lock.costMultiplier, 1);
        assert.ok(lock.tags.includes(tag));
        randomiseRivenStats(meta, fp, lock.tags);
        assert.deepEqual(
            fp.buffs.find(s => s.Tag === tag),
            { Tag: tag, Value: 123456 }
        );
        // unlocked in the cycle UI (left out of LockedTraits): cycled off, replaced by an ordinary trait
        const unlocked = resolveRivenCycleLocks(meta, fp, []);
        assert.ok(!unlocked.tags.includes(tag));
        randomiseRivenStats(meta, fp, unlocked.tags);
        const advancedTags = new Set(contract.entries.filter(entry => entry.isAdvancedTrait).map(entry => entry.tag));
        assert.ok(![...fp.buffs, ...fp.curses].some(s => advancedTags.has(s.Tag)));
    }
}
assert.ok(ExportResources["/Lotus/Types/Gameplay/Zariman/Resources/EntropicKuvaItem"]);
assert.ok(ExportResources["/Lotus/Types/Items/MiscItems/RivenSplicer"]);
assert.ok(ExportEnemies.droptables["/Lotus/Types/DropTables/EsoptrolystDropTable"]);
for (const key of Object.keys(current.datasets.ExportArcanes)) {
    const arcane = ExportArcanes[key];
    assert.ok(arcane?.name && dict_en[arcane.name], `Missing localized arcane name: ${key}`);
}
for (const [dtPath, pools] of Object.entries(current.datasets.ExportEnemyDroptables)) {
    const livePools = ExportEnemies.droptables[dtPath];
    assert.ok(Array.isArray(livePools) && livePools.length === pools.length && livePools.length > 0, `Incomplete droptable: ${dtPath}`);
    for (const pool of livePools) {
        assert.ok(pool.items.length > 0, `Empty pool in ${dtPath}`);
        for (const item of pool.items) {
            assert.ok(
                item.type in ExportUpgrades ||
                    item.type in ExportArcanes ||
                    item.type in ExportResources ||
                    item.type in ExportFusionBundles,
                `Unknown droptable item ${item.type} in ${dtPath}`
            );
        }
    }
}
assert.ok(currentRandomProjectionComponents.length === 33, "Expected 33 live U45 RandomProjection components");
assert.ok(
    currentRandomProjectionComponents.some(c => c.Item === "/Lotus/Types/Game/Projections/T2VoidProjectionKullervoPrimeEBronze"),
    "Meso V21 must be present in RandomProjection"
);
assert.ok(
    !currentRandomProjectionComponents.some(c => c.Item === "/Lotus/Types/Game/Projections/T2VoidProjectionKullervoPrimeABronze"),
    "Retired Meso V20 must not be in RandomProjection"
);
for (const c of currentRandomProjectionComponents) {
    assert.ok(
        c.Item === "/Lotus/Types/Items/MiscItems/SchismKey" || c.Item in ExportRelics,
        `Unknown RandomProjection relic: ${c.Item}`
    );
}
const ukko = ExportRewards["/Lotus/Types/Game/MissionDecks/VoidPrimeVault/VoidHighLevelRewards"]?.[0] ?? [];
assert.ok(
    ukko.some(r => r.type === "/Lotus/StoreItems/Types/Game/Projections/T2VoidProjectionKullervoPrimeEBronze"),
    "Void/Ukko must drop live 45.0.3 Meso V21 Relic"
);
assert.ok(
    !ukko.some(r => r.type === "/Lotus/StoreItems/Types/Game/Projections/T2VoidProjectionKullervoPrimeABronze"),
    "Void/Ukko must not drop retired Meso V20 Relic"
);
console.log(
    JSON.stringify({
        status: "PASS",
        datasetCounts: Object.fromEntries(Object.entries(current.datasets).map(([k, v]) => [k, Object.keys(v).length])),
        rivenTypes: Object.keys(currentRivenContracts).length,
        rolls,
        serializers: 9
    })
);
