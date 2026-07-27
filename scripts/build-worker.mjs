import { build } from "esbuild";
import { chmod, copyFile, mkdir, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const resources = resolve(repository, "src-tauri/resources");

await mkdir(resources, { recursive: true });
await build({
  entryPoints: [resolve(repository, "scripts/trajectory-worker.mjs")],
  outfile: resolve(resources, "trajectory-worker.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: false,
  legalComments: "none",
});
await copyFile(
  resolve(
    repository,
    "node_modules/@letta-ai/trajectory/helpers/deepagents_checkpoint.py",
  ),
  resolve(resources, "deepagents_checkpoint.py"),
);

// The pinned runtime ships only in the macOS bundle; other platforms build
// the worker for development and tests without it.
if (process.platform === "darwin") {
  const nodePackage =
    process.arch === "arm64" ? "node-bin-darwin-arm64" : "node-darwin-x64";
  const nodeSource = resolve(
    repository,
    "node_modules",
    nodePackage,
    "bin/node",
  );
  const nodeDestination = resolve(resources, "node/bin/node");
  const nodeLicenseDestination = resolve(resources, "node/LICENSE");
  await mkdir(dirname(nodeDestination), { recursive: true });
  const [sourceInfo, destinationInfo] = await Promise.all([
    stat(nodeSource),
    stat(nodeDestination).catch(() => undefined),
  ]);
  if (!destinationInfo || destinationInfo.size !== sourceInfo.size) {
    await copyFile(nodeSource, nodeDestination);
  }
  await chmod(nodeDestination, 0o755);
  await copyFile(
    resolve(repository, "node_modules", nodePackage, "LICENSE"),
    nodeLicenseDestination,
  );
} else {
  console.warn(
    "build-worker: skipping the bundled Node.js runtime (only packaged on macOS).",
  );
}
