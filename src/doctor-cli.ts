/** CLI: npm run doctor -- <WALLET>. Writes doctor-report.txt. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, loadDotEnv, ROOT } from "./config.js";
import { runDoctor } from "./doctor.js";

loadDotEnv();
const r = await runDoctor(loadConfig(), process.argv[2] ?? "", (s) => console.log(s));
writeFileSync(join(ROOT, "doctor-report.txt"), r.report);
process.exit(r.fails ? 1 : 0);
