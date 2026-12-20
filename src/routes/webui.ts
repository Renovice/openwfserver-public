import express, { type RequestHandler } from "express";
import path from "path";
import fs from "fs/promises";
import { repoDir, rootDir } from "../helpers/pathHelper.ts";
import { args } from "../helpers/commandLineArguments.ts";
import { config, type IWebuiConfig } from "../services/configService.ts";
import { buildAdvancedTraitRivenTagsPatch } from "../helpers/rivenAdvancedTraitNaming.ts";

const baseDir = args.dev ? repoDir : rootDir;

const webuiRouter = express.Router();

// Redirect / to /webui/
webuiRouter.get("/", (_req, res) => {
    if (config.webui?.enabled ?? true) {
        res.redirect("/webui/");
    } else {
        res.sendStatus(404);
    }
});

// Redirect /webui to /webui/
webuiRouter.use("/webui", (req, res, next) => {
    if (req.originalUrl === "/webui" && (config.webui?.enabled ?? true)) {
        return res.redirect("/webui/");
    }
    next();
});

// Serve virtual routes
const virtualRouteController: RequestHandler = async (_req, res) => {
    if (config.webui?.enabled ?? true) {
        res.set("Content-Type", "text/html;charset=utf8");
        res.send(await fs.readFile(path.join(baseDir, "static/webui/index.html")));
    } else {
        res.sendStatus(404);
    }
};
webuiRouter.get("/webui/", virtualRouteController); // can be handled by express.static, but would not check webui.enabled config.
webuiRouter.get("/webui/inventory", virtualRouteController);
webuiRouter.get("/webui/details", virtualRouteController);
webuiRouter.get("/webui/detailedView", virtualRouteController);
webuiRouter.get("/webui/mods", virtualRouteController);
webuiRouter.get("/webui/syndicates", virtualRouteController);
webuiRouter.get("/webui/cheats", virtualRouteController);
webuiRouter.get("/webui/settings", virtualRouteController);
webuiRouter.get("/webui/serverCheats", virtualRouteController);
webuiRouter.get("/webui/serverMods", virtualRouteController);
webuiRouter.get("/webui/import", virtualRouteController);
webuiRouter.get("/webui/clan", virtualRouteController);
webuiRouter.get("/webui/guildView", virtualRouteController);
webuiRouter.get("/webui/users", virtualRouteController);
webuiRouter.get("/webui/admin", virtualRouteController);

// Serve static files
webuiRouter.use("/webui", express.static(path.join(baseDir, "static/webui")));

// Serve favicon
webuiRouter.get("/favicon.ico", async (_req, res) => {
    res.set("Content-Type", "image/vnd.microsoft.icon");
    res.send(await fs.readFile(path.join(repoDir, "static/fixed_responses/favicon.ico")));
});

// Serve config
webuiRouter.get("/webui/config.js", (_req, res) => {
    const client_config: Pick<IWebuiConfig, "defaultLanguage"> = {
        defaultLanguage: config.webui?.defaultLanguage
    };
    res.set("Content-Type", "text/javascript;charset=utf8");
    res.send("webui_conf=" + JSON.stringify(client_config));
});

// Serve warframe-riven-info
webuiRouter.get("/webui/riven-tool/", async (_req, res) => {
    const html = await fs.readFile(path.join(repoDir, "node_modules/warframe-riven-info/index.html"), "utf8");
    res.set("Content-Type", "text/html;charset=utf8");
    res.send(html.replace("</head>", rivenToolSaveScript + "</head>"));
});

// warframe-riven-info is a viewer with no save path. Adds a Cheat mode toggle (any stat on any type, type changes keep
// stats) and, when opened from a riven in the inventory (the link carries its oid), a Save button that asks a logged-in
// WebUI tab to persist the edit. Runs in <head> to read the oid before the tool rewrites location.hash on load.
const rivenToolSaveScript = `<script>
(() => {
    let initial;
    try { initial = JSON.parse(decodeURIComponent(location.hash.slice(1))); } catch {}
    // The tool rewrites the hash without our oid as soon as anything changes, so keep it for reloads of this tab.
    let oid;
    try {
        if (initial && initial.oid) sessionStorage.setItem("owfRivenOid", initial.oid);
        oid = sessionStorage.getItem("owfRivenOid");
    } catch {
        oid = initial && initial.oid;
    }
    document.addEventListener("DOMContentLoaded", () => {
        const bar = document.createElement("div");
        bar.className = "position-fixed bottom-0 end-0 m-3 p-2 d-flex align-items-center gap-3 bg-body border rounded";
        bar.style.zIndex = 1000;
        document.body.append(bar);

        const cheat = document.createElement("div");
        cheat.className = "form-check form-switch m-0";
        cheat.title = "Cheat mode: put any stat on any riven type, and change the riven type without resetting its stats. " +
            "Only affects this manual editor - it never changes what the game can roll. " +
            "Turning it off removes stats that don't belong to the current riven type.";
        cheat.innerHTML = '<input class="form-check-input" type="checkbox" role="switch" id="owf-cheat-mode">' +
            '<label class="form-check-label" for="owf-cheat-mode">Cheat mode</label>';
        bar.append(cheat);
        const cheatBox = cheat.querySelector("input");
        try { cheatBox.checked = localStorage.getItem("owfRivenCheatMode") === "1"; } catch {}
        const rebuildStats = () => {
            document.getElementById("fingerprint").value = JSON.stringify(getFingerprint());
            handleFingerprintUpdate();
        };
        cheatBox.onchange = () => {
            try { localStorage.setItem("owfRivenCheatMode", cheatBox.checked ? "1" : "0"); } catch {}
            const current = getFingerprint();
            RivenParser.owfSetCheatMode(cheatBox.checked);
            document.getElementById("fingerprint").value = JSON.stringify(current);
            handleFingerprintUpdate();
        };
        const typeSelect = document.getElementById("riven-type");
        const resetOnTypeChange = typeSelect.onchange;
        typeSelect.onchange = function () {
            if (cheatBox.checked) rebuildStats();
            else resetOnTypeChange.call(this);
        };

        if (!oid) return;
        const channel = new BroadcastChannel("owf-riven-tool");
        const status = document.createElement("span");
        const button = document.createElement("button");
        button.className = "btn btn-success";
        button.textContent = "Save to inventory";
        bar.append(status, button);
        const show = (text, cls) => { status.textContent = text; status.className = cls; };
        const markUnsaved = event => {
            if (event.target !== cheatBox) show("Unsaved changes", "text-warning");
        };
        document.addEventListener("input", markUnsaved);
        document.addEventListener("change", markUnsaved);
        let pending;
        channel.onmessage = event => {
            if (event.data.id !== pending) return;
            pending = undefined;
            clearTimeout(button.timeout);
            button.disabled = false;
            if (event.data.type === "saved") show("Saved \\u2713", "text-success");
            else show("Save failed", "text-danger");
        };
        button.onclick = () => {
            pending = Math.random().toString(36).slice(2);
            button.disabled = true;
            show("Saving...", "text-secondary");
            channel.postMessage({
                type: "save",
                id: pending,
                oid,
                rivenType: document.getElementById("riven-type").value,
                fingerprint: getFingerprint()
            });
            button.timeout = setTimeout(() => {
                pending = undefined;
                button.disabled = false;
                show("No logged-in WebUI tab found - open the WebUI and log in, then try again", "text-danger");
            }, 5000);
        };
    });
})();
</script>`;
webuiRouter.get("/webui/riven-tool/RivenParser.js", async (_req, res) => {
    const vendored = await fs.readFile(path.join(repoDir, "node_modules/warframe-riven-info/RivenParser.js"), "utf8");
    // warframe-riven-info predates Riven Splicing's "advanced trait" stats entirely (see
    // rivenAdvancedTraitNaming.ts), so a spliced Riven fails to parse without this patch appended.
    const patch = buildAdvancedTraitRivenTagsPatch();
    const patchScript = `\nfor (const [category, extra] of Object.entries(${JSON.stringify(patch)})) {\n    if (RivenParser.riven_tags[category]) RivenParser.riven_tags[category] = RivenParser.riven_tags[category].concat(extra);\n}\n`;
    res.set("Content-Type", "text/javascript;charset=utf8");
    res.send(vendored + patchScript + rivenCheatModeScript);
});

// Cheat mode extends every riven type's stat list with every other type's stats (own entries win on duplicates), so
// the editor's dropdowns offer them and the parser can still compute their values. Applied here, before the tool
// initialises from the URL, so a saved cross-type riven isn't stripped on load.
const rivenCheatModeScript = `
RivenParser.owfOriginalTags = { ...RivenParser.riven_tags };
RivenParser.owfSetCheatMode = on => {
    for (const [type, own] of Object.entries(RivenParser.owfOriginalTags)) {
        if (!on) {
            RivenParser.riven_tags[type] = own;
            continue;
        }
        const seen = new Set(own.map(t => t.tag));
        const extra = [];
        for (const other of Object.values(RivenParser.owfOriginalTags)) {
            for (const t of other) {
                if (!seen.has(t.tag)) {
                    seen.add(t.tag);
                    extra.push(t);
                }
            }
        }
        RivenParser.riven_tags[type] = own.concat(extra);
    }
};
try {
    if (localStorage.getItem("owfRivenCheatMode") === "1") RivenParser.owfSetCheatMode(true);
} catch {}
`;

// Serve translations
webuiRouter.get("/webui/translations/:file", async (req, res) => {
    res.set("Content-Type", "text/javascript;charset=utf8");
    res.send(await fs.readFile(path.join(baseDir, `static/webui/translations/${req.params.file}`)));
});

export { webuiRouter };
