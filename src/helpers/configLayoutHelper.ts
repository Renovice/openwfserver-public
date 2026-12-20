import type { IConfig } from "../services/configService.ts";

export const STRUCTURED_CONFIG_SECTIONS = [
    "resourcesAndRewards",
    "syndicates",
    "marketAndCosmetics",
    "vendorsAndRelays",
    "eventsAndOperations",
    "nemesis",
    "nightwave",
    "worldCyclesAndResets",
    "progressionAndQol",
    "server"
] as const;

export type TStructuredConfigSection = (typeof STRUCTURED_CONFIG_SECTIONS)[number];

type TRuntimeBucket = "root" | "worldState" | "qol" | "tuning";

const ROOT_KEYS = new Set<string>([
    "Stream Assets from DE",
    "fetchStrippedAssets",
    "mongodbUrl",
    "database",
    "logger",
    "myAddress",
    "bindAddress",
    "httpPort",
    "httpsPort",
    "httpsCertFile",
    "httpsKeyFile",
    "ircExecutable",
    "ircAddress",
    "hubExecutable",
    "hubAddress",
    "hubServers",
    "noHubDiscrimination",
    "nrsAddress",
    "nrsAddresses",
    "dtls",
    "administratorNames",
    "autoCreateAccount",
    "skipTutorial",
    "fallbackBuildLabel",
    "fullyStockedVendors",
    "skipClanKeyCrafting",
    "webui",
    "unfaithfulBugFixes",
    "inventoryDefaults",
    "tunables",
    "dev"
]);

const QOL_KEYS = new Set<string>([
    "tutorialGivesStanceMods",
    "twentythreeHourMasteryRankCooldown",
    "doubleDailySynthesisEndoReward",
    "tylRegorDropsTwoEquinoxParts",
    "railjackExtraResourceBundlesReward",
    "railjackSteelEssencesReward",
    "instantPetStasisRecovery",
    "noPetStatDecay",
    "helminthSubsumeHours",
    "noSyndicateRivalLoss",
    "syndicateRankCurve",
    "specialSyndicateRankCurve"
]);

const WORLD_STATE_KEYS = new Set<string>([
    "creditBoostMultiplier",
    "affinityBoostMultiplier",
    "resourceBoostMultiplier",
    "resourceBoostAffectsAllPickups",
    "tennoLiveRelay",
    "baroTennoConRelay",
    "baroAlwaysAvailable",
    "baroFullyStocked",
    "baroRelayOverride",
    "evilBaroStage",
    "varziaFullyStocked",
    "varziaOverride",
    "vanguardVaultRelics",
    "darvoStockMultiplier",
    "wolfHunt",
    "gargoylesCry",
    "scarletSpear",
    "orphixVenom",
    "longShadow",
    "hallowedFlame",
    "anniversary",
    "hallowedNightmares",
    "hallowedNightmaresRewardsOverride",
    "naberusNightsOverride",
    "epochOperationTaubound",
    "epochOperationTauboundProgressOverride",
    "nextRotationOnCompletion",
    "proxyRebellion",
    "proxyRebellionRewardsOverride",
    "voidCorruption2025Week1",
    "voidCorruption2025Week2",
    "voidCorruption2025Week3",
    "voidCorruption2025Week4",
    "dagathAlerts2026Week1",
    "dagathAlerts2026Week2",
    "dagathAlerts2026Week3",
    "dagathAlerts2026Week4",
    "starDaysAlerts2026Week1",
    "starDaysAlerts2026Week2",
    "starDaysAlerts2026Week3",
    "starDaysAlerts2026Week4",
    "qtccAlerts",
    "destiny2TributeAlert",
    "galleonOfGhouls",
    "ghoulEmergenceOverride",
    "plagueStarOverride",
    "starDaysOverride",
    "saintPatrickOverride",
    "xmasOverride",
    "lunarNewYear",
    "dogDaysOverride",
    "dogDaysRewardsOverride",
    "operationAtramentum",
    "operationAtramentumProgressOverride",
    "bellyOfTheBeast",
    "bellyOfTheBeastProgressOverride",
    "eightClaw",
    "eightClawProgressOverride",
    "thermiaFracturesOverride",
    "thermiaFracturesProgressOverride",
    "eidolonOverride",
    "vallisOverride",
    "duviriOverride",
    "nightwaveOverride",
    "nightwaveEpisode",
    "nightwaveDebugShopWarframeAppearance",
    "nightwaveDebugShopWeaponAppearance",
    "nightwaveDebugShopOperatorCompanionVehicleAppearance",
    "nightwaveDebugShopProfileEmotesInterface",
    "nightwaveDebugShopDecorations",
    "nightwaveDebugShopArcanes",
    "nightwaveDebugShopMods",
    "nightwaveDebugShopResources",
    "nightwaveDebugShopWarframes",
    "nightwaveDebugShopWeapons",
    "nightwaveDebugShopCompanions",
    "nightwaveDebugShopGear",
    "nightwaveDebugShopRecipes",
    "nightwaveDebugShopRecipesIncludeHiddenFromCodex",
    "nightwaveDebugShopHideRegular",
    "nightwaveStandingMultiplier",
    "nemesisAlwaysGiveEphemera",
    "nemesisWeaponFromLoadout",
    "allTheFissures",
    "circuitGameModes",
    "communitySynthesisTarget",
    "communitySynthesisProgress",
    "snowdayShowdown",
    "breedingGrounds"
]);

const SECTION_DEFAULT_BUCKET: Record<TStructuredConfigSection, TRuntimeBucket> = {
    resourcesAndRewards: "tuning",
    syndicates: "tuning",
    marketAndCosmetics: "tuning",
    vendorsAndRelays: "worldState",
    eventsAndOperations: "worldState",
    nemesis: "tuning",
    nightwave: "worldState",
    worldCyclesAndResets: "worldState",
    progressionAndQol: "tuning",
    server: "root"
};

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);

export const isStructuredConfig = (raw: unknown): raw is Record<string, unknown> => {
    if (!isPlainObject(raw)) return false;
    return isPlainObject(raw.server) && isPlainObject(raw.resourcesAndRewards);
};

const TUNING_KEYS = new Set<string>([
    "grantCompletedEventRewards",
    "soloEventMilestoneRewards",
    "oneMissionPersonalEventCompletion",
    "oneMissionCommunityEventCompletion",
    "personalEventProgressMultiplier",
    "communityEventProgressMultiplier"
]);

const resolveBucket = (section: TStructuredConfigSection, key: string): TRuntimeBucket => {
    if (ROOT_KEYS.has(key)) return "root";
    if (QOL_KEYS.has(key)) return "qol";
    if (TUNING_KEYS.has(key)) return "tuning";
    if (WORLD_STATE_KEYS.has(key)) return "worldState";
    return SECTION_DEFAULT_BUCKET[section];
};

/**
 * Hydrates our 10-section gameplay-first `config.json` into the exact runtime `IConfig` shape
 * (`worldState`, `serversideQualityOfLife`, `privateServerTuning`, top-level server fields)
 * expected by all SpaceNinjaServer services and WebUI endpoints.
 * Passes legacy flat OpenWF `config.json` files through untouched.
 */
export const hydrateStructuredConfig = (raw: unknown): IConfig => {
    if (!isStructuredConfig(raw)) {
        return raw as IConfig;
    }

    const runtime: Record<string, unknown> = {};
    const worldState: Record<string, unknown> = {};
    const qol: Record<string, unknown> = {};
    const tuning: Record<string, unknown> = {};

    for (const section of STRUCTURED_CONFIG_SECTIONS) {
        const block = raw[section];
        if (!isPlainObject(block)) continue;
        for (const [key, value] of Object.entries(block)) {
            if (key.startsWith("_")) continue;
            const bucket = resolveBucket(section, key);
            if (bucket === "root") {
                runtime[key] = value;
            } else if (bucket === "worldState") {
                worldState[key] = value;
            } else if (bucket === "qol") {
                qol[key] = value;
            } else {
                tuning[key] = value;
            }
        }
    }

    runtime.worldState = worldState;
    runtime.serversideQualityOfLife = qol;
    runtime.privateServerTuning = tuning;

    return runtime as unknown as IConfig;
};

const defaultSectionForNewRuntimeKey = (bucket: TRuntimeBucket, key: string): TStructuredConfigSection => {
    if (bucket === "root") {
        if (key === "fullyStockedVendors") return "vendorsAndRelays";
        if (key === "skipTutorial" || key === "skipClanKeyCrafting" || key === "unfaithfulBugFixes") {
            return "progressionAndQol";
        }
        return "server";
    }
    if (bucket === "qol") {
        if (key === "noSyndicateRivalLoss" || key === "syndicateRankCurve" || key === "specialSyndicateRankCurve") {
            return "syndicates";
        }
        return "progressionAndQol";
    }
    if (bucket === "worldState") {
        if (key.startsWith("nightwave")) return "nightwave";
        if (key.startsWith("nemesis")) return "nemesis";
        if (key.includes("Boost")) return "resourcesAndRewards";
        if (key.startsWith("baro") || key.startsWith("varzia") || key.startsWith("darvo") || key.includes("Relay")) {
            return "vendorsAndRelays";
        }
        if (
            key === "nextRotationOnCompletion" ||
            key.endsWith("Override") && (key.startsWith("eidolon") || key.startsWith("vallis") || key.startsWith("duviri")) ||
            key === "allTheFissures" ||
            key === "circuitGameModes" ||
            key.startsWith("communitySynthesis")
        ) {
            return "worldCyclesAndResets";
        }
        return "eventsAndOperations";
    }
    // bucket === "tuning"
    if (key.includes("Standing") || key === "standingRewardMultiplier") return "syndicates";
    if (key === "market" || key.includes("Tennogen") || key.includes("Cosmetic")) return "marketAndCosmetics";
    if (key.includes("Event")) return "eventsAndOperations";
    if (key.startsWith("nemesis")) return "nemesis";
    if (
        key.includes("Founder") ||
        key.includes("Foundry") ||
        key.includes("Focus") ||
        key.includes("Simulacrum") ||
        key.includes("Login") ||
        key.includes("Tribute")
    ) {
        return "progressionAndQol";
    }
    return "resourcesAndRewards";
};

/**
 * Syncs live mutations made on the hydrated runtime `config` (e.g. WebUI or WorldEvents switchboard)
 * back into the raw 10-section template in-place, preserving every section title, `_vanilla` hint,
 * and key ordering for `saveConfig()`.
 */
export const syncRuntimeConfigToRaw = (rawTemplate: Record<string, unknown>, runtimeConfig: IConfig): Record<string, unknown> => {
    const rt = runtimeConfig as unknown as Record<string, unknown>;
    const keyLocation = new Map<string, { section: TStructuredConfigSection; bucket: TRuntimeBucket }>();

    for (const section of STRUCTURED_CONFIG_SECTIONS) {
        const block = rawTemplate[section];
        if (!isPlainObject(block)) continue;
        for (const key of Object.keys(block)) {
            if (key.startsWith("_")) continue;
            keyLocation.set(`${resolveBucket(section, key)}:${key}`, {
                section,
                bucket: resolveBucket(section, key)
            });
        }
    }

    const writeKey = (bucket: TRuntimeBucket, key: string, value: unknown): void => {
        const mapKey = `${bucket}:${key}`;
        const existing = keyLocation.get(mapKey);
        const targetSection = existing ? existing.section : defaultSectionForNewRuntimeKey(bucket, key);
        if (!isPlainObject(rawTemplate[targetSection])) {
            rawTemplate[targetSection] = {};
        }
        const block = rawTemplate[targetSection] as Record<string, unknown>;
        if (value === undefined) {
            delete block[key];
        } else {
            block[key] = value;
        }
    };

    // Sync top-level runtime keys
    for (const [key, value] of Object.entries(rt)) {
        if (key === "worldState" || key === "serversideQualityOfLife" || key === "privateServerTuning") continue;
        writeKey("root", key, value);
    }
    // Sync sub-buckets
    if (isPlainObject(rt.worldState)) {
        for (const [key, value] of Object.entries(rt.worldState)) {
            writeKey("worldState", key, value);
        }
    }
    if (isPlainObject(rt.serversideQualityOfLife)) {
        for (const [key, value] of Object.entries(rt.serversideQualityOfLife)) {
            writeKey("qol", key, value);
        }
    }
    if (isPlainObject(rt.privateServerTuning)) {
        for (const [key, value] of Object.entries(rt.privateServerTuning)) {
            writeKey("tuning", key, value);
        }
    }

    return rawTemplate;
};
