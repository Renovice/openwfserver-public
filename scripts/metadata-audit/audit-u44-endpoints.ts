import type { IInventoryDatabase } from "../../src/types/inventoryTypes/inventoryTypes.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import mongoose, { Types } from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import type { Request, Response, RequestHandler } from "express";
import {
    iceBladeChallengeController,
    ICE_BLADE_KEYS,
    ICE_BLADE_REWARDS
} from "../../src/controllers/api/iceBladeChallengeController.ts";
import { heartbeatController } from "../../src/controllers/api/heartbeatController.ts";
import { hubBlessingController } from "../../src/controllers/api/hubBlessingController.ts";
import { artifactTransmutationController } from "../../src/controllers/api/artifactTransmutationController.ts";
import { rerollRandomModController } from "../../src/controllers/api/rerollRandomModController.ts";
import { sellController } from "../../src/controllers/api/sellController.ts";
import {
    getFixedClientVendorPrice,
    handlePurchase,
    handleStoreItemAcquisition
} from "../../src/services/purchaseService.ts";
import { fromStoreItem, getVendor, supplementalVendors } from "../../src/services/itemDataService.ts";
import { getCurrentRivenContract } from "../../src/services/currentPublicExportService.ts";
import { generatedVendors, getGeneratedItem } from "../../src/services/generatedMetadataService.ts";
import {
    ExportCustoms,
    ExportFlavour,
    ExportKeys,
    ExportResources,
    ExportUpgrades,
    ExportVendors
} from "warframe-public-export-plus";
import type { IVendorOffer } from "warframe-public-export-plus";
import { getInventory } from "../../src/services/inventoryService.ts";
import { Inventory } from "../../src/models/inventoryModels/inventoryModel.ts";
import { Loadout } from "../../src/models/inventoryModels/loadoutModel.ts";
import { Account } from "../../src/models/loginModel.ts";
import { loadConfig, config } from "../../src/services/configService.ts";
import { getWorldState } from "../../src/services/worldStateService.ts";
import { naberusNightsFlashSales } from "../../src/constants/flashSales.ts";
import { initLogger, deinitLogger } from "../../src/utils/logger.ts";

loadConfig();
config.logger.files = false;
config.logger.consoleLevel = "error";
initLogger();
const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), "openwf-u44-endpoint-audit-"));
if (
    path.dirname(dbPath) !== path.resolve(os.tmpdir()) ||
    !path.basename(dbPath).startsWith("openwf-u44-endpoint-audit-")
) {
    throw new Error("Unexpected temporary database path");
}
let mongo: MongoMemoryServer | undefined;
let checks = 0;
try {
    mongo = await MongoMemoryServer.create({
        binary: { version: "7.0.34" },
        instance: { dbPath, storageEngine: "wiredTiger" }
    });
    await mongoose.connect(mongo.getUri(), { dbName: "u44_endpoints_audit" });
    const owner = new Types.ObjectId(),
        suit = new Types.ObjectId(),
        preset = new Types.ObjectId();
    await Account.collection.insertOne({
        _id: owner,
        Nonce: 7654321,
        email: "u44@test.invalid",
        DisplayName: "endpoint-audit"
    });
    await Loadout.collection.insertOne({
        loadoutOwnerId: owner,
        NORMAL: [{ _id: preset, s: { ItemId: suit, cus: 0 } }]
    });
    const reset = async (): Promise<void> => {
        await Inventory.collection.deleteMany({});
        await Inventory.collection.insertOne({
            accountOwnerId: owner,
            PlayerLevel: 31,
            CurrentLoadOutIds: [preset],
            Suits: [
                {
                    _id: suit,
                    ItemType: "/Lotus/Powersuits/Duelist/Duelist",
                    Configs: [{ Skins: [] }],
                    ArchonCrystalUpgrades: Array.from({ length: 5 }, (_, i) => ({
                        Color: i % 2 ? "ACC_BLUE_MYTHIC" : "ACC_BLUE",
                        UpgradeType: "/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonUpgradeHealth"
                    }))
                }
            ],
            TitleType: "/Lotus/Types/Items/Titles/NarinTitle",
            EquippedGear: ICE_BLADE_KEYS,
            NodeIntrosCompleted: ["NarinPoemPoster"],
            WeaponSkins: [],
            FlavourItems: [],
            Boosters: [],
            MiscItems: [{ ItemType: "/test/unchanged", ItemCount: 37 }]
        });
    };
    const call = async (
        controller: RequestHandler,
        body: object = {},
        query: Record<string, string> = {}
    ): Promise<{ result: Record<string, unknown>; ended: boolean }> => {
        let result: Record<string, unknown> = {},
            ended = false;
        const req = {
            query: { accountId: owner.toString(), nonce: "7654321", ...query },
            body: JSON.stringify(body)
        } as unknown as Request;
        const res = {
            json(data: Record<string, unknown>) {
                result = data;
                return this;
            },
            end() {
                ended = true;
                return this;
            }
        } as unknown as Response;
        await controller(req, res, () => {});
        return { result, ended };
    };
    await reset();
    const original = await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner });
    assert.equal((await call(heartbeatController, { PS: "redacted-test" })).ended, true);
    assert.deepEqual(await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner }), original);
    await assert.rejects(call(heartbeatController, {}, { nonce: "1" }));
    await assert.rejects(call(iceBladeChallengeController, {}, { nonce: "1" }));
    checks += 4;

    // Every reported prerequisite independently blocks the puzzle; basic blessing remains separate.
    for (const patch of [
        { PlayerLevel: 30 },
        { "Suits.0.ItemType": "/Lotus/Powersuits/Frost/Frost" },
        { "Suits.0.ArchonCrystalUpgrades": [] },
        { "Suits.0.ArchonCrystalUpgrades.0.Color": "ACC_RED" },
        { "Suits.0.ArchonCrystalUpgrades.0.UpgradeType": "" },
        { EquippedGear: ICE_BLADE_KEYS.slice(1) },
        { TitleType: "" },
        { NodeIntrosCompleted: [] },
        { CurrentLoadOutIds: [] }
    ]) {
        await reset();
        await Inventory.collection.updateOne({ accountOwnerId: owner }, { $set: patch });
        assert.deepEqual((await call(iceBladeChallengeController)).result, { Completed: false, GrantBlessing: true });
        const inv = await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner });
        assert.equal(inv?.iceBladeChallengeCompleted, undefined);
        assert.deepEqual(inv?.WeaponSkins, []);
        checks++;
    }
    await reset();
    await Inventory.collection.updateOne({ accountOwnerId: owner }, { $set: { PlayerLevel: 29 } });
    assert.deepEqual((await call(iceBladeChallengeController)).result, { Completed: false, GrantBlessing: false });
    await Inventory.collection.updateOne(
        { accountOwnerId: owner },
        { $set: { PlayerLevel: 30, BlessingCooldown: new Date(Date.now() + 3600000) } }
    );
    assert.equal((await call(iceBladeChallengeController)).result.GrantBlessing, false);
    await Inventory.collection.updateOne({ accountOwnerId: owner }, { $set: { noBlessingCooldown: true } });
    assert.equal((await call(iceBladeChallengeController)).result.GrantBlessing, true);
    checks += 3;

    await reset();
    await Inventory.collection.updateOne(
        { accountOwnerId: owner },
        { $set: { BlessingCooldown: new Date(Date.now() + 3600000) } }
    );
    const pulls = await Promise.all(Array.from({ length: 5 }, () => call(iceBladeChallengeController)));
    assert.equal(pulls.filter(p => p.result.Rewards !== undefined).length, 1);
    assert.deepEqual(pulls.find(p => p.result.Rewards !== undefined)?.result.Rewards, ICE_BLADE_REWARDS);
    assert.ok(pulls.every(p => p.result.GrantBlessing === false));
    const saved = await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner });
    assert.equal(saved?.iceBladeChallengeCompleted, true);
    assert.equal(saved.WeaponSkins.length, 1);
    assert.equal(saved.FlavourItems.length, 1);
    assert.deepEqual(saved.EquippedGear, ICE_BLADE_KEYS);
    assert.deepEqual(saved.MiscItems, original?.MiscItems);
    assert.deepEqual((await call(iceBladeChallengeController)).result, { Completed: true, GrantBlessing: false });
    assert.equal((await Inventory.findOne({ accountOwnerId: owner }))?.toJSON().iceBladeChallengeCompleted, undefined);
    checks += 10;

    // Already-owned debug/shop cosmetics are not duplicated by the puzzle.
    await Inventory.collection.updateOne({ accountOwnerId: owner }, { $unset: { iceBladeChallengeCompleted: "" } });
    assert.deepEqual((await call(iceBladeChallengeController)).result.Rewards, []);
    assert.equal(
        (await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner }))?.WeaponSkins.length,
        1
    );
    checks += 2;

    await reset();
    const narin = "/Lotus/Types/StoreItems/Boosters/NarinBlessingStoreItem";
    const legacy = "/Lotus/Types/StoreItems/Boosters/AffinityBlessingStoreItem";
    for (const booster of [narin, legacy]) {
        const send = await call(hubBlessingController, { booster }, { mode: "send" });
        assert.equal(typeof send.result.Token, "string");
        assert.equal((send.result.Token as string).length, 32);
        assert.equal(
            (await call(hubBlessingController, { PendingHubBlessings: [{ booster, sendTime: send.result.SendTime }] }))
                .ended,
            true
        );
        assert.equal((await call(hubBlessingController, { booster, senderId: "test" })).result.BoosterType, booster);
        checks += 4;
    }
    const boosted = await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner });
    assert.ok(boosted?.Boosters.some(b => b.ItemType === "/Lotus/Types/Boosters/NarinBlessing"));
    assert.ok(boosted?.Boosters.some(b => b.ItemType === "/Lotus/Types/Boosters/AffinityBlessing"));
    checks += 2;

    // Riven transmutation (DE): the new veiled Riven is always of the type of one of the four transmuted Rivens; a
    // companion Riven yields a companion Riven. One Riven Transmuter is consumed with the four Rivens.
    const transmuter = "/Lotus/Types/Gameplay/Eidolon/Resources/SentientSecretItem";
    const rivenBase = "/Lotus/Upgrades/Mods/Randomized/";
    const transmute = async (types: string[], IsSentinel?: true): Promise<{ type: string; IsSentinel?: true }> => {
        await reset();
        const ids = types.map(() => new Types.ObjectId());
        await Inventory.collection.updateOne(
            { accountOwnerId: owner },
            {
                $set: {
                    RegularCredits: 1_000_000,
                    MiscItems: [{ ItemType: transmuter, ItemCount: 2 }],
                    Upgrades: types.map((type, i) => ({
                        _id: ids[i],
                        ItemType: rivenBase + type,
                        UpgradeFingerprint: JSON.stringify({
                            compat: "",
                            lim: 0,
                            lvl: 0,
                            buffs: [],
                            curses: [],
                            IsSentinel
                        })
                    }))
                }
            }
        );
        const reply = await call(
            artifactTransmutationController,
            {
                Upgrade: {},
                LevelDiff: 0,
                Consumed: ids.map(id => ({ ItemId: { $oid: id.toString() } })),
                Cost: 0,
                RivenTransmute: true
            },
            { wsid: "audit" }
        );
        const newMod = (reply.result.NewMods as { ItemType: string; UpgradeFingerprint: { IsSentinel?: true } }[])[0];
        const after = await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner });
        assert.ok(after);
        assert.equal(after.Upgrades.length, 1);
        assert.equal(after.MiscItems.find(x => x.ItemType == transmuter)?.ItemCount, 1);
        return { type: newMod.ItemType.substring(rivenBase.length), IsSentinel: newMod.UpgradeFingerprint.IsSentinel };
    };
    for (let i = 0; i != 5; ++i) {
        const result = await transmute(Array<string>(4).fill("LotusPistolRandomModRare"));
        assert.deepEqual(result, { type: "LotusPistolRandomModRare", IsSentinel: undefined });
        checks += 3;
    }
    const mixed = new Set<string>();
    for (let i = 0; i != 40; ++i) {
        const result = await transmute([
            "LotusRifleRandomModRare",
            "LotusRifleRandomModRare",
            "LotusRifleRandomModRare",
            "PlayerMeleeWeaponRandomModRare"
        ]);
        assert.ok(["LotusRifleRandomModRare", "PlayerMeleeWeaponRandomModRare"].includes(result.type), result.type);
        assert.equal(result.IsSentinel, undefined);
        mixed.add(result.type);
        checks += 4;
    }
    assert.equal(mixed.size, 2);
    for (let i = 0; i != 5; ++i) {
        const result = await transmute(Array<string>(4).fill("LotusRifleRandomModRare"), true);
        assert.equal(result.IsSentinel, true);
        checks += 3;
    }
    // Trait locking: vanilla (DE) allows 1 manual lock at x2 Kuva; Improved Rivens (web UI) allows up to 4, x2 per lock.
    const kuva = "/Lotus/Types/Items/MiscItems/Kuva";
    const rivenId = new Types.ObjectId();
    const lockRiven = async (improved: boolean): Promise<void> => {
        await reset();
        await Inventory.collection.updateOne(
            { accountOwnerId: owner },
            {
                $set: {
                    MiscItems: [{ ItemType: kuva, ItemCount: 100_000 }],
                    improvedRivens: improved,
                    improvedRivensMultiTraitLock: improved,
                    Upgrades: [
                        {
                            _id: rivenId,
                            ItemType: rivenBase + "LotusRifleRandomModRare",
                            UpgradeFingerprint: JSON.stringify({
                                compat: "/Lotus/Weapons/Tenno/Rifle/Rifle",
                                lim: 0,
                                lvl: 0,
                                lvlReq: 10,
                                pol: "AP_ATTACK",
                                buffs: [
                                    { Tag: "WeaponCritChanceMod", Value: 100 },
                                    { Tag: "WeaponCritDamageMod", Value: 200 },
                                    { Tag: "WeaponFireRateMod", Value: 300 }
                                ],
                                curses: [{ Tag: "WeaponZoomFovMod", Value: 400 }]
                            })
                        }
                    ]
                }
            }
        );
    };
    const kuvaLeft = async (): Promise<number | undefined> =>
        (await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner }))?.MiscItems.find(
            x => x.ItemType == kuva
        )?.ItemCount;
    const twoLocks = { ItemIds: [rivenId.toString()], LockedTraits: ["WeaponCritChanceMod", "WeaponCritDamageMod"] };
    await lockRiven(false);
    await assert.rejects(call(rerollRandomModController, twoLocks, { wsid: "audit" }));
    assert.equal(await kuvaLeft(), 100_000);
    await call(
        rerollRandomModController,
        { ItemIds: [rivenId.toString()], LockedTraits: ["WeaponCritChanceMod"] },
        { wsid: "audit" }
    );
    assert.equal(await kuvaLeft(), 100_000 - 900 * 2);
    await lockRiven(true);
    await call(rerollRandomModController, twoLocks, { wsid: "audit" });
    assert.equal(await kuvaLeft(), 100_000 - 900 * 4);
    checks += 4;

    // A spliced (combined) trait stays only while the client lists it in LockedTraits (its automatic lock, free of the
    // surcharge); unlocked in the cycle UI it is left out and cycled off like any other trait (live bug 2026-10-08:
    // the server re-locked it). Ordinary rolls never produce a spliced trait.
    const rifleContract = getCurrentRivenContract(ExportUpgrades[rivenBase + "LotusRifleRandomModRare"])!;
    const advancedTags = new Set(rifleContract.entries.filter(e => e.isAdvancedTrait).map(e => e.tag));
    const spliced = rifleContract.entries.find(e => e.isAdvancedTrait && e.canBeBuff)!.tag;
    const pendingTags = async (): Promise<string[]> => {
        const riven = (await Inventory.collection.findOne<IInventoryDatabase>({
            accountOwnerId: owner
        }))!.Upgrades.find(x => x._id.equals(rivenId))!;
        const pending = JSON.parse(riven.PendingRerollFingerprint!) as {
            buffs: { Tag: string }[];
            curses: { Tag: string }[];
        };
        return [...pending.buffs, ...pending.curses].map(s => s.Tag);
    };
    const splicedRiven = async (): Promise<void> => {
        await lockRiven(false);
        await Inventory.collection.updateOne(
            { accountOwnerId: owner, "Upgrades._id": rivenId },
            {
                $set: {
                    "Upgrades.$.UpgradeFingerprint": JSON.stringify({
                        compat: "/Lotus/Weapons/Tenno/Rifle/Rifle",
                        lim: 0,
                        lvl: 0,
                        lvlReq: 10,
                        pol: "AP_ATTACK",
                        buffs: [
                            { Tag: spliced, Value: 100 },
                            { Tag: "WeaponCritChanceMod", Value: 200 },
                            { Tag: "WeaponFireRateMod", Value: 300 }
                        ],
                        curses: [{ Tag: "WeaponZoomFovMod", Value: 400 }]
                    })
                }
            }
        );
    };
    await splicedRiven();
    await call(
        rerollRandomModController,
        { ItemIds: [rivenId.toString()], LockedTraits: ["WeaponCritChanceMod", spliced] },
        { wsid: "audit" }
    );
    assert.ok((await pendingTags()).includes(spliced));
    assert.equal(await kuvaLeft(), 100_000 - 900 * 2); // one manual lock; the spliced lock is free and not counted
    for (let i = 0; i != 10; ++i) {
        await splicedRiven();
        await call(
            rerollRandomModController,
            { ItemIds: [rivenId.toString()], LockedTraits: ["WeaponCritChanceMod"] },
            { wsid: "audit" }
        );
        const tags = await pendingTags();
        assert.ok(tags.includes("WeaponCritChanceMod"));
        assert.ok(!tags.some(tag => advancedTags.has(tag)), tags.join(","));
        await splicedRiven();
        await call(rerollRandomModController, { ItemIds: [rivenId.toString()] }, { wsid: "audit" });
        assert.ok(!(await pendingTags()).some(tag => advancedTags.has(tag)));
    }
    checks += 3;

    // Vendors the client builds itself send their TypeName as SourceId (live 2026-10-08: Arbitration Honors). Quantity is
    // the number of purchases: 20 x the 10000 Kuva offer must grant 200000 Kuva and cost 20 x 25 Vitus Essence.
    const vitus = "/Lotus/Types/Items/MiscItems/Elitium";
    const buyKuva = async (cheat: boolean): Promise<{ kuva: number; vitus: number }> => {
        await reset();
        await Inventory.collection.updateOne(
            { accountOwnerId: owner },
            { $set: { MiscItems: [{ ItemType: vitus, ItemCount: 500 }], dontSubtractPurchaseItemCost: cheat } }
        );
        const inventory = await getInventory(owner.toString(), undefined);
        await handlePurchase(
            {
                PurchaseParams: {
                    Source: 7,
                    SourceId: "/Lotus/Types/Game/VendorManifests/Hubs/EliteAlertVendorManifest",
                    StoreItem: "/Lotus/StoreItems/Types/Items/MiscItems/Kuva",
                    StorePage: "",
                    SearchTerm: "",
                    CurrentLocation: "",
                    Quantity: 20,
                    UsePremium: false,
                    ExpectedPrice: 0
                },
                buildLabel: "2026.10.06.16.12/P8snLk4DRVXumV94ygNBPQ"
            },
            inventory
        );
        await inventory.save();
        const after = await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner });
        const count = (type: string): number => after?.MiscItems.find(x => x.ItemType == type)?.ItemCount ?? 0;
        return { kuva: count(kuva), vitus: count(vitus) };
    };
    assert.deepEqual(await buyKuva(false), { kuva: 200_000, vitus: 0 });
    assert.deepEqual(await buyKuva(true), { kuva: 200_000, vitus: 500 });
    checks += 2;

    // Every price of a client-built vendor offer is per purchase: credits, platinum and syndicate standing too. An offer
    // the vendor does not sell is refused instead of granted for free.
    const vendorRoot = "/Lotus/Types/Game/VendorManifests/";
    const buyFrom = async (
        vendor: string,
        storeItem: string,
        quantity: number,
        set: Record<string, unknown>
    ): Promise<IInventoryDatabase> => {
        await reset();
        await Inventory.collection.updateOne({ accountOwnerId: owner }, { $set: set });
        const inventory = await getInventory(owner.toString(), undefined);
        await handlePurchase(
            {
                PurchaseParams: {
                    Source: 7,
                    SourceId: vendorRoot + vendor,
                    StoreItem: storeItem,
                    StorePage: "",
                    SearchTerm: "",
                    CurrentLocation: "",
                    Quantity: quantity,
                    UsePremium: false,
                    ExpectedPrice: 0
                },
                buildLabel: "2026.10.06.16.12/P8snLk4DRVXumV94ygNBPQ"
            },
            inventory
        );
        await inventory.save();
        return (await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner }))!;
    };
    const firstOffer = (vendor: string, has: (offer: IVendorOffer) => boolean): IVendorOffer =>
        getVendor(vendorRoot + vendor)!.items.find(has)!;

    const flawedMod = firstOffer("Hubs/IronwakeFlawedModVendorManifest", x => typeof x.credits == "number");
    const afterMods = await buyFrom("Hubs/IronwakeFlawedModVendorManifest", flawedMod.storeItem, 3, {
        RegularCredits: 1_000_000
    });
    assert.equal(afterMods.RegularCredits, 1_000_000 - (flawedMod.credits as number) * 3);

    const incarnon = firstOffer("Zariman/ZarimanWeaponsmithIncarnonShopManifest", x => typeof x.platinum == "number");
    const afterIncarnon = await buyFrom("Zariman/ZarimanWeaponsmithIncarnonShopManifest", incarnon.storeItem, 2, {
        PremiumCredits: 1_000,
        PremiumCreditsFree: 0
    });
    assert.equal(afterIncarnon.PremiumCredits, 1_000 - (incarnon.platinum as number) * 2);

    const scaldra = firstOffer("TheHex/HexScaldranWeaponsVendorManifest", x => !!x.syndicate?.standingCost);
    const afterScaldra = await buyFrom("TheHex/HexScaldranWeaponsVendorManifest", scaldra.storeItem, 2, {
        Affiliations: [{ Tag: scaldra.syndicate!.tag, Standing: 100_000, Title: 5 }]
    });
    assert.equal(
        afterScaldra.Affiliations.find(x => x.Tag == scaldra.syndicate!.tag)?.Standing,
        100_000 - scaldra.syndicate!.standingCost * 2
    );

    await assert.rejects(
        buyFrom("Hubs/EliteAlertVendorManifest", "/Lotus/StoreItems/Types/Items/MiscItems/NotSoldHere", 1, {})
    );
    checks += 4;

    // The per-purchase charge refuses random prices and rank discounts; client vendor data must carry neither. The
    // degenerate Conservation / Hex furniture credits range has one value, 0.
    assert.equal(getFixedClientVendorPrice({ minValue: 0, maxValue: 1, step: 100 }), 0);
    assert.equal(getFixedClientVendorPrice({ minValue: 100, maxValue: 500, step: 100 }), undefined);
    const clientVendorPriceViolations: string[] = [];
    for (const typeName of new Set([
        ...Object.keys(generatedVendors),
        ...Object.keys(ExportVendors),
        ...Object.keys(supplementalVendors)
    ])) {
        const vendor = getVendor(typeName)!;
        if (vendor.isDynamic) continue;
        for (const offer of vendor.items) {
            if (
                (offer.credits !== undefined && getFixedClientVendorPrice(offer.credits) === undefined) ||
                (offer.platinum !== undefined && getFixedClientVendorPrice(offer.platinum) === undefined) ||
                offer.numRandomItemPrices ||
                offer.syndicate?.reductionPerPositiveRank ||
                offer.syndicate?.increasePerNegativeRank
            ) {
                clientVendorPriceViolations.push(`${typeName} ${offer.storeItem}`);
            }
        }
    }
    assert.deepEqual(clientVendorPriceViolations, []);
    checks += 3;

    // Several units of a booster stack their durations: 3 x a 3-day booster = 9 days.
    await reset();
    const boosterInventory = await getInventory(owner.toString(), undefined);
    const boosterStart = Math.trunc(Date.now() / 1000);
    await handleStoreItemAcquisition(
        "/Lotus/Types/StoreItems/Boosters/ResourceAmount3DayStoreItem",
        boosterInventory,
        3,
        undefined,
        false,
        false
    );
    const booster = boosterInventory.Boosters.find(x => x.ItemType.includes("ResourceAmount"));
    assert.ok(booster);
    assert.ok(Math.abs(booster.ExpiryDate - (boosterStart + 9 * 86400)) <= 5);
    checks += 1;

    // sell.php: the client adds SellPrice to the sold currency itself (44.1.1 parser 0x12bb489), so the server
    // stores the Ducats once and never echoes them in inventoryChanges (that showed them twice until a relog).
    {
        await reset();
        const primeBucks = "/Lotus/Types/Items/MiscItems/PrimeBucks";
        const { result } = await call(sellController, { Items: {}, SellPrice: 135, SellCurrency: "SC_PrimeBucks" });
        assert.deepEqual(result, { inventoryChanges: {} });
        const stored = await Inventory.collection.findOne<IInventoryDatabase>({ accountOwnerId: owner });
        assert.equal(stored?.MiscItems.find(item => item.ItemType == primeBucks)?.ItemCount, 135);
        checks += 2;
    }

    // Naberus 2026 as DE runs it (live world state, build 2026.10.06.16.12): the Deimos event goal, the Halloween
    // Tactical Alert with its rewards (all grantable from the current client data) and 96 Market sales.
    {
        config.worldState ??= {};
        const previous = config.worldState.naberusNightsOverride;
        config.worldState.naberusNightsOverride = true;
        const isKnownItemType = (type: string): boolean =>
            [ExportCustoms, ExportFlavour, ExportResources, ExportUpgrades].some(table => type in table) ||
            getGeneratedItem(type) !== undefined;
        try {
            const ws = getWorldState(2026_10_06_16_12);
            assert.ok(ws.Goals.some(g => g.Tag == "DeimosHalloween" && g.Node == "DeimosHub"));
            const tac = ws.Goals.find(g => g.Tag == "Halloween")!;
            assert.equal(tac.Node, "EventNode35");
            assert.equal(tac.MissionKeyName, "/Lotus/Types/Keys/TenYearAnniversary/TacAlertKeyTenYearAnniversaryM3A");
            assert.ok(tac.MissionKeyName! in ExportKeys);
            assert.equal(tac.Goal, 1);
            assert.equal(tac.Reward?.credits, 50000);
            assert.deepEqual(
                (tac.Reward!.items ?? []).map(item => fromStoreItem(item)).filter(item => !isKnownItemType(item)),
                []
            );
            assert.equal(naberusNightsFlashSales.length, 96);
        } finally {
            config.worldState.naberusNightsOverride = previous;
        }
        checks += 4;
    }

    console.log(
        JSON.stringify({ checks, result: "PASS", puzzleRules: "RECONSTRUCTED", database: "isolated temporary MongoDB" })
    );
} finally {
    await mongoose.disconnect();
    await mongo?.stop();
    deinitLogger();
    fs.rmSync(dbPath, { recursive: true, force: true });
}
