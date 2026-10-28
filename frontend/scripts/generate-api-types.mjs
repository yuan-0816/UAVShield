import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";

const specPath = ".openapi.json";

try {
  execFileSync(
    "uv",
    ["run", "--project", "../backend", "python", "-m", "uavshield.openapi", specPath],
    { stdio: "inherit" },
  );
  execFileSync(
    process.execPath,
    ["node_modules/openapi-typescript/bin/cli.js", specPath, "--output", "src/api/generated.ts"],
    { stdio: "inherit" },
  );
} finally {
  rmSync(specPath, { force: true });
}
