/**
 * Import function triggers from their respective submodules:
 *
 * import {onCall} from "firebase-functions/v2/https";
 * import {onDocumentWritten} from "firebase-functions/v2/firestore";
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */

// import {setGlobalOptions} from "firebase-functions";
import { onCall } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import * as logger from "firebase-functions/logger";

// Import the Firebase Admin SDK
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getDatabase } from "firebase-admin/database";

// Initialize the Firebase Admin SDK.
// This gives your function secure access to your Firestore database.
initializeApp();
const db = getFirestore();
const rtdb = getDatabase();

// This function creates a new player in the Realtime Database
// It's an 'onCall' function, which is easier to call from clients.
export const userSeenRTDB = onCall(
  {
    cors: true, // Allow calls from your mod
    region: "europe-west1",
  },
  async (request) => {
    // Get the server and username from the data sent by the client
    // Client should send: { "server": "jartex", "username": "PlayerName" }
    const { server, username } = request.data;

    if (!server || !username) {
      logger.error("Missing server or username", request.data);
      throw new Error("Bad Request: Missing 'server' or 'username'.");
    }

    logger.info(`Attempting to create user: ${username} in ${server}`);

    // Define the initial player data
    const initialPlayerData = {
      seen: Date.now(),
    };

    try {
      // Create the player in Realtime Database
      const rtdbRef = rtdb.ref(`servers/${server}/${username}`);
      await rtdbRef.set(initialPlayerData);

      logger.info(`Successfully created user: ${username} in ${server}`);
      return { status: "success", message: `User ${username} created.` };
    } catch (error) {
      logger.error(`Error creating user ${username} in ${server}:`, error);
      throw new Error(`Internal Server Error: ${(error as Error).message}`);
    }
  }
);

/**
 * Creates a new player and their lookup entry on Firestore Database (not realtime).
 * Expects: { "server": "jartex", "username": "Jason" }
 */
export const registerPlayer = onCall(
  {
    region: "europe-west1",
    cors: true, // Allow your mod to call this
  },
  async (request) => {
    const { server, username } = request.data;

    // This is our unique key for the lookup collection
    const lookupId = `${server}_${username}`;
    const lookupRef = db.collection("account_lookup").doc(lookupId);

    try {
      // Use a transaction to make sure we don't create duplicates
      await db.runTransaction(async (transaction) => {
        const lookupDoc = await transaction.get(lookupRef);

        if (lookupDoc.exists) {
          logger.info(`Player ${lookupId} already registered.`);
          return; // Player already exists, nothing to do
        }

        // GENERATE THE FIREBASE ID:
        const newPlayerRef = db.collection("players").doc();
        const newPlayerId = newPlayerRef.id;

        // Players - Server entry
        const newPlayerData = {
          servers: {
            [server]: {
              username: username,
              elo: 1000,
              wins: 0,
              losses: 0,
            },
          },
        };

        // Lookup entry
        const newLookupData = {
          playerId: newPlayerId, // <-- THE CONNECTION
        };

        // Write both documents to the database
        transaction.set(newPlayerRef, newPlayerData); // Creates the doc in 'players'
        transaction.set(lookupRef, newLookupData); // Creates the doc in 'account_lookup'

        logger.info(
          `Successfully created new player ${lookupId} with ID ${newPlayerId}`
        );
      });
    } catch (error) {
      logger.error(`Error registering player ${lookupId}:`, error);
      throw new Error(`Internal Server Error: ${(error as Error).message}`);
    }
  }
);

// Fetches Player stats like, wins, losses and elo.
export const fetchStats = onCall(
  {
    region: "europe-west1",
    cors: true, // Allow your mod to call this
  },
  async (request) => {
    const { server, username } = request.data;

    const lookupId = `${server}_${username}`;
    const lookupRef = db.collection("account_lookup").doc(lookupId);

    try {
      // Getting the Stats
      const lookupDoc = await lookupRef.get();
      if (!lookupDoc.exists) {
        throw new Error(`Player ${lookupId} not found.`);
      }

      const firebaseId = lookupDoc.data()?.playerId;
      if (!firebaseId) {
        throw new Error("Invalid lookup data.");
      }

      const playerRef = db.collection("players").doc(firebaseId);
      const playerDoc = await playerRef.get();
      if (!playerDoc.exists) {
        throw new Error("Player data not found.");
      }

      const playerData = playerDoc.data();
      const serverData = playerData?.servers?.[server];
      if (!serverData) {
        throw new Error(`Player not registered on server ${server}.`);
      }

      const elo = serverData.elo ?? 1000;
      const wins = serverData.wins ?? 0;
      const losses = serverData.losses ?? 0;

      return { elo, wins, losses };
    } catch (error) {
      logger.error(`Error fetching stats for ${lookupId}:`, error);
      throw new Error(`Internal Server Error: ${(error as Error).message}`);
    }
  }
);

/**
 * Updates player stats in Firestore.
 * Expects: { "server": "jartex", "username": "Jason", "elo": 1100, "wins": 5, "losses": 2 }
 */
export const updateStats = onCall(
  {
    region: "europe-west1",
    cors: true, // Allow your mod to call this
  },
  async (request) => {
    const { server, username, elo, wins, losses } = request.data;

    // Validate required parameters
    if (
      !server ||
      !username ||
      elo === undefined ||
      wins === undefined ||
      losses === undefined
    ) {
      logger.error("Missing required parameters", request.data);
      throw new Error(
        "Bad Request: Missing 'server', 'username', 'elo', 'wins', or 'losses'."
      );
    }

    const lookupId = `${server}_${username}`;
    const lookupRef = db.collection("account_lookup").doc(lookupId);

    try {
      // Use transaction to safely read and update
      await db.runTransaction(async (transaction) => {
        // Get the player's Firebase ID from the lookup table
        const lookupDoc = await transaction.get(lookupRef);
        if (!lookupDoc.exists) {
          throw new Error(`Player ${lookupId} not found.`);
        }

        const firebaseId = lookupDoc.data()?.playerId;
        if (!firebaseId) {
          throw new Error("Invalid lookup data.");
        }

        // Get the player document
        const playerRef = db.collection("players").doc(firebaseId);
        const playerDoc = await transaction.get(playerRef);
        if (!playerDoc.exists) {
          throw new Error("Player data not found.");
        }

        // Update the player's stats for the specific server
        transaction.update(playerRef, {
          [`servers.${server}.elo`]: elo,
          [`servers.${server}.wins`]: wins,
          [`servers.${server}.losses`]: losses,
        });

        logger.info(
          `Successfully updated stats for ${lookupId}: ELO=${elo}, Wins=${wins}, Losses=${losses}`
        );
      });

      return {
        status: "success",
        message: `Stats updated for ${username} on ${server}.`,
      };
    } catch (error) {
      logger.error(`Error updating stats for ${lookupId}:`, error);
      throw new Error(`Internal Server Error: ${(error as Error).message}`);
    }
  }
);

/**
 * Fetches existing players from RTDB based on a list of usernames.
 * Expects: { "players": ["Player1", "Player2", ...], "server": "jartex" }
 * Returns: { "existingPlayers": ["Player1", ...] }
 */
export const getLobbyPlayers = onCall(
  {
    region: "europe-west1",
    cors: true, // Allow your mod to call this
  },
  async (request) => {
    const { players, server } = request.data;

    logger.info(`Checking ${players.length} players in ${server}`);

    try {
      const existingPlayers: string[] = [];
      const checkPromises = players.map(async (username: string) => {
        const playerRef = rtdb.ref(`servers/${server}/${username}`);
        const snapshot = await playerRef.once("value");

        if (snapshot.exists()) {
          existingPlayers.push(username);
        }
      });

      // Wait for all checks to complete
      await Promise.all(checkPromises);

      logger.info(
        `Found ${existingPlayers.length}/${players.length} existing players in ${server}`
      );
      return { existingPlayers };
    } catch (error) {
      logger.error(`Error checking players in ${server}:`, error);
      throw new Error(`Internal Server Error: ${(error as Error).message}`);
    }
  }
);

/**
 * Scheduled cleanup function that runs every 2 hours.
 * Deletes users from RTDB whose 'seen' timestamp is older than 4 hours.
 */
export const cleanupInactiveUsers = onSchedule(
  {
    schedule: "every 2 hours", // Runs every 2 hours
    region: "europe-west1",
    timeZone: "Europe/London", // Adjust to your preferred timezone
  },
  async () => {
    logger.info("Starting cleanup of inactive users...");

    const fourHoursAgo = Date.now() - 4 * 60 * 60 * 1000; // 4 hours in milliseconds
    const serversRef = rtdb.ref("servers/jartex");

    try {
      // Get all users from the RTDB
      const snapshot = await serversRef.once("value");

      if (!snapshot.exists()) {
        logger.info("No users found in RTDB.");
        return;
      }

      const users = snapshot.val();
      const deletionPromises: Promise<void>[] = [];
      let deletedCount = 0;

      // Iterate through all users
      for (const [username, userData] of Object.entries(users)) {
        const userSeen = (userData as any).seen;

        // Check if the user's 'seen' timestamp is older than 4 hours
        if (userSeen && userSeen < fourHoursAgo) {
          logger.info(
            `Deleting inactive user ${username} (last seen: ${new Date(
              userSeen
            ).toISOString()})`
          );
          deletionPromises.push(serversRef.child(username).remove());
          deletedCount++;
        }
      }

      // Execute all deletions
      await Promise.all(deletionPromises);

      logger.info(
        `Cleanup completed. Deleted ${deletedCount} inactive user(s).`
      );
    } catch (error) {
      logger.error("Error during cleanup:", error);
      throw new Error(`Cleanup failed: ${(error as Error).message}`);
    }
  }
);
