// Writes update-manifest.json and update-manifest.sig for a built agent.
//
//   AGENT_UPDATE_SIGNING_KEY=<base64 seed> node sign-update.mjs <version> <releaseDir> <outDir>
//
// The manifest lists the two executables with their SHA-256 and size. The
// signature is Ed25519 over the exact bytes of update-manifest.json, so the
// agent can verify the file as downloaded, before it parses anything.
import { createHash, createPrivateKey, sign } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";

const [version, releaseDir, outDir] = process.argv.slice(2);
const seed = process.env.AGENT_UPDATE_SIGNING_KEY;
if (!version || !releaseDir || !outDir || !seed) {
  console.error("usage: AGENT_UPDATE_SIGNING_KEY=... node sign-update.mjs <version> <releaseDir> <outDir>");
  process.exit(2);
}

const FILES = ["sentinel-agent.exe", "sentinel-agent-helper.exe"];
const files = {};
mkdirSync(outDir, { recursive: true });
for (const name of FILES) {
  const path = join(releaseDir, name);
  files[name] = {
    sha256: createHash("sha256").update(readFileSync(path)).digest("hex"),
    size: statSync(path).size,
  };
  copyFileSync(path, join(outDir, name));
}

const manifest = JSON.stringify({ version: version.replace(/^agent-v/, ""), files });
// PKCS#8 wrapper around a raw 32-byte Ed25519 seed.
const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(seed, "base64")]);
const key = createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
const signature = sign(null, Buffer.from(manifest), key);

writeFileSync(join(outDir, "update-manifest.json"), manifest);
writeFileSync(join(outDir, "update-manifest.sig"), signature.toString("base64"));
console.log(`Signed ${version}: ${Object.keys(files).join(", ")}`);
