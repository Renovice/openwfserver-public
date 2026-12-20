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
    dict_en,
    type IBoosterPackComponent
} from "warframe-public-export-plus";
import current from "../../static/generated/openwf-metadata/current-public-export.json" with { type: "json" };

// This module is imported before itemDataService's existing overrides. Existing
// PE+ records and local corrections retain precedence; only missing records are added.
const tables: Partial<Record<string, Record<string, unknown>>> = {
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
for (const [tag, text] of Object.entries(current.dictionary)) {
    if (!Object.hasOwn(dict_en, tag)) dict_en[tag] = text;
}
for (const [dataset, records] of Object.entries(current.datasets)) {
    const table = tables[dataset];
    if (!table) throw new Error(`Unknown generated dataset ${dataset}`);
    for (const [typeName, record] of Object.entries(records)) {
        const isSyndicate =
            dataset === "ExportSyndicates" &&
            typeof record === "object" &&
            record !== null &&
            typeof (record as { uniqueName?: unknown }).uniqueName === "string" &&
            (record as { uniqueName: string }).uniqueName.startsWith("/Lotus/");
        const isRegion =
            dataset === "ExportRegions" &&
            typeof record === "object" &&
            record !== null &&
            typeof (record as { name?: unknown }).name === "string" &&
            (record as { name: string }).name.startsWith("/Lotus/");
        const isFaction = dataset === "ExportFactions" && typeName.startsWith("FC_");
        const isMissionType = dataset === "ExportMissionTypes" && typeName.startsWith("MT_");
        if (!isSyndicate && !isRegion && !isFaction && !isMissionType && !typeName.startsWith("/Lotus/")) {
            throw new Error(`Invalid current item path ${typeName}`);
        }
        if (!Object.hasOwn(table, typeName)) table[typeName] = record;
    }
}
// Refresh Origin System & Sanctuary Onslaught reward manifests whose Void Relic pool rotated to U45.0.3.
const rewardOverrides = (current as { rewardManifestOverrides?: Record<string, unknown> }).rewardManifestOverrides;
if (rewardOverrides) {
    for (const [manifestPath, rotations] of Object.entries(rewardOverrides)) {
        if (!manifestPath.startsWith("/Lotus/")) {
            throw new Error(`Invalid reward manifest override path ${manifestPath}`);
        }
        (ExportRewards as Record<string, unknown>)[manifestPath] = rotations;
    }
}
export const currentRivenContracts = current.rivenContracts;
/** Unrollable physical Riven traits per weapon (generated: market evidence, PE+ riven_unrollables, decoded client). */
export const currentRivenPhysicalRules: Readonly<Record<string, readonly string[]>> = current.rivenPhysicalRules;
/** Live U45.0.3 RandomProjection Relic Pack pool decoded from Packages.bin (30 unvaulted relics incl. Meso V21 + 3 Aya). */
export const currentRandomProjectionComponents: readonly IBoosterPackComponent[] =
    (current.randomProjectionComponents ?? []) as readonly IBoosterPackComponent[];

// Preserve existing challenge/compatibility metadata, refresh trait coefficients
// and eligibility from the current client. Advanced traits never enter normal RNG.
for (const [typeName, contract] of Object.entries(currentRivenContracts)) {
    const item = (ExportUpgrades as Partial<typeof ExportUpgrades>)[typeName];
    if (!item) throw new Error(`Missing Riven type ${typeName}`);
    // All weapons this Riven type can be for; unveiling picks from the normal or companion list by IsSentinel.
    const compatibleItems = [...new Set([...contract.compatibleItems, ...contract.sentinelCompatibleItems])];
    Object.assign(item, { upgradeEntries: contract.entries, compatibleItems });
}
type CurrentRivenContract = (typeof currentRivenContracts)[keyof typeof currentRivenContracts];
export const getCurrentRivenContract = (meta: object): CurrentRivenContract | undefined => {
    const typeName = Object.keys(currentRivenContracts).find(key => ExportUpgrades[key] === meta);
    return typeName ? currentRivenContracts[typeName as keyof typeof currentRivenContracts] : undefined;
};
