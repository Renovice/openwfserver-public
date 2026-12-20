import express from "express";
import fs from "node:fs";
import path from "node:path";
import { config } from "../services/configService.ts";
import { logger } from "../utils/logger.ts";

const cacheRouter = express.Router();

cacheRouter.get(/^\/origin\/[a-zA-Z0-9]+\/[0-9]+\/H\.Cache\.bin.*$/, (_req, res) => {
    res.sendFile(`static/data/H.Cache.bin`, { root: "./" });
});

const strippedAssetsDir = fs.existsSync("static/data/0") ? "static/data/0" : "static/data/stripped-assets";

// On-demand assets (stripped ability videos `/0/...`, DX12/DX11 shaders `/A/...`, `/B/...`, etc.) are
// fetched by path + content hash (`/<prefix>/...!<hash>`) the first time the client requests them. A file
// this server does not have yet is fetched once from DE's public content host, the same anonymous
// download the live client and launcher make (only the path is sent: no account data, cookies or client
// headers), stored locally, and served from cache from then on. "Stream Assets from DE": false disables downloads.
const strippedAssetsHost = "https://content.warframe.com";
const pendingStrippedFetches = new Map<string, Promise<Buffer | undefined>>();

const fetchStrippedAsset = async (requestPath: string, filePath: string): Promise<Buffer | undefined> => {
    const response = await fetch(strippedAssetsHost + requestPath, { redirect: "follow" });
    if (!response.ok) {
        logger.warn(`stripped asset not available from DE (${response.status}): ${requestPath}`);
        return undefined;
    }
    const data = Buffer.from(await response.arrayBuffer());
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.${process.pid}.download`;
    await fs.promises.writeFile(temporaryPath, data);
    await fs.promises.rename(temporaryPath, filePath);
    logger.info(`stripped asset cached from DE (${data.length} bytes): ${requestPath}`);
    return data;
};

cacheRouter.get(/^\/[0-9A-Za-z](?:_[a-z]{2})?\/.+!.+$/, async (req, res) => {
    const dir = req.path.substring(0, req.path.lastIndexOf("/"));
    const file = req.path.substring(dir.length + 1);
    const filePath = `${strippedAssetsDir}${dir}/${file}`;
    if (req.path.includes("..") || req.path.includes("\\")) {
        res.status(400).end();
        return;
    }
    try {
        // Return file if we have it
        await fs.promises.access(filePath);
        const data = await fs.promises.readFile(filePath, null);
        res.send(data);
        return;
    } catch {
        // not cached yet
    }
    if ((config["Stream Assets from DE"] ?? config.fetchStrippedAssets ?? true) !== true) {
        res.status(404).end();
        return;
    }
    try {
        // one download per file even when the client asks again while it is running
        let pending = pendingStrippedFetches.get(filePath);
        if (!pending) {
            pending = fetchStrippedAsset(req.path, filePath).finally(() => pendingStrippedFetches.delete(filePath));
            pendingStrippedFetches.set(filePath, pending);
        }
        const data = await pending;
        if (data) {
            res.send(data);
        } else {
            res.status(404).end();
        }
    } catch (err) {
        logger.warn(`stripped asset download failed: ${req.path}: ${String(err)}`);
        res.status(404).end();
    }
});

// routes for android and possibly other non-PC platforms
cacheRouter.get(/^\/origin\/[a-zA-Z0-9]+\/index\.txt\.lzma.*$/, (_, res) => {
    res.sendFile(`static/data/content/index.txt.lzma`, { root: "./" });
});

cacheRouter.get(/^\/[0-9]+\/H\.Cache\.bin.*$/, (_req, res) => {
    res.sendFile(`static/data/H.Cache.bin`, { root: "./" });
});

cacheRouter.get(/^(\/\/|\/)(SplitCaches|Lotus|Tools|7|7_en)\/.*$/, async (req, res) => {
    try {
        const dir = req.path.replaceAll("//", "/").substring(0, req.path.lastIndexOf("/"));
        const file = req.path.substring(dir.length + 1);
        const filePath = `static/data/content${dir}/${file}`;
        // Return file if we have it
        await fs.promises.access(filePath);
        const data = await fs.promises.readFile(filePath, null);
        res.send(data);
    } catch (err) {
        // 404 if we don't
        res.status(404).end();
    }
});

export { cacheRouter };
