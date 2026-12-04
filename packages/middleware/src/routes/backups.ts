import type { UpdateBackupSettingsInput } from "@eesimple/types";
import type { FastifyInstance } from "fastify";
import { BACKUP_DESTINATION_TYPES, BACKUP_FREQUENCIES, BACKUP_SFTP_AUTH_METHODS, MAX_BACKUP_RETENTION } from "@eesimple/types";
import { generateSftpKeyPair, getBackupSettings, updateBackupSettings } from "@/services/backupConfig";
import { assertBackupCanStart, listBackupFiles, runBackup } from "@/services/backupRun";
import { checkBackupDestination, getBackupStatus, rescheduleBackups, sendBackupTestFile } from "@/services/backupScheduler";
import { describeFrom, errorResponse, typeRef } from "@/routes/docResponses";

/** `PUT /api/app-settings/backups` body: a partial patch, so each field can auto-save alone. */
const backupSettingsBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    enabled: {
      type: "boolean",
    },
    frequency: {
      type: "string",
      enum: [...BACKUP_FREQUENCIES],
    },
    time: {
      type: "string",
      maxLength: 5,
    },
    weekday: {
      type: "integer",
      minimum: 0,
      maximum: 6,
    },
    timezone: {
      type: "string",
      maxLength: 100,
    },
    retention: {
      type: "integer",
      minimum: 1,
      maximum: MAX_BACKUP_RETENTION,
    },
    includeImages: {
      type: "boolean",
    },
    destinationType: {
      type: "string",
      enum: [...BACKUP_DESTINATION_TYPES],
    },
    sftpHost: {
      type: "string",
      maxLength: 255,
    },
    sftpPort: {
      type: "integer",
      minimum: 1,
      maximum: 65535,
    },
    sftpUsername: {
      type: "string",
      maxLength: 255,
    },
    sftpPath: {
      type: "string",
      maxLength: 1000,
    },
    sftpAuthMethod: {
      type: "string",
      enum: [...BACKUP_SFTP_AUTH_METHODS],
    },
    sftpPassword: {
      type: ["string", "null"],
      maxLength: 1000,
    },
    forgetSftpHost: {
      type: "boolean",
    },
    s3Endpoint: {
      type: "string",
      maxLength: 500,
    },
    s3Region: {
      type: "string",
      maxLength: 100,
    },
    s3Bucket: {
      type: "string",
      maxLength: 255,
    },
    s3Prefix: {
      type: "string",
      maxLength: 500,
    },
    s3AccessKeyId: {
      type: "string",
      maxLength: 500,
    },
    s3SecretAccessKey: {
      type: ["string", "null"],
      maxLength: 1000,
    },
  },
} as const;

const backupSettingsDocs = {
  docResponses: {
    200: typeRef("BackupSettings"),
  },
};

const destinationCheckDocs = {
  docResponses: {
    200: typeRef("BackupDestinationCheck", "Always 200, even when the destination fails: read `ok` and `error`."),
  },
};

/**
 * Scheduled database backups (Settings → Advanced → Backups): the settings pair, SFTP key generation, live status, a
 * "Back up now" trigger (202 + background run + status polling, like the link-health job), the list
 * of stored dumps, and a destination connection check.
 */
export async function backupRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/app-settings/backups", {
    schema: {
      tags: ["app-settings"],
      summary: "Get backup settings",
      description: "Schedule, retention and destination for database backups. Passwords and keys are never returned: only whether one is set.",
    },
    config: backupSettingsDocs,
  }, async () => getBackupSettings());

  app.put("/api/app-settings/backups", {
    schema: {
      tags: ["app-settings"],
      summary: "Update backup settings",
      description: "Partial patch: send only the fields to change. Reschedules the backup job. Returns the whole settings after the save.",
      body: describeFrom(backupSettingsBody, "BackupSettings", {
        frequency: "How often the schedule runs.",
        destinationType: "Where dumps go: an SFTP folder or an S3 bucket.",
        sftpPort: "SFTP: port, usually 22.",
        sftpUsername: "SFTP: user to sign in as.",
        sftpAuthMethod: "SFTP: sign in with the stored password, or with the app's key pair (`POST /api/backups/sftp-key`).",
        sftpPassword: "SFTP: omit or `null` keeps the stored password, `\"\"` clears it, any other string replaces it. Never returned.",
        forgetSftpHost: "`true` forgets the remembered host fingerprint, so the next connection trusts the key the computer presents (e.g. after a reinstall).",
        s3Bucket: "S3: bucket name.",
        s3AccessKeyId: "S3: access key id.",
        s3SecretAccessKey: "S3: omit or `null` keeps the stored secret, `\"\"` clears it, any other string replaces it. Never returned.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("BackupSettings", "Saved. The whole settings, after the change."),
        400: errorResponse("Schema validation failed, or `time` is not `HH:MM`, or `timezone` is not a known IANA zone."),
      },
    },
  }, async (req) => {
    const saved = await updateBackupSettings(req.body as UpdateBackupSettingsInput);
    await rescheduleBackups();
    return saved;
  });

  // Create the app's own SSH key pair for SFTP sign-in; the public key comes back in the settings.
  app.post("/api/backups/sftp-key", {
    schema: {
      tags: ["app-settings"],
      summary: "Generate the app's SFTP key pair",
      description: "Creates a new SSH key pair, replacing any earlier one, and switches SFTP to key sign-in. The private key stays on the server (encrypted). Add the returned `sftpPublicKey` to the other computer's `~/.ssh/authorized_keys`; until then, SFTP backups fail.",
    },
    config: backupSettingsDocs,
  }, async () => {
    const saved = await generateSftpKeyPair();
    await rescheduleBackups();
    return saved;
  });

  app.get("/api/backups/status", {
    schema: {
      tags: ["maintenance"],
      summary: "Get backup status",
      description: "The last run, whether one is running, when the next is due, and whether the server can back up at all (`pgDumpVersion`, `destinationConfigured`).",
    },
    config: {
      docResponses: {
        200: typeRef("BackupStatus"),
      },
    },
  }, async () => getBackupStatus());

  // Start a backup in the background; the client polls the status until it finishes.
  app.post("/api/backups/run", {
    schema: {
      tags: ["maintenance"],
      summary: "Start a backup now",
      description: "Starts a backup in the background and answers 202 at once. Poll `GET /api/backups/status` until `running` is false, then read `lastRun`. Works whether or not the schedule is enabled.",
    },
    config: {
      docResponses: {
        202: typeRef("BackupStatus", "Started. The status with `running: true`."),
        400: errorResponse("The destination is not fully set up, or `pg_dump` is not installed on the server (code `validation`)."),
        409: errorResponse("A backup is already running (code `conflict`)."),
      },
    },
  }, async (_req, reply) => {
    await assertBackupCanStart();
    void runBackup("manual").catch((err: unknown) => app.log.warn({
      err,
    }, "Manual backup did not start"));
    return reply.code(202).send(await getBackupStatus());
  });

  app.get("/api/backups/files", {
    schema: {
      tags: ["maintenance"],
      summary: "List stored backups",
      description: "The database dumps at the destination. If the destination can't be listed, `files` is empty and `error` says why (still 200).",
    },
    config: {
      docResponses: {
        200: typeRef("BackupFileList"),
      },
    },
  }, async () => listBackupFiles());

  app.post("/api/backups/test", {
    schema: {
      tags: ["maintenance"],
      summary: "Check the backup destination",
      description: "Connects to the saved destination with the saved credentials (and, for SFTP, checks the folder is writable). Changes nothing.",
    },
    config: destinationCheckDocs,
  }, async () => checkBackupDestination());

  // Write hello.txt ("world" + a timestamp) to the destination and leave it, as a visible test.
  app.post("/api/backups/test-file", {
    schema: {
      tags: ["maintenance"],
      summary: "Write a test file to the backup destination",
      description: "Writes `hello.txt` (\"world\" plus a timestamp) to the destination and leaves it there, so you can see it arrive. Returns where it went.",
    },
    config: destinationCheckDocs,
  }, async () => sendBackupTestFile());
}
