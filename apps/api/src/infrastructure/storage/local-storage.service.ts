import { Injectable, Logger, OnModuleInit, ForbiddenException } from "@nestjs/common";
import { open, readFile, lstat, mkdir, realpath, unlink, access, stat } from "fs/promises";
import { constants as fsConstants, createReadStream, open as openFile } from "fs";
import { pipeline } from "stream/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "path";
import { Readable } from "stream";
import { StorageService } from "./storage.interface";
import { createHmac, timingSafeEqual } from "crypto";

const CLIPS_DIR = process.env.CLIPS_DIR || "/tmp/spikeclips-clips";

async function resolveStoragePath(key: string): Promise<string> {
  if (!key || key.includes("\0")) {
    throw new ForbiddenException("Invalid storage key");
  }

  // Resolve against the canonical root, then reject symlinks in every
  // existing path component. A lexical path check alone permits a symlink
  // placed below CLIPS_DIR to redirect reads/writes outside the storage root.
  const configuredRoot = resolve(CLIPS_DIR);
  await mkdir(configuredRoot, { recursive: true });
  const root = await realpath(configuredRoot);
  const resolved = resolve(root, key);
  const rel = relative(root, resolved);
  if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {
    throw new ForbiddenException("Invalid storage key");
  }

  let cursor = root;
  for (const segment of rel.split(sep)) {
    cursor = join(cursor, segment);
    try {
      const info = await lstat(cursor);
      if (info.isSymbolicLink()) {
        throw new ForbiddenException("Symbolic links are not allowed in storage paths");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") break;
      throw error;
    }
  }
  return resolved;
}

async function writeStorageFile(key: string, content: Buffer): Promise<string> {
  let target = await resolveStoragePath(key);
  await mkdir(dirname(target), { recursive: true });
  // Re-check after mkdir and use O_NOFOLLOW for the final component to avoid
  // following a symlink swapped in between validation and opening the file.
  target = await resolveStoragePath(key);
  const handle = await open(
    target,
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | fsConstants.O_NOFOLLOW,
    0o600,
  );
  try {
    await handle.writeFile(content);
  } finally {
    await handle.close();
  }
  return target;
}

@Injectable()
export class LocalStorageService implements StorageService, OnModuleInit {
  private readonly logger = new Logger(LocalStorageService.name);
  private signingSecret!: string;
  private previousSigningSecrets: string[] = [];

  onModuleInit() {
    this.signingSecret = process.env.CLIP_SIGNING_SECRET || "";
    if (!this.signingSecret) {
      throw new Error("CLIP_SIGNING_SECRET environment variable is required");
    }
    // Support secret rotation: comma-separated previous secrets remain valid for verification
    const prevSecrets = process.env.CLIP_SIGNING_SECRET_PREVIOUS || "";
    if (prevSecrets) {
      this.previousSigningSecrets = prevSecrets.split(",").filter(Boolean);
    }
  }

  async upload(file: Buffer, key: string, _contentType: string): Promise<string> {
    const resolved = await writeStorageFile(key, file);
    this.logger.log(`Stored file: ${resolved} (${file.length} bytes)`);
    return key;
  }

  async uploadFromFile(filePath: string, key: string, _contentType: string): Promise<string> {
    const fileStats = await stat(filePath);
    let target = await resolveStoragePath(key);
    await mkdir(dirname(target), { recursive: true });
    // Keep large original uploads streaming; never allocate a multi-gigabyte
    // Buffer. O_NOFOLLOW and the canonical-root checks mirror upload(Buffer).
    target = await resolveStoragePath(key);
    const handle = await open(
      target,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | fsConstants.O_NOFOLLOW,
      0o600,
    );
    try {
      await pipeline(createReadStream(filePath), handle.createWriteStream({ autoClose: false }));
    } finally {
      await handle.close();
    }
    this.logger.log(`Stored file from ${filePath}: ${target} (${fileStats.size} bytes)`);
    return key;
  }

  async getSignedUrl(key: string, expiresInSec: number = 3600): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + expiresInSec;
    const signature = createHmac("sha256", this.signingSecret)
      .update(`${key}:${expires}`)
      .digest("hex")
      .slice(0, 32);

    const baseUrl = process.env.CLIPS_BASE_URL || `http://localhost:${process.env.PORT || 3001}/api`;
    return `${baseUrl}/clips/download/${encodeURIComponent(key)}?expires=${expires}&sig=${signature}`;
  }

  async delete(key: string): Promise<void> {
    const resolved = await resolveStoragePath(key);
    await unlink(resolved);
    this.logger.log(`Deleted file: ${resolved}`);
  }

  async createReadStream(key: string): Promise<Readable> {
    const resolved = await resolveStoragePath(key);
    const fd = await new Promise<number>((resolveFd, rejectFd) => {
      openFile(resolved, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW, (error, descriptor) => {
        if (error) rejectFd(error);
        else resolveFd(descriptor);
      });
    });
    return createReadStream(resolved, { fd, autoClose: true });
  }

  static verifySignature(key: string, expires: number, sig: string): boolean {
    if (Date.now() / 1000 > expires) return false;

    const signingSecret = process.env.CLIP_SIGNING_SECRET || "";
    const previousSecrets = (process.env.CLIP_SIGNING_SECRET_PREVIOUS || "")
      .split(",")
      .filter(Boolean);

    // Try current secret first
    if (LocalStorageService.checkSignature(key, expires, sig, signingSecret)) {
      return true;
    }

    // Try previous secrets for rotation grace period
    for (const prevSecret of previousSecrets) {
      if (LocalStorageService.checkSignature(key, expires, sig, prevSecret)) {
        return true;
      }
    }

    return false;
  }

  private static checkSignature(key: string, expires: number, sig: string, secret: string): boolean {
    const expected = createHmac("sha256", secret)
      .update(`${key}:${expires}`)
      .digest("hex")
      .slice(0, 32);

    try {
      return timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex"));
    } catch {
      return false;
    }
  }

  async healthCheck(): Promise<{ status: string; message?: string }> {
    try {
      await access(CLIPS_DIR);
      return { status: "ok" };
    } catch {
      return { status: "error", message: `Clips directory "${CLIPS_DIR}" not accessible` };
    }
  }
}
