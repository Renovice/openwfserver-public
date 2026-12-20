import fs from "fs";
import path from "path";
import { repoDir } from "../helpers/pathHelper.ts";
import { args } from "../helpers/commandLineArguments.ts";
import type { Request } from "express";
import configDefaults from "../../config-vanilla.json" with { type: "json" };
import type { TConfigAlertKey } from "../constants/configAlerts.ts";
import gameToBuildVersionInt from "../constants/gameToBuildVersionInt.ts";
import { hydrateStructuredConfig, isStructuredConfig } from "../helpers/configLayoutHelper.ts";

export type TRegionId = "ASIA" | "OCEANIA" | "EUROPE" | "RUSSIA" | "NORTH_AMERICA" | "SOUTH_AMERICA";

export interface IHubServer {
    address: string;
    regions?: TRegionId[];
    dtlsUnsupported?: boolean;
}

export interface IWebuiConfig {
    enabled?: boolean;
    adminOnly?: boolean;
    defaultLanguage?: string;
    nonAdminPermissions?: Record<string, boolean | Record<string, boolean>>;
}

export type TLogLevel = "error" | "warn" | "info" | "http" | "debug" | "trace";

export const qolConfigIntroducedIn = {
    tutorialGivesStanceMods: "38.5.0",
    twentythreeHourMasteryRankCooldown: "38.0.0",
    doubleDailySynthesisEndoReward: "22.13.4", // change actually made in 22.13.3
    tylRegorDropsTwoEquinoxParts: "42.0.0",
    railjackExtraResourceBundlesReward: "27.2.0",
    railjackSteelEssencesReward: "43.0.6",
    instantPetStasisRecovery: "28.0.0",
    noPetStatDecay: "29.5.0"
} as const satisfies Record<string, keyof typeof gameToBuildVersionInt>;

type TQolConfigKey = keyof typeof qolConfigIntroducedIn;

export interface IConfig {
    // Download missing stripped assets from DE's public content host. Defaults to true.
    "Stream Assets from DE"?: boolean;
    /** Legacy fallback when "Stream Assets from DE" is omitted. */
    fetchStrippedAssets?: boolean;
    /** @deprecated */ mongodbUrl?: string;
    database:
        | string
        | {
              engine: "MongoDB 7.0" | "MongoDB 8.0";
              dbPath: string;
          };
    logger: {
        files: boolean;
        /** @deprecated */ level?: TLogLevel;
        fileLevel?: TLogLevel;
        consoleLevel?: TLogLevel;
        format?: string;
    };
    myAddress: string;
    bindAddress?: string;
    httpPort?: number;
    httpsPort?: number;
    httpsCertFile?: string;
    httpsKeyFile?: string;
    ircExecutable?: string;
    ircAddress?: string;
    hubExecutable?: string;
    /** @deprecated */ hubAddress?: string;
    hubServers?: IHubServer[];
    noHubDiscrimination?: boolean;
    /** @deprecated */ nrsAddress?: string;
    nrsAddresses?: string[];
    dtls?: number;
    administratorNames?: string[];
    autoCreateAccount?: boolean;
    fallbackBuildLabel?: string;
    skipTutorial?: boolean;
    fullyStockedVendors?: boolean;
    skipClanKeyCrafting?: boolean;
    webui?: IWebuiConfig;
    unfaithfulBugFixes?: {
        ignore1999LastRegionPlayed?: boolean;
        fixXtraCheeseTimer?: boolean;
        useAnniversaryTagForOldGoals?: boolean;
        giveBreedingGroundsRewardsAtSum?: boolean;
    };
    worldState?: {
        creditBoostMultiplier?: number;
        affinityBoostMultiplier?: number;
        resourceBoostMultiplier?: number;
        resourceBoostAffectsAllPickups?: boolean;
        tennoLiveRelay?: boolean;
        baroTennoConRelay?: boolean;
        baroAlwaysAvailable?: boolean;
        baroFullyStocked?: boolean;
        baroRelayOverride?: number;
        evilBaroStage?: number;
        evilBaroYear?: number;
        varziaFullyStocked?: boolean;
        vanguardVaultRelics?: boolean;
        wolfHunt?: number;
        gargoylesCry?: boolean;
        scarletSpear?: boolean;
        orphixVenom?: boolean;
        bloodOfPerita?: boolean;
        longShadow?: boolean;
        hallowedFlame?: boolean;
        anniversary?: number;
        hallowedNightmares?: boolean;
        hallowedNightmaresRewardsOverride?: number;
        naberusNightsOverride?: boolean;
        // Epoch Operation: Taubound (2026-10-15 to 2026-11-17 live): Eris alert missions reward Moonflesh,
        // redeemable at Praghasa's vendor (already served generically - it's just another generated vendor).
        // Real community-wide progress (Clan Trophies, the world-state goal's HealthPct) isn't something a
        // private server can track across all players; epochOperationTauboundProgressOverride fakes the
        // displayed percentage (0-100) the same way other community-goal overrides already do.
        epochOperationTaubound?: boolean;
        // World-state override flags sent in Tmp (read by the client's GetWorldStateOverride), merged
        // over the built-in ones, e.g. { "rttf": false } to lock the Tau Prologue final part again.
        tmpOverrides?: Record<string, unknown>;
        epochOperationTauboundProgressOverride?: number;
        // Child clocks: finishing an activity rolls it to its next rotation at once with a fresh timer.
        // Per activity; missing or true = on, false = wait for the normal reset.
        nextRotationOnCompletion?: Partial<
            Record<"archonHunt" | "circuit" | "calendar" | "sorties" | "eda" | "eta" | "cryobells", boolean>
        >;
        proxyRebellion?: boolean;
        proxyRebellionRewardsOverride?: number;
        qtccAlerts?: boolean;
        galleonOfGhouls?: number;
        ghoulEmergenceOverride?: boolean;
        plagueStarOverride?: boolean;
        starDaysOverride?: boolean;
        saintPatrickOverride?: boolean;
        prideOverride?: boolean;
        xmasOverride?: boolean;
        lunarNewYear?: string;
        dogDaysOverride?: boolean;
        dogDaysRewardsOverride?: number;
        operationAtramentum?: boolean;
        operationAtramentumProgressOverride?: number;
        bellyOfTheBeast?: boolean;
        bellyOfTheBeastProgressOverride?: number;
        eightClaw?: boolean;
        eightClawProgressOverride?: number;
        thermiaFracturesOverride?: boolean;
        thermiaFracturesProgressOverride?: number;
        invasionGrineerCount?: number;
        invasionCorpusCount?: number;
        invasionOutbreakCount?: number;
        invasionGoal?: number;
        invasionSimulatedHours?: number;
        invasionSpreadHours?: number;
        invasionRestHoursOverride?: number;
        constructionPctPerDay?: number;
        constructionPctPerWin?: number;
        constructionEventMissions?: number;
        constructionEventDays?: number;
        relayEventMercuryOverride?: string;
        relayEventEarthOverride?: string;
        relayEventSaturnOverride?: string;
        relayEventPlutoOverride?: string;
        eidolonOverride?: string;
        vallisOverride?: string;
        duviriOverride?: string;
        nightwaveOverride?: string;
        nightwaveEpisode?: number;
        nightwaveDebugShopWarframeAppearance?: boolean;
        nightwaveDebugShopWeaponAppearance?: boolean;
        nightwaveDebugShopOperatorCompanionVehicleAppearance?: boolean;
        nightwaveDebugShopProfileEmotesInterface?: boolean;
        nightwaveDebugShopDecorations?: boolean;
        nightwaveDebugShopArcanes?: boolean;
        nightwaveDebugShopMods?: boolean;
        nightwaveDebugShopResources?: boolean;
        // These sell the actual unlock (a new Warframe/Weapon/Companion), not the cosmetic appearance.
        nightwaveDebugShopWarframes?: boolean;
        nightwaveDebugShopWeapons?: boolean;
        nightwaveDebugShopCompanions?: boolean;
        nightwaveDebugShopGear?: boolean;
        nightwaveDebugShopRecipes?: boolean;
        // nightwaveDebugShopRecipes already excludes these (internal quest-key/Railjack-Helminth "feature"
        // markers, plus a few legitimate Codex-hidden rewards like Umbra Forma); set this too to include them.
        nightwaveDebugShopRecipesIncludeHiddenFromCodex?: boolean;
        nightwaveDebugShopHideRegular?: boolean;
        nightwaveStandingMultiplier?: number;
        nemesisAlwaysGiveEphemera?: boolean;
        // A new Kuva Lich / Sister of Parvos spawns with one of your equipped weapons (primary, secondary,
        // melee) that is in its weapon pool (Kuva weapons for liches, Tenet weapons for sisters), chosen
        // evenly at random among the eligible ones, even if you already own it (Valence Fusion farming).
        // With no eligible weapon equipped the stock random roll is used.
        // Infested liches carry no weapon and are unaffected.
        nemesisWeaponFromLoadout?: boolean;
        nightwaveExcludedChallenges?: string[];
        classicAlerts?: boolean;
        allTheFissures?: string;
        varziaOverride?: string;
        circuitGameModes?: string[];
        darvoStockMultiplier?: number;
        communitySynthesisTarget?: number;
        communitySynthesisProgress?: number;
        snowdayShowdown?: boolean;
        breedingGrounds?: boolean;
    } & Partial<Record<TConfigAlertKey, boolean>>;
    serversideQualityOfLife?: Record<TQolConfigKey, boolean | null> & {
        helminthSubsumeHours?: number;
        /** Toggleable custom standing curve for all standard syndicates (R0-R5; 3-rank syndicates like Necraloid use R0-R3). */
        syndicateRankCurve?: {
            enabled?: boolean;
            R0?: number;
            R1?: number;
            R2?: number;
            R3?: number;
            R4?: number;
            R5?: number;
        };
        /** Toggleable custom standing caps for special syndicates (Operational Supply / Plague Star & Cephalon Simaris). */
        specialSyndicateRankCurve?: {
            enabled?: boolean;
            plagueStar?: {
                R0?: number;
                R1?: number;
                R2?: number;
                R3?: number;
            };
            simaris?: {
                maxStanding?: number;
            };
        };
        /** When true, gaining standing keeps Allied (+50%) bonuses and skips Opposed (-50%) / Enemy (-100%) losses. */
        noSyndicateRivalLoss?: boolean;
    };
    privateServerTuning?: {
        enabled?: boolean;
        targetEmails?: string[];
        targetDisplayNames?: string[];
        missionTypeRewardMultipliers?: Record<string, number>;
        spyVaultRewardMultiplier?: number;
        enemyCacheRewardMultiplier?: number;
        railjackMissionRewardMultiplier?: number;
        railjackMandatoryObjectiveRewardMultiplier?: number;
        railjackOptionalObjectiveRewardMultiplier?: number;
        railjackEndOfMissionBonusResourceBundleMultiplier?: number;
        railjackVoidStormRewardMultiplier?: number;
        bountyRewardMultiplier?: number;
        alertRewardMultiplier?: number;
        sortieRewardMultiplier?: number;
        archonHuntRewardMultiplier?: number;
        eventMissionRewardMultiplier?: number;
        questMissionRewardMultiplier?: number;
        duviriMissionRewardMultiplier?: number;
        periodicMissionRewardMultiplier?: number;
        netracellRewardMultiplier?: number;
        circuitRewardMultiplier?: number;
        calendar1999RewardMultiplier?: number;
        entropicKuvaRewardMultiplier?: number;
        standingRewardMultiplier?: number;
        circuitProgressMultiplier?: number;
        deepArchimedeaMultiplier?: number;
        temporalArchimedeaMultiplier?: number;
        descendiaMultiplier?: number;
        icebindRewardMultiplier?: number;
        invasionBattlePayMultiplier?: number;
        dailyLoginMultiplier?: number;
        grantFounderItems?: boolean;
        founderRank?: number;
        /** When true, grants the historical 2015 Warframe China (ChangYou) Founders items up to chinaFounderRank (1=Spira Prime, 2=+Nikana Prime, 3=+Excalibur Umbra Prime & Therion Helmet). */
        grantChinaFounderItems?: boolean;
        chinaFounderRank?: number;
        instantFoundryBuilds?: boolean;
        grantCompletedEventRewards?: boolean;
        // Event progress fills on one mission, separately per bar, for every event that has that bar. Personal:
        // milestones jump to the last one (every crossed reward is delivered). Community: your copy of the shared bar
        // shows complete once you contribute. Rewards amounts are untouched; those are alertRewardMultiplier /
        // eventMissionRewardMultiplier.
        oneMissionPersonalEventCompletion?: boolean;
        oneMissionCommunityEventCompletion?: boolean;
        // Multiply each event progress upload (a run, a closed fissure, ...). Personal = your own milestone bar
        // (every crossed milestone is still delivered); community = your copy of the shared bar, and community
        // milestone bonuses (e.g. Thermia's 2x credits/resources) unlock from it. 1/absent = vanilla.
        personalEventProgressMultiplier?: number;
        communityEventProgressMultiplier?: number;
        soloEventMilestoneRewards?: boolean; // custom add-on: grant stub community-event milestone rewards solo (see inventoryService.ts)
        grantTennogenItems?: boolean;
        suppressAutomaticCosmeticGrantsForEmails?: string[];
        noDailyStandingLimits?: boolean;
        /** Optional custom finite daily standing cap used when noDailyStandingLimits is false. */
        customDailyStandingLimit?: {
            enabled?: boolean;
            cap?: number;
        };
        noDailyFocusLimit?: boolean;
        nemesisHenchmenKillsMultiplier?: number;
        nemesisHintProgressMultiplier?: number;
        nemesisAntivirusGainMultiplier?: number;
        unlockAllSimulacrumScans?: boolean;
        market?: {
            allBundles?: boolean;
            // allBundles already skips anything DE flagged excludeFromMarket (retired packs, Collections like
            // PrestigePackCollection); set this too if you want those shown anyway.
            allBundlesIncludeHiddenFromMarket?: boolean;
            tennogenForPlatinum?: boolean;
            tennogenPlatinumPrice?: number;
            // tennogenForPlatinum alone both prices these items AND lists them in the TENNOGEN category's
            // Items array, which is what makes them show up in the Market's Featured carousel. This splits
            // that second part out: with tennogenForPlatinum on but this off, the items still get priced
            // FlashSales entries (ShowInMarket/PremiumOverride), just without being pushed into Featured.
            tennogenShowInFeatured?: boolean;
            // tennogenForPlatinum already skips anything DE flagged excludeFromMarket (bundle-only
            // components like the PaxDuviricus Ascophilia pieces); set this too if you want those sold
            // as well. tennogenForPlatinum is itself a non-vanilla convenience already (these items are
            // Steam-purchase-only on PC in real DE), so this isn't an accuracy knob, just more of it.
            tennogenIncludeHiddenFromMarket?: boolean;
            // Unified toggleable Arsenal cosmetic preview & purchase controls (client Lua reads via
            // /custom/arsenalCosmeticsConfig). Keeps the Market fast & vanilla while unlocking
            // TennoGen, native Platinum bundle links, and unpriced exclusive cosmetics inside Arsenal.
            arsenalCosmetics?: {
                unlockTennoGen?: boolean;
                showAllCosmeticsInArsenal?: boolean;
                allowPlatBundleLinks?: boolean;
                fallbackPrices?: {
                    primeOperatorSuit?: number;
                    primeSyandanaOrEphemera?: number;
                    primeArmorOrAccessory?: number;
                    primeSigilOrGlyph?: number;
                    heirloomSkin?: number;
                    heirloomSigna?: number;
                    warframeSkin?: number;
                    syandanaOrEphemera?: number;
                    tennogen?: number;
                    helmet?: number;
                    weaponSkin?: number;
                    operatorSuit?: number;
                    shipSkin?: number;
                    armor?: number;
                    animationOrEmote?: number;
                    colorPalette?: number;
                    sigilGlyphEmblem?: number;
                };
            };
        };
        missionPlatinumReward?: {
            min: number;
            max: number;
            asFreePlatinum?: boolean;
        };
        missionRegalAyaReward?: number;
        relicRewards?: {
            // "rolled" (default if omitted) = vanilla: one weighted random reward per relic, odds shifting by
            // refinement. "allOfRefinementRarity" = for each VPQ_* key listed in refinementRarity below, grant
            // every reward of the mapped rarity at once instead of rolling one (see relicHelper.ts).
            mode?: "rolled" | "allOfRefinementRarity";
            // Only used when mode is "allOfRefinementRarity". Key is relic.quality ("VPQ_BRONZE" = Intact,
            // "VPQ_SILVER" = Exceptional, "VPQ_GOLD" = Flawless, "VPQ_PLATINUM" = Radiant); value is which
            // rarity bucket to grant in full for relics of that refinement. A quality left out of this map
            // keeps the normal single weighted roll.
            refinementRarity?: Record<string, "COMMON" | "UNCOMMON" | "RARE" | "LEGENDARY">;
        };
        dailyTributeCatchup?: {
            enabled?: boolean;
            targetDay?: number;
            allowMultiplePerCalendarDay?: boolean;
        };
    };
    inventoryDefaults?: Record<string, any>;
    tunables?: {
        useLoginToken?: boolean;
        prohibitSkipMissionStartTimer?: boolean;
        prohibitDisableProfanityFilter?: boolean;
        prohibitFovOverride?: boolean;
        prohibitFreecam?: boolean;
        prohibitTeleport?: boolean;
        prohibitScripts?: boolean;
        motd?: string;
        udpProxyUpstream?: string;
    };
    dev?: {
        keepVendorsExpired?: boolean;
        teshinWeeklyRotation?: number; // Experiment: rotate the order of Teshin's RotatedWeekly offers by this many places.
    };
}

export const serverCheatBooleans = [
    "skipTutorial",
    "skipClanKeyCrafting",
    "fullyStockedVendors",
    "noHubDiscrimination"
] as const satisfies readonly (keyof IConfig)[];

export const worldStateNumberOptions = {
    darvoStockMultiplier: { default: 1, step: 0.01 },
    creditBoostMultiplier: { default: 0, min: 0, max: 1000000 },
    affinityBoostMultiplier: { default: 0, min: 0, max: 1000000 },
    resourceBoostMultiplier: { default: 0, min: 0, max: 1000000 },
    nightwaveEpisode: { default: 1, min: 1, max: 5 },
    invasionGrineerCount: { default: 1, min: 0, max: 5 },
    invasionCorpusCount: { default: 1, min: 0, max: 5 },
    invasionOutbreakCount: { default: 2, min: 0, max: 5 },
    invasionGoal: { default: 30000, min: 1, max: 100000 },
    invasionSimulatedHours: { default: 36, min: 0, max: 720 },
    invasionSpreadHours: { default: 2, min: 0, max: 72 },
    invasionRestHoursOverride: { min: 0, max: 72 },
    constructionPctPerDay: { default: 0.75, min: 0, max: 100, step: 0.01 },
    constructionPctPerWin: { default: 1, min: 0, max: 100, step: 0.01 },
    constructionEventMissions: { default: 30, min: 1, max: 100000 },
    constructionEventDays: { default: 4, min: 1, max: 30 },
    operationAtramentumProgressOverride: { default: 0, min: 0, max: 100 },
    bellyOfTheBeastProgressOverride: { default: 0, min: 0, max: 100 },
    eightClawProgressOverride: { default: 0, min: 0, max: 100 },
    thermiaFracturesProgressOverride: { default: 0, min: 0, max: 100 },
    epochOperationTauboundProgressOverride: { default: 0, min: 0, max: 100 },
    communitySynthesisTarget: { default: 0, min: 0, max: 10 },
    communitySynthesisProgress: { default: 0, min: 0, max: 100, step: 0.1 }
} as const satisfies Partial<
    Record<keyof NonNullable<IConfig["worldState"]>, { default?: number; min?: number; max?: number; step?: number }>
>;

export const configRemovedOptionsKeys = [
    "unlockallShipFeatures",
    "testQuestKey",
    "lockTime",
    "starDays",
    "platformCDNs",
    "completeAllQuests",
    "worldSeed",
    "unlockAllQuests",
    "unlockAllMissions",
    "version",
    "matchmakingBuildId",
    "buildLabel",
    "infiniteResources",
    "testMission",
    "skipStoryModeChoice",
    "NRS",
    "myIrcAddresses",
    "skipAllDialogue",
    "infiniteCredits",
    "infinitePlatinum",
    "infiniteEndo",
    "infiniteRegalAya",
    "infiniteHelminthMaterials",
    "claimingBlueprintRefundsIngredients",
    "dontSubtractPurchaseCreditCost",
    "dontSubtractPurchasePlatinumCost",
    "dontSubtractPurchaseItemCost",
    "dontSubtractPurchaseStandingCost",
    "dontSubtractVoidTraces",
    "dontSubtractConsumables",
    "universalPolarityEverywhere",
    "unlockDoubleCapacityPotatoesEverywhere",
    "unlockExilusEverywhere",
    "unlockArcanesEverywhere",
    "unlockAllProfitTakerStages",
    "unlockAllSimarisResearchEntries",
    "unlockAllScans",
    "unlockAllShipFeatures",
    "unlockAllCapturaScenes",
    "noDailyStandingLimits",
    "noDailyFocusLimit",
    "noArgonCrystalDecay",
    "noMasteryRankUpCooldown",
    "noVendorPurchaseLimits",
    "noDecoBuildStage",
    "noDeathMarks",
    "noKimCooldowns",
    "syndicateMissionsRepeatable",
    "instantFinishRivenChallenge",
    "instantResourceExtractorDrones",
    "noResourceExtractorDronesDamage",
    "baroAlwaysAvailable",
    "baroFullyStocked",
    "missionsCanGiveAllRelics",
    "exceptionalRelicsAlwaysGiveBronzeReward",
    "flawlessRelicsAlwaysGiveSilverReward",
    "radiantRelicsAlwaysGiveGoldReward",
    "disableDailyTribute",
    "noDojoRoomBuildStage",
    "noDojoDecoBuildStage",
    "fastDojoRoomDestruction",
    "noDojoResearchCosts",
    "noDojoResearchTime",
    "fastClanAscension",
    "unlockAllSkins",
    "unlockAllFlavourItems",
    "unlockAllShipDecorations",
    "unlockAllDecoRecipes",
    "spoofMasteryRank",
    "relicRewardItemCountMultiplier",
    "nightwaveStandingMultiplier"
];
if (args.docker) {
    configRemovedOptionsKeys.push("bindAddress");
    configRemovedOptionsKeys.push("httpPort");
    configRemovedOptionsKeys.push("httpsPort");
}

export const configPath = path.join(repoDir, args.configPath ?? "config.json");

export const config: IConfig = {
    database: "mongodb://127.0.0.1:27017/openWF",
    logger: {
        files: true,
        level: "trace"
    },
    myAddress: "localhost"
};

export let rawStructuredConfig: Record<string, unknown> | undefined;

export const loadConfig = (): void => {
    const parsed: unknown = JSON.parse(fs.readFileSync(configPath, "utf-8"));
    rawStructuredConfig = isStructuredConfig(parsed) ? parsed : undefined;
    const newConfig = hydrateStructuredConfig(parsed);

    // Set all values to undefined now so if the new config.json omits some fields that were previously present, it's correct in-memory.
    for (const key of Object.keys(config)) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        (config as any)[key] = undefined;
    }

    Object.assign(config, newConfig);
};

export const getReflexiveAddress = (request: Request): { myAddress: string; myUrlBase: string } => {
    let myAddress: string;
    let myUrlBase: string = request.protocol + "://";
    if (request.host.indexOf("warframe.com") == -1) {
        // Client request was redirected cleanly, so we know it can reach us how it's reaching us now.
        myAddress = request.hostname;
        myUrlBase += request.host;
    } else {
        // Don't know how the client reached us, hoping the config does.
        myAddress = config.myAddress;
        myUrlBase += myAddress;
        const port: number = request.protocol == "http" ? config.httpPort || 80 : config.httpsPort || 443;
        if (port != (request.protocol == "http" ? 80 : 443)) {
            myUrlBase += ":" + port;
        }
    }
    return { myAddress, myUrlBase };
};

export const configIdToIndexable = (id: string): [Record<string, boolean | string | number | undefined>, string] => {
    let obj = config as unknown as Record<string, never>;
    const arr = id.split(".");
    while (arr.length > 1) {
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        obj[arr[0]] ??= {} as never;
        obj = obj[arr[0]];
        arr.splice(0, 1);
    }
    return [obj, arr[0]];
};

export interface IWebServerParams {
    address: string;
    httpPort: number;
    httpsPort: number;
    certFile: string;
    keyFile: string;
}

export const getWebServerParams = (): IWebServerParams => {
    return {
        address: config.bindAddress || "0.0.0.0",
        httpPort: config.httpPort || 80,
        httpsPort: config.httpsPort || 443,
        certFile: config.httpsCertFile || "static/cert/cert.pem",
        keyFile: config.httpsKeyFile || "static/cert/key.pem"
    };
};

export const getNrsAddresses = (): [string, number][] => {
    return (config.nrsAddresses ?? []).map(nrsAddr => {
        nrsAddr = nrsAddr.replaceAll("%THIS_MACHINE%", "127.0.0.1");
        let nrsPort = 4950;
        const colon = nrsAddr.indexOf(":");
        if (colon != -1) {
            nrsPort = parseInt(nrsAddr.substring(colon + 1));
            nrsAddr = nrsAddr.substring(0, colon);
        }
        return [nrsAddr, nrsPort];
    });
};

export const getConfigFallback = (id: string): boolean | null | undefined => {
    const [section, key] = id.split(".");
    if (section == "serversideQualityOfLife") {
        return configDefaults.serversideQualityOfLife[key as TQolConfigKey] as boolean | null | undefined;
    }
    return undefined;
};

export const shouldDoServerQol = (key: TQolConfigKey, clientBuildVersion: number): boolean => {
    const value = config.serversideQualityOfLife?.[key];
    return (
        (value !== undefined ? value : configDefaults.serversideQualityOfLife[key]) ??
        clientBuildVersion >= gameToBuildVersionInt[qolConfigIntroducedIn[key]]
    );
};
