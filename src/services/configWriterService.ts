import fsPromises from "fs/promises";
import { config, configPath, rawStructuredConfig } from "./configService.ts";
import { syncRuntimeConfigToRaw } from "../helpers/configLayoutHelper.ts";

let amnesia = false;

export const saveConfig = async (): Promise<void> => {
    amnesia = true;
    const payload = rawStructuredConfig ? syncRuntimeConfigToRaw(rawStructuredConfig, config) : config;
    await fsPromises.writeFile(configPath, JSON.stringify(payload, null, 2));
};

export const shouldReloadConfig = (): boolean => {
    if (amnesia) {
        amnesia = false;
        return false;
    }
    return true;
};
