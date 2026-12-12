// Builds muqierpapers.mcpb from a clean copy with production dependencies only, so the package stays small.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";

const stage = "pack-stage";
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage);
for (const f of ["server", "manifest.json", "icon.png", "package.json", ".mcpbignore"]) cpSync(f, join(stage, f), { recursive: true });
execSync("npm install --omit=dev --no-audit --no-fund --ignore-scripts", { cwd: stage, stdio: "inherit" });
execSync(`npx --no-install mcpb pack ${stage} muqierpapers.mcpb`, { stdio: "inherit" });
rmSync(stage, { recursive: true, force: true });
