# Firebase Cloud Functions - Ranked Minigames Backend

## Architecture Overview

This is a **Firebase Cloud Functions** backend for a Minecraft mod's ELO ranking system. It uses:

- **Firestore** for player data (`players` collection) with Firebase-generated IDs
- **Realtime Database** (RTDB) for legacy/leaderboard data at `servers/{server}/{uuid}`
- **Dual storage pattern**: New `registerPlayer` uses Firestore with lookup table; legacy `createUser` uses RTDB

### Data Model

**Firestore Collections:**

- `players/{firebaseId}`: Player document with nested server data
  ```typescript
  {
    servers: {
      jartex: { username: "Jason", elo: 1000, wins: 0, losses: 0 }
    }
  }
  ```
- `account_lookup/{server}_{username}`: Maps `server_username` → `playerId` (Firebase doc ID)

**Key Pattern**: Use `account_lookup` to find Firebase ID, then query `players` collection for stats.

## Function Types & Usage

### Legacy Functions (Deprecated Pattern)

- `createUser` (onCall): Creates player in RTDB only at `servers/jartex/{uuid}`
- `calculateElo` (onRequest/POST): Updates ELO in **Firestore** `players` collection (requires POST with `{"winner": "uuid", "loser": "uuid"}`)

### Current Functions (Use These)

- `registerPlayer` (onCall): Creates player in Firestore with lookup entry
  - Expects: `{"server": "jartex", "username": "PlayerName"}`
  - Uses transaction to prevent duplicates
- `fetchStats` (onCall): Retrieves player stats via lookup table
  - Expects: `{"server": "jartex", "username": "PlayerName"}`

## Development Workflow

### Building & Deployment

```powershell
cd functions
npm run build          # Compile TypeScript (required before deploy)
npm run build:watch    # Auto-compile on changes
npm run deploy         # Build + deploy to Firebase
```

### Local Testing

```powershell
npm run serve   # Start Firebase emulators (functions only)
```

### Deployment Region

All functions use `region: "europe-west1"` - maintain this for consistency.

## Code Conventions

### Transaction Pattern (Critical)

Always use Firestore transactions when reading then writing data to prevent race conditions:

```typescript
await db.runTransaction(async (transaction) => {
  const doc = await transaction.get(ref);
  // ... calculations ...
  transaction.update(ref, newData);
});
```

### Error Handling

- Use `logger.error()` from `firebase-functions/logger` before throwing errors
- Throw `Error` objects (not `HttpsError`) in onCall functions - Firebase handles conversion
- Include contextual info: `throw new Error(\`Player ${playerId} not found.\`)`

### Function Definition Pattern

```typescript
export const functionName = onCall(
  {
    region: "europe-west1",
    cors: true, // Required for Minecraft mod calls
  },
  async (request) => {
    const { param1, param2 } = request.data;
    // ... implementation ...
  }
);
```

## Important Notes

- **ELO Calculation**: Simple ±100 system (winner +100, loser -100, minimum 0)
- **Server Naming**: Hardcoded "jartex" in many places - when adding servers, use the dynamic `server` parameter pattern from `registerPlayer`
- **Firestore Rules**: Currently wide-open (expires 2025-11-27) - production needs proper security rules
- **Node Version**: Engine requires Node 22 (specified in `package.json`)
- **Lint is disabled**: `npm run lint` just echoes "Skipping lint" - actual linting not enforced

## Migration Status

The codebase is mid-migration from RTDB to Firestore:

- Old: `createUser` → RTDB only
- New: `registerPlayer` → Firestore with lookup table
- Issue: `calculateElo` still uses Firestore `players` collection but expects UUID-based docs (incompatible with new Firebase ID pattern)

**When adding features**: Follow the `registerPlayer`/`fetchStats` pattern using Firestore + lookup table.
