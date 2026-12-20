import type { Document, Model, Types } from "mongoose";
import { Schema, model } from "mongoose";
import type { TEquipmentKey } from "../types/inventoryTypes/inventoryTypes.ts";

export type TModItemCategory = "WeaponSkins" | "FlavourItems" | "MiscItems" | "ShipDecorations";

export interface IModInventoryItemDatabase {
    _id: Types.ObjectId;
    itemType: string;
    category: TModItemCategory;
    count: number;
    favorite?: boolean;
    isNewItem?: boolean;
}

export interface IModEquippedOverrideDatabase {
    equipmentKey: TEquipmentKey;
    equipmentId: Types.ObjectId;
    configIndex: number;
    skinSlotIndex: number;
    itemType: string;
}

export interface IModInventoryDatabase {
    accountOwnerId: Types.ObjectId;
    modId: string;
    items: IModInventoryItemDatabase[];
    equippedOverrides: IModEquippedOverrideDatabase[];
    knownItemTypes: string[];
    updatedAt: Date;
}

const modInventoryItemSchema = new Schema<IModInventoryItemDatabase>(
    {
        itemType: { type: String, required: true },
        category: {
            type: String,
            enum: ["WeaponSkins", "FlavourItems", "MiscItems", "ShipDecorations"],
            required: true
        },
        count: { type: Number, default: 1 },
        favorite: { type: Boolean, default: undefined },
        isNewItem: { type: Boolean, default: undefined }
    },
    { id: false }
);

const modEquippedOverrideSchema = new Schema<IModEquippedOverrideDatabase>(
    {
        equipmentKey: { type: String, required: true },
        equipmentId: { type: Schema.Types.ObjectId, required: true },
        configIndex: { type: Number, required: true },
        skinSlotIndex: { type: Number, required: true },
        itemType: { type: String, required: true }
    },
    { _id: false }
);

const modInventorySchema = new Schema<IModInventoryDatabase>(
    {
        accountOwnerId: { type: Schema.Types.ObjectId, ref: "Account", required: true, index: true },
        modId: { type: String, required: true, index: true },
        items: { type: [modInventoryItemSchema], default: [] },
        equippedOverrides: { type: [modEquippedOverrideSchema], default: [] },
        knownItemTypes: { type: [String], default: [] },
        updatedAt: { type: Date, default: Date.now }
    },
    {
        collection: "mod_inventories",
        minimize: false
    }
);

modInventorySchema.index({ accountOwnerId: 1, modId: 1 }, { unique: true });

export type ModInventoryDocumentProps = {
    items: Types.DocumentArray<IModInventoryItemDatabase>;
    equippedOverrides: Types.DocumentArray<IModEquippedOverrideDatabase>;
};

type ModInventoryModelType = Model<IModInventoryDatabase, object, ModInventoryDocumentProps>;

export const ModInventory = model<IModInventoryDatabase, ModInventoryModelType>("ModInventory", modInventorySchema);

export type TModInventoryDocument = Document<unknown, object, IModInventoryDatabase> &
    Omit<IModInventoryDatabase & { _id: Types.ObjectId }, keyof ModInventoryDocumentProps> &
    ModInventoryDocumentProps;
