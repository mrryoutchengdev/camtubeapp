# KhmTube Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **PII Isolation**: User profiles (`/users/{userId}`) contain email addresses and are readable/writable only by `request.auth.uid == userId` or verified admins.
2. **No Self-Assigned Admin Privileges**: A newly created `/users/{userId}` document can only carry `role: "user"` unless the caller is already a verified admin. Users cannot mutate their own `role` field on update.
3. **Playlist Ownership & Master Gate**: Playlist items (`/playlists/{playlistId}/items/{itemId}`) require an existing parent playlist owned by `request.auth.uid`, validated synchronously via `exists()` and `get()`.
4. **Immutable Ownership & Timestamps**: `ownerId`, `uid`, `videoId`, `channelId`, and `createdAt` cannot change after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. **Quota Logs Integrity**: `/quotaLogs/{logId}` entries are append-only (`update: false`), scoped to `ownerId == request.auth.uid`, and deletable only by verified admins.
6. **Strict Schema Enforcement**: Every write rejects unknown shadow keys via `hasAll` + `hasOnly` on create and `affectedKeys().hasOnly(...)` on update.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Fail with PERMISSION_DENIED)
1. **Self-Assigned Admin on Signup**: `create /users/u1` with `{ role: "admin", ... }` as non-admin.
2. **Role Escalation on Update**: `update /users/u1` modifying `role` from `"user"` to `"admin"`.
3. **Shadow Field Injection**: `create /playlists/p1` with extra ghost field `isVerified: true`.
4. **Cross-User PII Read**: `get /users/u2` while authenticated as `u1`.
5. **Unverified Admin Email Spoof**: `get /users/u2` with admin email when `email_verified == false`.
6. **Orphaned Playlist Item**: `create /playlists/nonexistent/items/i1` pointing to a missing playlist.
7. **Foreign Playlist Hijack**: `create /playlists/otherUsersPlaylist/items/i1` as `u1`.
8. **ID Poisoning**: `create /playlists/<200-char-junk-id>` violating `isValidId()`.
9. **Timestamp Backdating**: `create /playlists/p1` with client-forged `createdAt != request.time`.
10. **Owner Transfer Attack**: `update /playlists/p1` changing `ownerId` to another UID.
11. **Value Poisoning**: `update /videoInteractions/v1` setting `rating: "superlike"` or a 10KB string.
12. **Audit Log Tampering**: `update /quotaLogs/q1` attempting to lower `unitsUsed` to `0`.
