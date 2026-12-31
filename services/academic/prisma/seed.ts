/**
 * Academic seed entrypoint (run by the service entrypoint when RUN_SEED=true).
 *
 * The demo online-exam seeder lives in src/ so it is typechecked; importing it
 * runs it, and it is gated by SEED_DEMO=true.
 */
import "../src/scripts/seed-demo-online-exam";
