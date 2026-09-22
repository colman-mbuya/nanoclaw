import type { Migration } from './index.js';

/**
 * `model` on `sessions`: a per-session model override. FORK CUSTOMIZATION.
 *
 * The model is normally a per-agent-group value (`container_configs.model`), so
 * every session of a group — interactive chat and every scheduled task — runs
 * on the same model. This column lets a single session pin a different model,
 * mirroring how `agent_provider` already overrides `container_configs.provider`
 * per session. Resolution at spawn is `sessions.model → container_configs.model`
 * (see `resolveModel` in container-runner.ts).
 *
 * Its first use is per-task model selection: because each scheduled-task series
 * owns one dedicated session, setting this column on that session pins the task
 * to a model while the rest of the group stays on the group default. NULL means
 * "no override — follow the group model", which is every existing session.
 */
export const migration024: Migration = {
  version: 24,
  name: 'session-model',
  async up(db) {
    await db.exec(`ALTER TABLE sessions ADD COLUMN model TEXT;`);
  },
};
