import assert from "node:assert/strict";
import fs from "node:fs";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import snapshot from "../../static/generated/openwf-metadata/challenge-metadata.json" with { type: "json" };

// Substitute the preview inside this isolated audit process before loading the services.
const candidate = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const entries = Object.entries(candidate.reviewedQuestUnlocks);
assert.equal(entries.length, 1, "Use a preview with one reviewed direct delivery");
const [target, { requires }] = entries[0];
Object.assign(snapshot, { reviewedQuestUnlocks: candidate.reviewedQuestUnlocks });
const { deliverPendingQuestUnlocks, updateQuestKey } = await import("../../src/services/questService.ts");
const { Inventory } = await import("../../src/models/inventoryModels/inventoryModel.ts");
const { Inbox } = await import("../../src/models/inboxModel.ts");
const mongo = await MongoMemoryServer.create({ binary: { version: "7.0.34" } });
try {
    await mongoose.connect(mongo.getUri(), { dbName: "reviewed_quest_delivery_audit" });
    const { loadConfig } = await import("../../src/services/configService.ts");
    loadConfig();
    const { initLogger, deinitLogger } = await import("../../src/utils/logger.ts");
    const { config } = await import("../../src/services/configService.ts");
    config.logger.files = false;
    initLogger();
    try {
        const owner = new mongoose.Types.ObjectId();
        await Inventory.collection.insertOne({ accountOwnerId: owner, QuestKeys: [{ ItemType: requires }] });
        const inventory = await Inventory.findOne({ accountOwnerId: owner }).orFail();
        const changes = await updateQuestKey(inventory, [{ ItemType: requires, Completed: true }]);
        assert.equal(changes.QuestKeys?.filter(key => key.ItemType === target).length, 1);
        await inventory.save();
        const saved = await Inventory.findOne({ accountOwnerId: owner }).lean().orFail();
        assert.equal(saved.QuestKeys.filter(q => q.ItemType === target).length, 1);
        console.log("PASS prerequisite completion");
    } finally {
        deinitLogger();
    }
    for (const [label, completed, owned, pending, expected] of [
        ["eligible", true, false, false, 1], ["ineligible", false, false, false, 0],
        ["already owned", true, true, false, 1], ["pending inbox", true, false, true, 0]
    ]) {
        const owner = new mongoose.Types.ObjectId();
        await Inventory.collection.insertOne({ accountOwnerId: owner,
            QuestKeys: [{ ItemType: requires, Completed: completed }, ...(owned ? [{ ItemType: target }] : [])] });
        if (pending) await Inbox.collection.insertOne({ ownerId: owner, att: [target] });
        for (let login = 0; login < 2; login++) {
            const inventory = await Inventory.findOne({ accountOwnerId: owner }).select("QuestKeys").orFail();
            await deliverPendingQuestUnlocks(owner, inventory);
            if (inventory.isModified()) await inventory.save();
        }
        const stored = await Inventory.findOne({ accountOwnerId: owner }).lean().orFail();
        assert.equal(stored.QuestKeys.filter(q => q.ItemType === target).length, expected, label);
        console.log("PASS", label);
    }
} finally {
    await mongoose.disconnect();
    await mongo.stop();
}
