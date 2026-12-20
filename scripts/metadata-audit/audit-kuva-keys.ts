// Deterministic audit for the Icebind Cryobell ("KuvaKeys") server logic on an isolated temporary MongoDB.
// Covers POST /api/kuvaPath.php (Mode r/a/c), the inventory.php fields, the missionInventoryUpdate success path, the
// generated Icebind chest decks and server chest rolls, and exact signed 64-bit Cryobell seeds end to end.
import type { IInventoryDatabase } from "../../src/types/inventoryTypes/inventoryTypes.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import mongoose, { Types } from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { JSONParse, JSONStringify } from "json-with-bigint";
import { ExportRewards } from "warframe-public-export-plus";
import type { Request, Response, RequestHandler } from "express";
import { kuvaPathController } from "../../src/controllers/api/kuvaPathController.ts";
import { inventoryController } from "../../src/controllers/api/inventoryController.ts";
import { missionInventoryUpdateController } from "../../src/controllers/api/missionInventoryUpdateController.ts";
import {
    ICEBIND_GOLD_CHEST_DECK,
    ICEBIND_RIVEN_SPLICER,
    ICEBIND_SILVER_CHEST_DECK,
    ICEBIND_SUMDALI,
    KUVA_KEY_ITEM_TYPE,
    KUVA_KEYS_MAX_OWNED,
    KUVA_KEYS_OFFER_COUNT,
    createKuvaKeysRewards,
    rollIcebindChest
} from "../../src/services/kuvaKeysService.ts";
import { handleStoreItemAcquisition } from "../../src/services/purchaseService.ts";
import { Inventory } from "../../src/models/inventoryModels/inventoryModel.ts";
import { Account } from "../../src/models/loginModel.ts";
import { loadConfig, config } from "../../src/services/configService.ts";
import type { TPrivateServerTuning } from "../../src/services/privateServerTuningService.ts";
import { EPOCH, unixTimesInMs } from "../../src/constants/timeConstants.ts";
import { advanceEventClock, getEventClock } from "../../src/services/eventClockService.ts";
import { initLogger, deinitLogger, logger } from "../../src/utils/logger.ts";

loadConfig();
config.logger.files = false;
config.logger.consoleLevel = "error";
initLogger();
JSON.stringify = JSONStringify; // same BigInt-safe serialiser as src/index.ts

// Capture info/warn lines (the ICEBIND-PROBE diagnostic and the Icebind decisions).
const logged: string[] = [];
for (const level of ["info", "warn"] as const) {
    const original = logger[level];
    logger[level] = ((message: string, ...meta: unknown[]) => {
        logged.push(`${level}: ${message}`);
        return original(message, ...(meta as []));
    }) as typeof original;
}

const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), "openwf-kuva-keys-audit-"));
if (
    path.dirname(dbPath) !== path.resolve(os.tmpdir()) ||
    !path.basename(dbPath).startsWith("openwf-kuva-keys-audit-")
) {
    throw new Error("Unexpected temporary database path");
}
// Replies are parsed with json-with-bigint: a safe integer stays a number, anything larger becomes an exact bigint.
type TWireSeed = number | bigint;
interface IWireRewards {
    Expiry: { $date: { $numberLong: string } };
    Choices: { ItemType: string; Seed: TWireSeed; Claimed: boolean }[];
}
interface IWireKey {
    ItemType: string;
    ItemId: { $oid: string };
    Seed: TWireSeed;
}
interface IWireReply {
    error?: string;
    KuvaKeysRewards: IWireRewards;
    InventoryChanges: {
        KuvaKeys: IWireKey[];
        RemovedIdItems?: { ItemId: { $oid: string } }[];
        MiscItems: { ItemType: string; ItemCount: number }[];
        FlavourItems: { ItemType: string }[];
    };
    KuvaKeys: IWireKey[];
    MissionRewards: { StoreItem: string; ItemCount: number }[];
    InventoryJson: string;
}
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

const splicerStoreItem = "/Lotus/StoreItems/Types/Items/MiscItems/RivenSplicer";
const sumdaliStoreItem = "/Lotus/StoreItems/Upgrades/Skins/Liset/CryobellHoodOrnament";
const originalTuning = config.privateServerTuning;
let mongo: MongoMemoryServer | undefined;
let checks = 0;
try {
    mongo = await MongoMemoryServer.create({
        binary: { version: "7.0.34" },
        instance: { dbPath, storageEngine: "wiredTiger" }
    });
    await mongoose.connect(mongo.getUri(), { dbName: "kuva_keys_audit" });
    const owner = new Types.ObjectId();
    await Account.collection.insertOne({
        _id: owner,
        Nonce: 2468135,
        email: "kuvakeys@test.invalid",
        password: "audit-only-not-a-credential",
        DisplayName: "kuva-keys-audit",
        BuildLabel: "2026.10.06.16.12/"
    });
    const reset = async (): Promise<void> => {
        await Inventory.deleteMany({});
        await Inventory.create({ accountOwnerId: owner });
    };
    const raw = async (): Promise<IInventoryDatabase> =>
        (await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner }))!;
    const call = async (
        controller: RequestHandler,
        body: object | string
    ): Promise<{ status: number; result: IWireReply; text: string }> => {
        let status = 200,
            text = "",
            result = {} as IWireReply;
        const req = {
            query: { accountId: owner.toString(), nonce: "2468135" },
            body: typeof body == "string" ? body : JSON.stringify(body),
            path: "/test"
        } as unknown as Request;
        const res = {
            status(code: number) {
                status = code;
                return this;
            },
            json(data: unknown) {
                // Round-trip through the production serialiser to check the exact wire shape and digits.
                text = JSON.stringify(data);
                result = JSONParse(text) as IWireReply;
                return this;
            },
            send() {
                return this;
            },
            end() {
                return this;
            }
        } as unknown as Response;
        await controller(req, res, () => {});
        return { status, result, text };
    };
    const refresh = (Force = false): ReturnType<typeof call> =>
        call(kuvaPathController, { Mode: "r", ItemType: KUVA_KEY_ITEM_TYPE, Force });
    const claim = (Index: unknown): ReturnType<typeof call> => call(kuvaPathController, { Mode: "a", Index });
    const assertSeed = (seed: TWireSeed): void => {
        assert.ok(typeof seed == "bigint" || Number.isSafeInteger(seed), `seed ${String(seed)}`);
        assert.ok(BigInt(seed) != 0n && BigInt(seed) >= INT64_MIN && BigInt(seed) <= INT64_MAX, `seed ${seed}`);
    };
    const assertRewardsShape = (rewards: IWireRewards): void => {
        assert.deepEqual(Object.keys(rewards).sort(), ["Choices", "Expiry"]);
        assert.deepEqual(Object.keys(rewards.Expiry), ["$date"]);
        assert.match(rewards.Expiry.$date.$numberLong, /^\d+$/);
        assert.equal(rewards.Choices.length, KUVA_KEYS_OFFER_COUNT);
        for (const choice of rewards.Choices) {
            assert.deepEqual(Object.keys(choice).sort(), ["Claimed", "ItemType", "Seed"]);
            assert.equal(choice.ItemType, KUVA_KEY_ITEM_TYPE);
            assertSeed(choice.Seed);
            assert.equal(typeof choice.Claimed, "boolean");
        }
    };
    const assertKeyShape = (key: IWireKey): void => {
        assert.deepEqual(Object.keys(key).sort(), ["ItemId", "ItemType", "Seed"]);
        assert.equal(key.ItemType, KUVA_KEY_ITEM_TYPE);
        assert.deepEqual(Object.keys(key.ItemId), ["$oid"]);
        assert.match(key.ItemId.$oid, /^[0-9a-f]{24}$/);
        assertSeed(key.Seed);
    };

    // --- Mode "r": 3 offers, Monday 00:00 UTC expiry, idempotent, regenerates only after expiry, Force no reroll.
    await reset();
    const before = Date.now();
    const first = await refresh();
    assert.equal(first.status, 200);
    assertRewardsShape(first.result.KuvaKeysRewards);
    const expiry = Number(first.result.KuvaKeysRewards.Expiry.$date.$numberLong);
    assert.equal((expiry - EPOCH) % unixTimesInMs.week, 0);
    assert.equal(new Date(expiry).getUTCDay(), 1);
    assert.equal(new Date(expiry).getUTCHours() + new Date(expiry).getUTCMinutes(), 0);
    assert.ok(expiry > before && expiry <= before + unixTimesInMs.week);
    assert.equal(new Set(first.result.KuvaKeysRewards.Choices.map(c => c.Seed)).size, KUVA_KEYS_OFFER_COUNT);
    checks += 9;
    assert.deepEqual((await refresh()).result, first.result);
    const forced = await refresh(true);
    assert.equal(forced.status, 200);
    assert.deepEqual(forced.result, first.result);
    assert.deepEqual(
        (await Promise.all(Array.from({ length: 4 }, (_, i) => refresh(i % 2 == 0)))).map(r => r.result),
        Array.from({ length: 4 }, () => first.result)
    );
    checks += 4;
    await Inventory.updateOne(
        { accountOwnerId: owner },
        { $set: { "KuvaKeysRewards.Expiry": new Date(before - 1000), "KuvaKeysRewards.Choices.0.Claimed": true } }
    );
    const regenerated = await refresh();
    assertRewardsShape(regenerated.result.KuvaKeysRewards);
    assert.equal(regenerated.result.KuvaKeysRewards.Expiry.$date.$numberLong, String(expiry));
    assert.notDeepEqual(regenerated.result.KuvaKeysRewards.Choices, first.result.KuvaKeysRewards.Choices);
    assert.ok(regenerated.result.KuvaKeysRewards.Choices.every(c => c.Claimed === false));
    checks += 4;

    // --- Mode "a": claim marks the choice, adds the key; rejections keep state and still carry KuvaKeysRewards.
    const offers = regenerated.result.KuvaKeysRewards;
    const claimed = await claim(1);
    assert.equal(claimed.status, 200);
    assertRewardsShape(claimed.result.KuvaKeysRewards);
    assert.deepEqual(
        claimed.result.KuvaKeysRewards.Choices.map(c => c.Claimed),
        [false, true, false]
    );
    assert.deepEqual(
        claimed.result.KuvaKeysRewards.Choices.map(c => c.Seed),
        offers.Choices.map(c => c.Seed)
    );
    assert.deepEqual(Object.keys(claimed.result.InventoryChanges as object), ["KuvaKeys"]);
    assert.equal(claimed.result.InventoryChanges.KuvaKeys.length, 1);
    const claimedKey = claimed.result.InventoryChanges.KuvaKeys[0];
    assertKeyShape(claimedKey);
    assert.equal(claimedKey.Seed, offers.Choices[1].Seed);
    let saved = await raw();
    assert.equal(saved.KuvaKeys?.length, 1);
    assert.equal(saved.KuvaKeys[0]._id.toString(), claimedKey.ItemId.$oid);
    checks += 10;
    for (const [index, reason] of [
        [1, "already claimed"],
        [3, "invalid index"],
        [-1, "invalid index"],
        [0.5, "invalid index"],
        ["0", "invalid index"]
    ] as const) {
        const rejected = await claim(index);
        assert.equal(rejected.status, 400, `claim ${String(index)}`);
        assert.equal(rejected.result.error, reason);
        assert.deepEqual(rejected.result.KuvaKeysRewards, claimed.result.KuvaKeysRewards);
        assert.equal(rejected.result.InventoryChanges, undefined);
        checks += 4;
    }
    assert.equal((await raw()).KuvaKeys?.length, 1);
    checks++;

    // Concurrent claims of the same pillar grant exactly one Cryobell.
    const racing = await Promise.all(Array.from({ length: 6 }, () => claim(0)));
    assert.equal(racing.filter(r => r.status == 200).length, 1);
    for (const r of racing) assertRewardsShape(r.result.KuvaKeysRewards);
    saved = await raw();
    assert.equal(saved.KuvaKeys?.length, 2);
    assert.deepEqual(
        saved.KuvaKeysRewards!.Choices.map(c => c.Claimed),
        [true, true, false]
    );
    checks += 4;

    // 6 owned blocks the claim (server-side cap); expired offers block it as well.
    await Inventory.updateOne(
        { accountOwnerId: owner },
        {
            $push: {
                KuvaKeys: {
                    $each: Array.from({ length: KUVA_KEYS_MAX_OWNED - 2 }, (_, i) => ({
                        _id: new Types.ObjectId(),
                        ItemType: KUVA_KEY_ITEM_TYPE,
                        Seed: 1000 + i
                    }))
                }
            }
        }
    );
    const full = await claim(2);
    assert.equal(full.status, 400);
    assert.equal(full.result.error, "Cryobell inventory is full");
    assert.equal(full.result.KuvaKeysRewards.Choices[2].Claimed, false);
    assert.equal((await raw()).KuvaKeys?.length, KUVA_KEYS_MAX_OWNED);
    checks += 4;
    await Inventory.updateOne(
        { accountOwnerId: owner },
        { $pop: { KuvaKeys: 1 }, $set: { "KuvaKeysRewards.Expiry": new Date(Date.now() - 1) } }
    );
    const expired = await claim(2);
    assert.equal(expired.status, 400);
    assert.equal(expired.result.error, "offers expired");
    assert.ok(expired.result.KuvaKeysRewards);
    checks += 3;
    await reset();
    const none = await claim(0);
    assert.equal(none.status, 400);
    assert.equal(none.result.error, "no Cryobell offers");
    checks += 2;

    // Child clock: taking all three Cryobells rolls nothing (the rotation advances only once all three runs are
    // finished, see the missionInventoryUpdate section).
    await refresh();
    const rotationSeeds = (await raw()).KuvaKeysRewards!.Choices.map(c => String(c.Seed));
    const takenAll = [await claim(0), await claim(1), await claim(2)].at(-1)!;
    assert.deepEqual(
        takenAll.result.KuvaKeysRewards.Choices.map(c => c.Claimed),
        [true, true, true]
    );
    assert.deepEqual(
        takenAll.result.KuvaKeysRewards.Choices.map(c => String(c.Seed)),
        rotationSeeds
    );
    checks += 2;
    await reset();

    // --- Mode "c": removes the owned key; an unknown key is rejected.
    await refresh();
    const toConsume = (await claim(0)).result.InventoryChanges.KuvaKeys[0].ItemId.$oid as string;
    await claim(1);
    // The KuvaKeysConsumeKeyCommand parser reads only InventoryChanges (RemovedIdItems is its removal list).
    const consumed = await call(kuvaPathController, { Mode: "c", ItemId: toConsume });
    assert.equal(consumed.status, 200);
    assert.equal(consumed.text, `{"InventoryChanges":{"RemovedIdItems":[{"ItemId":{"$oid":"${toConsume}"}}]}}`);
    saved = await raw();
    assert.equal(saved.KuvaKeys?.length, 1);
    assert.ok(saved.KuvaKeys.every(k => k._id.toString() != toConsume));
    const consumedAgain = await call(kuvaPathController, { Mode: "c", ItemId: toConsume });
    assert.equal(consumedAgain.status, 400);
    assert.deepEqual(consumedAgain.result, { error: "Cryobell not owned" });
    assert.equal((await call(kuvaPathController, { Mode: "c", ItemId: "not-an-id" })).status, 400);
    assert.equal((await raw()).KuvaKeys?.length, 1);
    checks += 8;
    await assert.rejects(call(kuvaPathController, { Mode: "x" }));
    checks++;

    // --- inventory.php: both fields, in wire shape.
    const inventoryReply = (await call(inventoryController, {})).result;
    assertRewardsShape(inventoryReply.KuvaKeysRewards);
    assert.deepEqual(
        inventoryReply.KuvaKeysRewards.Choices.map(c => c.Claimed),
        [true, true, false]
    );
    assert.equal(inventoryReply.KuvaKeys.length, 1);
    assertKeyShape(inventoryReply.KuvaKeys[0]);
    assert.equal(inventoryReply.KuvaKeys[0].ItemId.$oid, (await raw()).KuvaKeys![0]._id.toString());
    checks += 5;

    // --- Access gate (2026-10-08 finding): the client enforces it (the Yuvan Peak star-chart node and the Chrysalith
    // Melica port need ZarimanQuestKeyChain + EntratiQuestKeyChain; the pillar claim and the setup need an Elite
    // Archimedea node intro). The server adds no gate: an ineligible account gets the same normal reply shapes.
    for (const eligible of [true, false]) {
        await reset();
        if (eligible) {
            await Inventory.updateOne(
                { accountOwnerId: owner },
                {
                    $set: {
                        QuestKeys: [
                            { ItemType: "/Lotus/Types/Keys/ZarimanQuest/ZarimanQuestKeyChain", Completed: true },
                            { ItemType: "/Lotus/Types/Keys/EntratiLab/EntratiQuestKeyChain", Completed: true }
                        ],
                        NodeIntrosCompleted: ["EntratiLabConquestHardModeUnlocked"]
                    }
                }
            );
        }
        const gateRefresh = await refresh();
        assert.equal(gateRefresh.status, 200);
        assert.deepEqual(Object.keys(gateRefresh.result), ["KuvaKeysRewards"]);
        assertRewardsShape(gateRefresh.result.KuvaKeysRewards);
        const gateClaim = await claim(0);
        assert.equal(gateClaim.status, 200);
        assertKeyShape(gateClaim.result.InventoryChanges.KuvaKeys[0]);
        checks += 5;
    }

    // --- Signed 64-bit seeds: generated over the full range, stored as BSON Long, exact raw digits on the wire.
    const generatedSeeds = Array.from({ length: 20 }, () => createKuvaKeysRewards(Date.now()).Choices)
        .flat()
        .map(choice => choice.Seed);
    assert.ok(generatedSeeds.every(seed => seed != 0n && seed >= INT64_MIN && seed <= INT64_MAX));
    assert.ok(generatedSeeds.some(seed => seed > BigInt(Number.MAX_SAFE_INTEGER)));
    assert.ok(generatedSeeds.some(seed => seed < 0n) && generatedSeeds.some(seed => seed > 0n));
    checks += 3;
    const bigSeeds = [9007199254740993n, INT64_MAX, INT64_MIN];
    await reset();
    await Inventory.updateOne(
        { accountOwnerId: owner },
        {
            $set: {
                KuvaKeysRewards: {
                    Expiry: new Date(Date.now() + unixTimesInMs.day),
                    Choices: bigSeeds.map(seed => ({ ItemType: KUVA_KEY_ITEM_TYPE, Seed: seed, Claimed: false }))
                }
            }
        }
    );
    const bigInventory = await call(inventoryController, {});
    for (const seed of bigSeeds) assert.ok(bigInventory.text.includes(`"Seed":${seed},`), `inventory.php ${seed}`);
    assert.deepEqual(
        bigInventory.result.KuvaKeysRewards.Choices.map(c => c.Seed),
        bigSeeds
    );
    const bigClaims = [await claim(0), await claim(1), await claim(2)];
    bigClaims.forEach((bigClaim, i) => {
        assert.equal(bigClaim.status, 200);
        assert.equal(bigClaim.text.split(`"Seed":${bigSeeds[i]}`).length - 1, 2, `claim reply ${bigSeeds[i]}`);
        assert.equal(bigClaim.result.InventoryChanges.KuvaKeys[0].Seed, bigSeeds[i]);
    });
    assert.deepEqual(
        ((await raw()).KuvaKeys ?? []).map(k => BigInt(k.Seed)),
        bigSeeds
    );
    checks += 3 + 3 * 3 + 1;

    // Seeds stored as plain numbers by the first implementation stay valid (claimable and exact).
    await reset();
    await Inventory.collection.updateOne(
        { accountOwnerId: owner },
        {
            $set: {
                KuvaKeysRewards: {
                    Expiry: new Date(Date.now() + unixTimesInMs.day),
                    Choices: [123456789, 987654321, 4503599627370495].map(seed => ({
                        ItemType: KUVA_KEY_ITEM_TYPE,
                        Seed: seed,
                        Claimed: false
                    }))
                }
            }
        }
    );
    const legacyClaim = await claim(2);
    assert.equal(legacyClaim.status, 200);
    assert.equal(legacyClaim.result.InventoryChanges.KuvaKeys[0].Seed, 4503599627370495);
    assert.ok((await call(inventoryController, {})).text.includes(`"Seed":4503599627370495,"Claimed":true`));
    checks += 3;

    // --- Generated chest decks (main generated data): rotation A = item pool, rotation B = Kuva, each sums to 1.
    for (const manifest of [ICEBIND_GOLD_CHEST_DECK, ICEBIND_SILVER_CHEST_DECK]) {
        const deck = ExportRewards[manifest];
        assert.equal(deck.length, 2, manifest);
        for (const rotation of deck) {
            const sum = rotation.reduce((total, row) => total + row.probability!, 0);
            assert.ok(Math.abs(sum - 1) <= 0.0005, `${manifest} sums to ${sum}`);
        }
        assert.ok(deck[1].every(row => row.type == "/Lotus/StoreItems/Types/Items/MiscItems/Kuva"));
        assert.ok(deck[0].every(row => row.type != "/Lotus/StoreItems/Types/Items/MiscItems/Kuva"));
        assert.equal(deck[0].length, 13);
        checks += 6;
    }
    assert.deepEqual(
        ExportRewards[ICEBIND_GOLD_CHEST_DECK][1].map(r => [r.itemCount, r.probability]),
        [
            [7500, 0.69],
            [17500, 0.3],
            [100000, 0.01]
        ]
    );
    assert.deepEqual(
        ExportRewards[ICEBIND_SILVER_CHEST_DECK][1].map(r => [r.itemCount, r.probability]),
        [
            [1750, 0.65],
            [3500, 0.3],
            [7500, 0.05]
        ]
    );
    checks += 2;
    // Every row is grantable through the mission-reward store-item path.
    const chestTypes = [
        ...new Set(
            [ICEBIND_GOLD_CHEST_DECK, ICEBIND_SILVER_CHEST_DECK].flatMap(d => ExportRewards[d].flat().map(r => r.type))
        )
    ];
    assert.equal(chestTypes.length, 20); // 13 + 13 pool rows share 7 types, plus Kuva
    for (const type of chestTypes) {
        await reset();
        const fresh = (await Inventory.findOne({ accountOwnerId: owner }))!;
        const granted = await handleStoreItemAcquisition(type, fresh, 1, undefined, true);
        assert.ok(Object.keys(granted.InventoryChanges).length != 0, `not grantable: ${type}`);
        checks++;
    }
    checks++;
    // The roll is deterministic per seed and follows the published probabilities (20,000 seeds per chest kind).
    assert.deepEqual(rollIcebindChest(INT64_MIN, 2), rollIcebindChest(INT64_MIN, 2));
    checks++;
    for (const [manifest, silverIndex] of [
        [ICEBIND_GOLD_CHEST_DECK, undefined],
        [ICEBIND_SILVER_CHEST_DECK, 1],
        [ICEBIND_SILVER_CHEST_DECK, 3]
    ] as const) {
        const deck = ExportRewards[manifest];
        const counts = deck.map(rotation => rotation.map(() => 0));
        const samples = 20000;
        for (let i = 0; i < samples; i++) {
            const seed = BigInt.asIntN(64, (BigInt(i) + 1n) * 0x9e3779b97f4a7c15n);
            const rolled = rollIcebindChest(seed, silverIndex);
            assert.equal(rolled.length, 2);
            rolled.forEach((reward, tier) => {
                const index = deck[tier].findIndex(r => r.type == reward.StoreItem && r.itemCount == reward.ItemCount);
                assert.ok(index != -1);
                counts[tier][index]++;
            });
        }
        deck.forEach((rotation, tier) => {
            const total = rotation.reduce((sum, row) => sum + row.probability!, 0);
            rotation.forEach((row, index) => {
                const expected = row.probability! / total;
                const observed = counts[tier][index] / samples;
                const tolerance = 5 * Math.sqrt((expected * (1 - expected)) / samples) + 0.001;
                assert.ok(
                    Math.abs(observed - expected) <= tolerance,
                    `${manifest} ${row.type}: ${observed} vs ${expected}`
                );
                checks++;
            });
        });
    }

    // --- missionInventoryUpdate: success consumes the Cryobell, 1 Splicer per run, Sumdali on the first run only.
    // The Splicer and the chest rolls take icebindRewardMultiplier (5x), the Sumdali is never multiplied, and the run's
    // node rewards keep their delivery-path multiplier (Elitium from the same report is the 7x control).
    const multiplier = 7;
    const icebindMultiplier = 5;
    config.privateServerTuning = {
        enabled: true,
        bountyRewardMultiplier: multiplier,
        alertRewardMultiplier: multiplier,
        sortieRewardMultiplier: multiplier,
        archonHuntRewardMultiplier: multiplier,
        eventMissionRewardMultiplier: multiplier,
        questMissionRewardMultiplier: multiplier,
        duviriMissionRewardMultiplier: multiplier,
        periodicMissionRewardMultiplier: multiplier,
        netracellRewardMultiplier: multiplier,
        circuitRewardMultiplier: multiplier,
        entropicKuvaRewardMultiplier: multiplier,
        icebindRewardMultiplier: icebindMultiplier
    } as TPrivateServerTuning;
    await reset();
    await refresh();
    const keyA = (await claim(0)).result.InventoryChanges.KuvaKeys[0];
    const keyB = (await claim(1)).result.InventoryChanges.KuvaKeys[0];
    const keyC = (await claim(2)).result.InventoryChanges.KuvaKeys[0];
    const splicers = async (): Promise<number> =>
        (await raw()).MiscItems.find(x => x.ItemType == ICEBIND_RIVEN_SPLICER)?.ItemCount ?? 0;
    const sumdalis = async (): Promise<number> =>
        (await raw()).FlavourItems.filter(x => x.ItemType == ICEBIND_SUMDALI).length;
    const ownedKeyIds = async (): Promise<string[]> => ((await raw()).KuvaKeys ?? []).map(k => k._id.toString()).sort();
    const mission = (key: unknown, extra: Record<string, unknown> = {}, rewardInfo: object = {}): object => ({
        MissionStatus: "GS_SUCCESS",
        MissionFailed: false,
        EndOfMatchUpload: true,
        ...extra,
        RewardInfo: { node: "KuvaKeysAuditNode", ActiveKuvaKey: key, ...rewardInfo }
    });
    const probeLines = (): string[] => logged.filter(line => line.startsWith("info: ICEBIND-PROBE"));
    const chestPool = new Set(
        [ICEBIND_GOLD_CHEST_DECK, ICEBIND_SILVER_CHEST_DECK].flatMap(deck =>
            ExportRewards[deck].flat().map(r => r.type)
        )
    );
    type TReward = { StoreItem: string; ItemCount: number };
    const sortRewards = (rewards: TReward[]): TReward[] =>
        rewards
            .map(r => ({ StoreItem: r.StoreItem, ItemCount: r.ItemCount }))
            .sort((a, b) => a.StoreItem.localeCompare(b.StoreItem) || a.ItemCount - b.ItemCount);
    const chestRewards = (result: IWireReply): TReward[] =>
        sortRewards(result.MissionRewards.filter(r => chestPool.has(r.StoreItem)));

    logged.length = 0;
    const run1 = await call(
        missionInventoryUpdateController,
        mission(keyA, {}, { periodicMissionTag: "EliteAlert", CustomEOMTags: ["SilverChest_1", "GoldChest_1"] })
    );
    const rewardCount = (result: IWireReply, storeItem: string): number[] =>
        result.MissionRewards.filter(r => r.StoreItem == storeItem).map(r => r.ItemCount);
    assert.deepEqual(rewardCount(run1.result, splicerStoreItem), [icebindMultiplier]);
    assert.deepEqual(rewardCount(run1.result, sumdaliStoreItem), [1]);
    assert.deepEqual(rewardCount(run1.result, "/Lotus/StoreItems/Types/Items/MiscItems/Elitium"), [multiplier]);
    assert.deepEqual(
        run1.result.InventoryChanges.MiscItems.filter(x => x.ItemType == ICEBIND_RIVEN_SPLICER),
        [{ ItemType: ICEBIND_RIVEN_SPLICER, ItemCount: icebindMultiplier }]
    );
    assert.ok(
        (run1.result.InventoryChanges.FlavourItems as { ItemType: string }[]).some(x => x.ItemType == ICEBIND_SUMDALI)
    );
    assert.equal(await splicers(), icebindMultiplier);
    assert.equal(await sumdalis(), 1);
    assert.deepEqual(await ownedKeyIds(), [keyB.ItemId.$oid, keyC.ItemId.$oid].sort());
    const inventoryJson = JSON.parse(run1.result.InventoryJson) as { KuvaKeys: IWireKey[] };
    assert.deepEqual(
        (inventoryJson.KuvaKeys as { ItemId: { $oid: string } }[]).map(k => k.ItemId.$oid).sort(),
        [keyB.ItemId.$oid, keyC.ItemId.$oid].sort()
    );
    assert.equal(probeLines().length, 1);
    assert.match(probeLines()[0], /chest tags: SilverChest_1,GoldChest_1\): \{/);
    assert.ok(probeLines()[0].includes(keyA.ItemId.$oid));
    checks += 13;
    // Chest rewards, Kuva included, take icebindRewardMultiplier (5x), not the run's periodic path (7x).
    // The roll is the client's, seeded from the Cryobell seed.
    assert.deepEqual(
        chestRewards(run1.result),
        sortRewards(
            [...rollIcebindChest(BigInt(keyA.Seed), 1), ...rollIcebindChest(BigInt(keyA.Seed))].map(r => ({
                StoreItem: r.StoreItem,
                ItemCount: r.ItemCount * icebindMultiplier
            }))
        )
    );
    assert.ok(logged.some(line => line.startsWith(`info: Icebind chests: seed ${BigInt(keyA.Seed)}, server rolled`)));
    checks += 2;

    logged.length = 0;
    const run2 = await call(missionInventoryUpdateController, mission(keyB));
    assert.deepEqual(rewardCount(run2.result, splicerStoreItem), [icebindMultiplier]);
    assert.deepEqual(rewardCount(run2.result, sumdaliStoreItem), []);
    assert.equal(await splicers(), 2 * icebindMultiplier);
    assert.equal(await sumdalis(), 1);
    assert.deepEqual(await ownedKeyIds(), [keyC.ItemId.$oid]);
    assert.equal(probeLines().length, 1);
    checks += 6;
    // Child clock: two of three runs finished -> same rotation; the server-only marks never reach the client.
    const offerSeeds = [keyA, keyB, keyC].map(k => String(k.Seed));
    assert.deepEqual(
        (await raw()).KuvaKeysRewards!.Choices.map(c => [String(c.Seed), c.Completed === true]),
        offerSeeds.map((seed, i) => [seed, i < 2])
    );
    assert.ok(!(await refresh()).text.includes("Completed"));
    assert.ok(!(await call(inventoryController, {})).text.includes('"Completed"'));
    checks += 3;

    // A Cryobell this account does not own (or the same one again) consumes and grants nothing.
    for (const foreign of [
        { ...keyC, ItemId: { $oid: new Types.ObjectId().toString() } },
        keyA,
        { ItemType: KUVA_KEY_ITEM_TYPE, Seed: 5 }
    ]) {
        logged.length = 0;
        const run = await call(
            missionInventoryUpdateController,
            mission(foreign, {}, { CustomEOMTags: ["SilverChest_1", "GoldChest_1"] })
        );
        assert.deepEqual(rewardCount(run.result, splicerStoreItem), []);
        assert.deepEqual(rewardCount(run.result, sumdaliStoreItem), []);
        assert.equal(await splicers(), 2 * icebindMultiplier);
        assert.deepEqual(await ownedKeyIds(), [keyC.ItemId.$oid]);
        assert.ok(logged.some(line => line.startsWith("warn: Icebind: ActiveKuvaKey")));
        assert.equal(probeLines().length, 1);
        assert.deepEqual(chestRewards(run.result), []);
        checks += 7;
    }

    // Failure, abort and intermediate reports keep the Cryobell and grant nothing; the probe still records them.
    for (const extra of [
        { MissionStatus: "GS_FAILURE", MissionFailed: true },
        { MissionStatus: "GS_QUIT" },
        { MissionStatus: undefined, MissionFailed: true },
        { EndOfMatchUpload: false }
    ]) {
        logged.length = 0;
        const failed = await call(
            missionInventoryUpdateController,
            mission(keyC, extra, { CustomEOMTags: ["SilverChest_1", "GoldChest_1"] })
        );
        assert.equal(await splicers(), 2 * icebindMultiplier);
        assert.deepEqual(await ownedKeyIds(), [keyC.ItemId.$oid]);
        assert.equal(probeLines().length, 1);
        assert.deepEqual(chestRewards(failed.result), []);
        checks += 4;
    }

    // dontSubtractKeys keeps the Cryobell but still grants the Splicer.
    await Inventory.updateOne({ accountOwnerId: owner }, { $set: { dontSubtractKeys: true } });
    await call(missionInventoryUpdateController, mission(keyC));
    assert.equal(await splicers(), 3 * icebindMultiplier);
    assert.deepEqual(await ownedKeyIds(), [keyC.ItemId.$oid]);
    await Inventory.updateOne({ accountOwnerId: owner }, { $unset: { dontSubtractKeys: "" } });
    checks += 2;
    // Child clock: the third finished run rolls the Cryobells to the next rotation with a fresh week.
    const rolled = (await raw()).KuvaKeysRewards!;
    assert.ok(rolled.Choices.every(c => !c.Claimed && !c.Completed && !offerSeeds.includes(String(c.Seed))));
    assert.ok(Math.abs(rolled.Expiry.getTime() - (Date.now() + unixTimesInMs.week)) < 60_000);
    assert.ok(logged.some(line => line.startsWith("info: Icebind: all three Cryobells finished, next rotation")));
    checks += 3;

    // The probe is silent for ordinary missions and bounded for huge bodies.
    logged.length = 0;
    await call(missionInventoryUpdateController, {
        MissionStatus: "GS_SUCCESS",
        EndOfMatchUpload: true,
        RewardInfo: { node: "KuvaKeysAuditNode", CustomEOMTags: ["12MinWarNumObjectives0"] }
    });
    assert.equal(probeLines().length, 0);
    await call(missionInventoryUpdateController, {
        MissionStatus: "GS_SUCCESS",
        EndOfMatchUpload: true,
        RewardInfo: { node: "KuvaKeysAuditNode", CustomEOMTags: ["SilverChest_1"] },
        Padding: "x".repeat(300 * 1024)
    });
    assert.equal(probeLines().length, 1);
    assert.ok(probeLines()[0].includes("truncated to 204800"));
    assert.ok(probeLines()[0].length < 205 * 1024);
    assert.equal(await splicers(), 3 * icebindMultiplier); // chest tags without an Icebind Cryobell grant nothing
    checks += 5;

    // Child clock, in-progress rotation: two Cryobells were used before the run mark existed (taken, no longer owned,
    // unmarked); finishing the third rolls the rotation. With the switch off, finishing all three rolls nothing.
    for (const enabled of [true, false]) {
        config.worldState = { ...config.worldState, nextRotationOnCompletion: { cryobells: enabled } };
        await Inventory.updateOne(
            { accountOwnerId: owner },
            { $set: { KuvaKeys: [] }, $unset: { KuvaKeysRewards: "" } }
        );
        await refresh();
        const taken = [await claim(0), await claim(1), await claim(2)].map(r => r.result.InventoryChanges.KuvaKeys[0]);
        const seeds = taken.map(k => String(k.Seed));
        await Inventory.updateOne(
            { accountOwnerId: owner },
            { $pull: { KuvaKeys: { _id: { $in: taken.slice(0, 2).map(k => new Types.ObjectId(k.ItemId.$oid)) } } } }
        );
        await call(missionInventoryUpdateController, mission(taken[2]));
        const after = (await raw()).KuvaKeysRewards!;
        assert.equal(
            after.Choices.every(c => !seeds.includes(String(c.Seed))),
            enabled,
            `in-progress rotation rolls only when enabled (${enabled})`
        );
        checks++;
    }
    config.worldState = { ...config.worldState, nextRotationOnCompletion: undefined };

    // The same switches gate the early advance of the other child clocks (natural ticks are unchanged).
    for (const event of ["archonHunt", "circuit", "calendar", "sorties", "eda", "eta"] as const) {
        const before = getEventClock(event, Date.now()).index;
        config.worldState = { ...config.worldState, nextRotationOnCompletion: { [event]: false } };
        await advanceEventClock(event, Date.now());
        assert.equal(getEventClock(event, Date.now()).index, before, `${event} off: no early advance`);
        config.worldState = { ...config.worldState, nextRotationOnCompletion: { [event]: true } };
        await advanceEventClock(event, Date.now());
        assert.equal(getEventClock(event, Date.now()).index, before + 1, `${event} on: next rotation`);
        checks += 2;
    }
    config.worldState = { ...config.worldState, nextRotationOnCompletion: undefined };

    // --- Chest tags: SilverChest_1..3 and GoldChest_1 roll once each; duplicates and out-of-range tags are ignored.
    // A missionType-path run: every chest roll, Kuva included, takes icebindRewardMultiplier.
    await reset();
    await refresh();
    const chestKey = (await claim(0)).result.InventoryChanges.KuvaKeys[0];
    const keyDigits = chestKey.Seed.toString();
    logged.length = 0;
    const fullRun = await call(
        missionInventoryUpdateController,
        `{"MissionStatus":"GS_SUCCESS","EndOfMatchUpload":true,"MiscItems":[{"ItemType":"/Lotus/Types/Items/MiscItems/Kuva","ItemCount":500}],"RewardInfo":{"node":"KuvaKeysAuditNode","ActiveKuvaKey":{"ItemType":"${KUVA_KEY_ITEM_TYPE}","ItemId":{"$oid":"${chestKey.ItemId.$oid}"},"Seed":${keyDigits}},"CustomEOMTags":["SilverChest_1","SilverChest_2","SilverChest_2","SilverChest_3","SilverChest_4","GoldChest_1","GoldChest_2"]}}`
    );
    const chestSeed = BigInt(chestKey.Seed);
    const expectedChests = [1, 2, 3, undefined].flatMap(n => rollIcebindChest(chestSeed, n));
    assert.deepEqual(
        chestRewards(fullRun.result),
        sortRewards(
            expectedChests.map(r => ({
                StoreItem: r.StoreItem,
                ItemCount: r.ItemCount * icebindMultiplier
            }))
        )
    );
    assert.ok(logged.some(line => line == "warn: Icebind chests: ignored unexpected tags SilverChest_4,GoldChest_2"));
    assert.ok(
        logged.some(line => line.startsWith(`info: Icebind chests: seed ${chestSeed}, server rolled SilverChest_1=`))
    );
    assert.ok(!logged.some(line => line.includes("differs from the owned seed")));
    // The reported 500 Kuva (ordinary pickup, not a chest-pool item) is credited once at the client count and does
    // not block the roll.
    const kuvaTotal = (await raw()).MiscItems.find(x => x.ItemType == "/Lotus/Types/Items/MiscItems/Kuva")?.ItemCount;
    assert.equal(
        kuvaTotal,
        500 +
            expectedChests
                .filter(r => r.StoreItem.endsWith("/MiscItems/Kuva"))
                .reduce((t, r) => t + r.ItemCount * icebindMultiplier, 0)
    );
    checks += 5;

    // A 64-bit seed above 2^53 reaches the chest roll exactly (raw digits in, same digits in the log).
    await reset();
    await Inventory.updateOne(
        { accountOwnerId: owner },
        {
            $set: {
                KuvaKeysRewards: {
                    Expiry: new Date(Date.now() + unixTimesInMs.day),
                    Choices: [9007199254740993n, 2n, 3n].map(seed => ({
                        ItemType: KUVA_KEY_ITEM_TYPE,
                        Seed: seed,
                        Claimed: false
                    }))
                }
            }
        }
    );
    const exactKey = (await claim(0)).result.InventoryChanges.KuvaKeys[0];
    assert.equal(exactKey.Seed, 9007199254740993n);
    logged.length = 0;
    const exactRun = await call(
        missionInventoryUpdateController,
        `{"MissionStatus":"GS_SUCCESS","EndOfMatchUpload":true,"RewardInfo":{"node":"KuvaKeysAuditNode","ActiveKuvaKey":{"ItemType":"${KUVA_KEY_ITEM_TYPE}","ItemId":{"$oid":"${exactKey.ItemId.$oid}"},"Seed":9007199254740993},"CustomEOMTags":["GoldChest_1"]}}`
    );
    assert.ok(
        logged.some(line => line.startsWith("info: Icebind chests: seed 9007199254740993, server rolled GoldChest_1="))
    );
    assert.ok(!logged.some(line => line.includes("differs from the owned seed")));
    assert.deepEqual(
        chestRewards(exactRun.result),
        sortRewards(
            rollIcebindChest(9007199254740993n).map(r => ({
                StoreItem: r.StoreItem,
                ItemCount: r.ItemCount * icebindMultiplier
            }))
        )
    );
    checks += 4;

    // Live 2026-10-08: the client reports opened chests only as tags, never their loot. A report whose ActiveBoosters
    // (the account's running boosters) and RawUpgrades hold chest-pool types still gets every tagged chest rolled.
    // A replayed report grants nothing again. Without icebindRewardMultiplier the Splicer and chests are vanilla (1).
    delete config.privateServerTuning.icebindRewardMultiplier;
    await reset();
    await refresh();
    const boostedKey = (await claim(0)).result.InventoryChanges.KuvaKeys[0];
    const reportedRiven = "/Lotus/Upgrades/Mods/Randomized/RawMeleeRandomMod";
    const boostedRun = mission(
        boostedKey,
        {
            ActiveBoosters: [
                { ItemType: "/Lotus/Types/Boosters/CreditBooster" },
                { ItemType: "/Lotus/Types/Boosters/ResourceDropChanceBooster" },
                { ItemType: "/Lotus/Types/Boosters/ResourceAmountBooster" }
            ],
            RawUpgrades: [{ ItemType: reportedRiven, ItemCount: 1 }]
        },
        { CustomEOMTags: ["SilverChest_1", "GoldChest_1"] }
    );
    logged.length = 0;
    const boosted = await call(missionInventoryUpdateController, boostedRun);
    const boostedSeed = BigInt(boostedKey.Seed);
    assert.deepEqual(
        chestRewards(boosted.result),
        sortRewards([...rollIcebindChest(boostedSeed, 1), ...rollIcebindChest(boostedSeed)])
    );
    assert.deepEqual(rewardCount(boosted.result, splicerStoreItem), [1]);
    assert.ok(!logged.some(line => line.includes("not rolled")));
    const replay = await call(missionInventoryUpdateController, boostedRun);
    assert.deepEqual(chestRewards(replay.result), []);
    assert.deepEqual(rewardCount(replay.result, splicerStoreItem), []);
    checks += 5;

    console.log(
        JSON.stringify({
            checks,
            result: "PASS",
            endpoint: "kuvaPath.php r/a/c",
            database: "isolated temporary MongoDB"
        })
    );
} finally {
    config.privateServerTuning = originalTuning;
    await mongoose.disconnect();
    await mongo?.stop();
    deinitLogger();
    fs.rmSync(dbPath, { recursive: true, force: true });
}
