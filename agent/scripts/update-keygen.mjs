// Makes the Ed25519 key pair that signs agent updates. Run it once, on your
// own machine:   node agent/scripts/update-keygen.mjs
//
//  - PUBLIC key  -> GitHub repository VARIABLE  AGENT_UPDATE_PUBKEY   (built into the agent)
//  - PRIVATE key -> GitHub repository SECRET    AGENT_UPDATE_SIGNING_KEY
//
// Keep the private key out of the repository and out of chat. Anyone who has
// it can push code to every laptop that runs the agent. If it leaks, make a
// new pair and ship a new agent build; old agents keep trusting the old key
// until they are reinstalled.
import { generateKeyPairSync } from "node:crypto";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const rawPublic = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
const rawSeed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);

console.log("AGENT_UPDATE_PUBKEY (repository variable, public):");
console.log(rawPublic.toString("base64"));
console.log("\nAGENT_UPDATE_SIGNING_KEY (repository secret, PRIVATE):");
console.log(rawSeed.toString("base64"));
