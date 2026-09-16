/**
 * Per-conversation partition for inbound channel attachments. FORK CUSTOMIZATION.
 *
 * Inbound media (voice notes, images, documents) is saved under
 * `data/attachments/<partition>/` and each agent container mounts ONLY its own
 * conversation's partition at `/workspace/attachments` (read-only). This keeps
 * one messaging group's inbound files invisible to another group's agent — the
 * previous single flat `data/attachments/` dir was shared across every group.
 *
 * The key is derived from the messaging group's channel + platform id (i.e. the
 * conversation), which both sides can compute identically:
 *  - the channel adapter has `platform_id` (the chat JID) at download time, and
 *  - `buildMounts` resolves it from `session.messaging_group_id` via
 *    `getMessagingGroup`.
 *
 * `__` separates the two fields so a `_` produced by sanitizing one field cannot
 * be confused with the field boundary. Both fields are reduced to a filesystem-
 * safe character set; JIDs only ever contain `@`/`.`/`-`/digits, so this is
 * injective in practice.
 */
export function attachmentPartition(channelType: string, platformId: string): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '_');
  return `${safe(channelType)}__${safe(platformId)}`;
}
