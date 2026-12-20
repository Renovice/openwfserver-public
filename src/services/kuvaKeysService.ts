// Icebind Cryobells ("KuvaKeys"), client 44.1.0 (build 2026.10.06.16.12).
// Protocol: work/research/U44.1.0-2026-10-08/kuvapath-protocol/PROTOCOL.md in the RENOVICE workspace.
// Policy (user, 2026-10-08, "match DE"): 3 weekly offers of KuvaKeyOne, Monday 00:00 UTC reset, 6 owned at most,
// child clock (user, 2026-10-08, like Archon Hunt / Circuit / Descendia): finishing a run with each of the three
// offers' Cryobells rolls them to the next rotation at once (three fresh offers, a fresh full week on the reset timer;
// config worldState.nextRotationOnCompletion.cryobells, default on),
// one Cryobell consumed per successful run, guaranteed Riven Splicer, Cryobell Sumdali on the first completion,
// chest rewards rolled from DE's published Crested Frozen / Frozen Chest tables.
import { ExportRewards } from "warframe-public-export-plus";
import type { TInventoryDatabaseDocument } from "../models/inventoryModels/inventoryModel.ts";
import type {
    IKuvaKeyChoice,
    IKuvaKeysRewardsClient,
    IKuvaKeysRewardsDatabase
} from "../types/inventoryTypes/inventoryTypes.ts";
import type { IMissionInventoryUpdateRequest } from "../types/requestTypes.ts";
import type { IMissionReward } from "../types/missionTypes.ts";
import { EPOCH, unixTimesInMs } from "../constants/timeConstants.ts";
import { fromOid, toMongoDate } from "../helpers/inventoryHelpers.ts";
import { toStoreItem } from "./itemDataService.ts";
import { generateRewardSeed, SRng, type IRngResult } from "./rngService.ts";
import { logger } from "../utils/logger.ts";
import { config } from "./configService.ts";

export const KUVA_KEY_ITEM_TYPE = "/Lotus/Types/Items/KuvaKeys/KuvaKeyOne"; // LATEST_KUVA_KEY_ITEM; never KuvaKeyTest
export const KUVA_KEYS_OFFER_COUNT = 3;
export const KUVA_KEYS_MAX_OWNED = 6; // KUVA_KEYS_MAX_INVENTORY_AMOUNT; the client checks it too
export const ICEBIND_RIVEN_SPLICER = "/Lotus/Types/Items/MiscItems/RivenSplicer";
export const ICEBIND_SUMDALI = "/Lotus/Upgrades/Skins/Liset/CryobellHoodOrnament";
// Client decks (KuvaPathScriptTrigger _goldChestRewardManifest / _silverChestRewardManifest). Generated from DE's drop
// tables into current-public-export.json: rotation A is the item pool, rotation B the guaranteed Kuva.
export const ICEBIND_GOLD_CHEST_DECK = "/Lotus/Types/Game/MissionDecks/KuvaPathRewards/KuvaPathGoldRewards";
export const ICEBIND_SILVER_CHEST_DECK = "/Lotus/Types/Game/MissionDecks/KuvaPathRewards/KuvaPathSilverRewards";
const ICEBIND_SILVER_CHESTS_MAX = 3;
const SILVER_CHEST_SEED_CHURN = 6; // KuvaPath.lua: ChurnSeed(seed, numSilverRewardsCollected * 6)

// Next weekly reset: Monday 00:00 UTC, the same week boundary the server uses for weekly vendors and Archimedea.
const getKuvaKeysExpiry = (nowMs: number): Date =>
    new Date(EPOCH + (Math.trunc((nowMs - EPOCH) / unixTimesInMs.week) + 1) * unixTimesInMs.week);

// The client's JSON reader parses Seed as a signed 64-bit integer ("not a signed integer value"), so seeds use the
// full signed range, like the reward seeds. Stored as BigInt and written as raw JSON digits.
const generateKuvaKeySeed = (): bigint => {
    let seed = 0n;
    while (seed == 0n) seed = generateRewardSeed();
    return seed;
};

export const createKuvaKeysRewards = (nowMs: number): IKuvaKeysRewardsDatabase => {
    const seeds = new Set<bigint>();
    while (seeds.size < KUVA_KEYS_OFFER_COUNT) seeds.add(generateKuvaKeySeed());
    return {
        Expiry: getKuvaKeysExpiry(nowMs),
        Choices: [...seeds].map(seed => ({ ItemType: KUVA_KEY_ITEM_TYPE, Seed: seed, Claimed: false }))
    };
};

// Child clock: the next rotation after a run was finished with each of the current rotation's three Cryobells.
const createNextKuvaKeysRewards = (nowMs: number): IKuvaKeysRewardsDatabase => ({
    ...createKuvaKeysRewards(nowMs),
    Expiry: new Date(nowMs + unixTimesInMs.week)
});

export const toKuvaKeysRewardsClient = (rewards: IKuvaKeysRewardsDatabase): IKuvaKeysRewardsClient => ({
    Expiry: toMongoDate(rewards.Expiry),
    Choices: rewards.Choices.map(choice => ({
        ItemType: choice.ItemType,
        Seed: BigInt(choice.Seed),
        Claimed: choice.Claimed
    }))
});

// A seed from a parsed report: json-with-bigint yields a number for safe integers and a bigint beyond them.
const toSeed = (value: unknown): bigint | undefined => {
    if (typeof value == "bigint") return value;
    if (typeof value == "number" && Number.isSafeInteger(value)) return BigInt(value);
    if (typeof value == "string" && /^-?\d+$/.test(value)) return BigInt(value);
    return undefined;
};

const getChestDeck = (manifest: string): readonly (readonly IRngResult[])[] => {
    const deck = ExportRewards[manifest] as readonly (readonly IRngResult[])[] | undefined;
    if (!deck || deck.length != 2) throw new Error(`Icebind chest deck ${manifest} is missing from the generated data`);
    return deck;
};

// One chest, rolled like KuvaPath.lua OpenChestChildScript: the gold chest seeds the RNG with the Cryobell seed, silver
// chest N with ChurnSeed(seed, N * 6); then tier 0 (rotation A) and tier 1 (rotation B) each take one pick and one
// rewards-multiplier draw, the same pattern as the server's client-identical mission reward rolls.
export const rollIcebindChest = (seed: bigint, silverIndex?: number): IMissionReward[] => {
    const rng = new SRng(BigInt.asUintN(64, seed));
    if (silverIndex !== undefined) rng.churnSeed(silverIndex * SILVER_CHEST_SEED_CHURN);
    return getChestDeck(silverIndex === undefined ? ICEBIND_GOLD_CHEST_DECK : ICEBIND_SILVER_CHEST_DECK).map(
        rotation => {
            const drop = rng.randomReward(rotation)!;
            rng.randomFloat(); // GetRewardsMultiplier gate
            return { StoreItem: drop.type, ItemCount: drop.itemCount };
        }
    );
};

// Chest tags from KuvaKeysLib.AddEOMTagForPlayer: "SilverChest_N" (N = 1 + silver tags already present) per Frozen
// Chest and one "GoldChest_1" for the Crested Frozen Chest.
const getChestTags = (tags: readonly string[]): { silver: number[]; gold: boolean; ignored: string[] } => {
    const silver = new Set<number>();
    let gold = false;
    const ignored: string[] = [];
    for (const tag of tags) {
        const silverMatch = /^SilverChest_(\d+)$/.exec(tag);
        if (silverMatch && Number(silverMatch[1]) >= 1 && Number(silverMatch[1]) <= ICEBIND_SILVER_CHESTS_MAX) {
            silver.add(Number(silverMatch[1]));
        } else if (tag == "GoldChest_1") {
            gold = true;
        } else if (tag.startsWith("SilverChest_") || tag.startsWith("GoldChest_")) {
            ignored.push(tag);
        }
    }
    return { silver: [...silver].sort((a, b) => a - b), gold, ignored };
};

// The client only adds its chest roll to the local collected-store-item display list and reports the opened chests
// as CustomEOMTags, so the server rolls every chest. Proven live 2026-10-08: a run with three opened Frozen Chests
// reported no chest-pool item (its ActiveBoosters list holds the account's running boosters, not loot).
const rollIcebindChests = (seed: bigint, report: Partial<IMissionInventoryUpdateRequest>): IMissionReward[] => {
    const { silver, gold, ignored } = getChestTags(report.RewardInfo?.CustomEOMTags ?? []);
    if (ignored.length != 0) logger.warn(`Icebind chests: ignored unexpected tags ${ignored.join(",")}`);
    if (silver.length == 0 && !gold) return [];

    const rewards: IMissionReward[] = [];
    const rolled: string[] = [];
    const chests: { tag: string; silverIndex?: number }[] = [
        ...silver.map(n => ({ tag: `SilverChest_${n}`, silverIndex: n })),
        ...(gold ? [{ tag: "GoldChest_1" }] : [])
    ];
    for (const chest of chests) {
        const chestRewards = rollIcebindChest(seed, chest.silverIndex);
        rewards.push(...chestRewards);
        rolled.push(`${chest.tag}=${chestRewards.map(r => `${r.ItemCount}x${r.StoreItem}`).join("+")}`);
    }
    if (rolled.length != 0) logger.info(`Icebind chests: seed ${seed}, server rolled ${rolled.join(", ")}`);
    return rewards;
};

// Child clock: a successful run marks the current offer its Cryobell came from (by its unique seed). An offer also
// counts as finished when its taken Cryobell is no longer owned (used before this mark existed). When all three are
// finished, the Cryobells roll to the next rotation with a fresh week; the client reads the new offers from
// inventory.php and the next kuvaPath refresh. A Cryobell from an earlier rotation marks nothing.
const completeKuvaKeyOffer = (inventory: TInventoryDatabaseDocument, seed: bigint): void => {
    const rewards = inventory.KuvaKeysRewards;
    const choice = rewards?.Choices.find(c => c.Claimed && BigInt(c.Seed) == seed);
    if (!rewards || !choice || choice.Completed) return;
    choice.Completed = true;
    if (config.worldState?.nextRotationOnCompletion?.cryobells === false) return;
    const owned = new Set((inventory.KuvaKeys ?? []).map(k => BigInt(k.Seed)));
    const finished = (c: IKuvaKeyChoice): boolean => c.Completed === true || (c.Claimed && !owned.has(BigInt(c.Seed)));
    if (rewards.Choices.length != 0 && rewards.Choices.every(finished)) {
        inventory.KuvaKeysRewards = createNextKuvaKeysRewards(Date.now());
        logger.info(
            `Icebind: all three Cryobells finished, next rotation until ${inventory.KuvaKeysRewards.Expiry.toISOString()}`
        );
    }
};

// Mission end. Called only on the success path of missionInventoryUpdate (addMissionRewards).
// Consumes the reported Cryobell if this account owns it. `fixed` (the first-completion Sumdali, a one-time unlock) must
// not be scaled by privateServerTuning; `icebind` (the guaranteed Riven Splicer and the chest rolls) are the mode's own
// rewards and take icebindRewardMultiplier, like Descendia floor or Archimedea score rewards.
export const getIcebindMissionRewards = (
    inventory: TInventoryDatabaseDocument,
    report: Partial<IMissionInventoryUpdateRequest>
): { fixed: IMissionReward[]; icebind: IMissionReward[] } => {
    const none = { fixed: [], icebind: [] };
    const activeKey = report.RewardInfo?.ActiveKuvaKey;
    if (!activeKey) return none;

    // Same success test as missionInventoryUpdateController; the bounty exception there does not apply to Icebind.
    if (report.MissionStatus ? report.MissionStatus !== "GS_SUCCESS" : report.MissionFailed) {
        logger.info(`Icebind: run not successful (${report.MissionStatus ?? "MissionFailed"}), Cryobell kept`);
        return none;
    }
    // Same intermediate-report guard as KeyToRemove (https://onlyg.it/OpenWF/SpaceNinjaServer/issues/3910).
    if (report.EndOfMatchUpload === false) {
        logger.info(`Icebind: intermediate report (EndOfMatchUpload=false), Cryobell kept`);
        return none;
    }

    // Chests are granted with the Cryobell: a replayed report (Cryobell already consumed) grants nothing again.
    const itemId = typeof activeKey.ItemId == "object" ? fromOid(activeKey.ItemId) : undefined;
    const index = itemId ? (inventory.KuvaKeys?.findIndex(x => x._id.toString() == itemId) ?? -1) : -1;
    if (index == -1) {
        logger.warn(
            `Icebind: ActiveKuvaKey ${itemId ?? "<no ItemId>"} is not a Cryobell owned by this account; nothing consumed or granted`
        );
        return none;
    }
    const seed = BigInt(inventory.KuvaKeys![index].Seed);
    const reportedSeed = toSeed(activeKey.Seed);
    if (reportedSeed !== seed) {
        logger.warn(`Icebind: reported Cryobell seed ${String(activeKey.Seed)} differs from the owned seed ${seed}`);
    }

    if (inventory.dontSubtractKeys) {
        logger.debug(`Icebind: dontSubtractKeys is set, Cryobell ${itemId} kept`);
    } else {
        inventory.KuvaKeys!.splice(index, 1);
    }

    completeKuvaKeyOffer(inventory, seed);

    const fixed: IMissionReward[] = [];
    const firstCompletion = !inventory.FlavourItems.some(x => x.ItemType == ICEBIND_SUMDALI);
    if (firstCompletion) {
        fixed.push({ StoreItem: toStoreItem(ICEBIND_SUMDALI), ItemCount: 1 });
    }
    logger.info(
        `Icebind: completed with Cryobell ${itemId}, granting Riven Splicer${firstCompletion ? " and Cryobell Sumdali (first completion)" : ""}`
    );
    return {
        fixed,
        icebind: [{ StoreItem: toStoreItem(ICEBIND_RIVEN_SPLICER), ItemCount: 1 }, ...rollIcebindChests(seed, report)]
    };
};

// TEMPORARY DIAGNOSTIC (ICEBIND-PROBE): remove once PROTOCOL.md probe P4 (does the client report chest items?)
// and P5 (abort body) are confirmed live. Logs the whole missionInventoryUpdate body once per Icebind request.
const ICEBIND_PROBE_MAX_CHARS = 200 * 1024;
export const logIcebindProbe = (body: string, report: Pick<IMissionInventoryUpdateRequest, "RewardInfo">): void => {
    const tags = report.RewardInfo?.CustomEOMTags ?? [];
    const chestTags = tags.filter(tag => tag.startsWith("SilverChest_") || tag.startsWith("GoldChest_"));
    if (!report.RewardInfo?.ActiveKuvaKey && chestTags.length == 0) return;
    const truncated = body.length > ICEBIND_PROBE_MAX_CHARS;
    logger.info(
        `ICEBIND-PROBE missionInventoryUpdate (${body.length} chars${truncated ? `, truncated to ${ICEBIND_PROBE_MAX_CHARS}` : ""}, chest tags: ${chestTags.join(",") || "none"}): ${truncated ? body.substring(0, ICEBIND_PROBE_MAX_CHARS) : body}`
    );
};
