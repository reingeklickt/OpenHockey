import { mkdirSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { FileStore } from "@tus/file-store";
import { Server } from "@tus/server";
import { fromNodeHeaders } from "better-auth/node";
import { and, eq } from "drizzle-orm";
import { can, translateServerText, VIDEO_MAX_BYTES } from "@openhockey/shared";
import { loadActorContext, schema as s, type Db } from "@openhockey/db";
import type express from "express";
import type { Auth } from "./auth";
import type { Config } from "./config";
import { sessionScope } from "./office";
import { checkSwitch } from "./role-switch";
import { requestLocale } from "./i18n-filter";
import { isUuid } from "./http";
import type { VideoStorage } from "./video-storage";

/** Pfad des tus-Endpunkts in der API; im Browser über die Web-App unter /api erreichbar. */
export const VIDEO_UPLOAD_PATH = "/video-uploads";
const PUBLIC_PREFIX = "/api";

/** Id aus `Upload-Metadata` (tus: Schlüssel und base64-Wert, kommagetrennt). */
export function metadataVideoId(header: string | undefined): string | null {
  for (const part of (header ?? "").split(",")) {
    const [k, v] = part.trim().split(" ");
    if (k === "videoId" && v) {
      const id = Buffer.from(v, "base64").toString("utf8");
      return isUuid(id) ? id.toLowerCase() : null;
    }
  }
  return null;
}

type Uploading = { id: string; bytes: number };
const OWN = Symbol("videoUpload");

/**
 * v0.9.0 Teil K: fortsetzbarer Upload (tus 1.0) für ein vorher per `POST teams/:id/videos` angelegtes Video. Jede Anfrage
 * (anlegen, fortsetzen, Stand abfragen) prüft Sitzung, Verein, Modul, `video:manage` im Team des Videos und den Status
 * `uploading`; die Größe muss der angemeldeten entsprechen (das Kontingent wurde beim Anlegen geprüft). Löschen über tus
 * gibt es nicht (dafür `DELETE videos/:id`). Fertig hochgeladen: Status `queued`, der Video-Dienst wandelt um.
 */
export function mountVideoUploads(instance: express.Express, auth: Auth, db: Db, cfg: Config, storage: VideoStorage) {
  mkdirSync(storage.uploadDir, { recursive: true });
  const tus = new Server({
    path: VIDEO_UPLOAD_PATH,
    datastore: new FileStore({ directory: storage.uploadDir }),
    maxSize: VIDEO_MAX_BYTES,
    respectForwardedHeaders: false,
    disableTerminationForFinishedUploads: true,
    generateUrl: (_req, { id }) => `${PUBLIC_PREFIX}${VIDEO_UPLOAD_PATH}/${id}`,
    namingFunction: (req) => {
      const v = (req as any).runtime?.node?.req?.[OWN] as Uploading | undefined;
      if (!v) throw { status_code: 403, body: "Kein Zugriff" };
      return v.id;
    },
    onUploadCreate: async (req, upload) => {
      const v = (req as any).runtime?.node?.req?.[OWN] as Uploading | undefined;
      if (!v || upload.size !== v.bytes) throw { status_code: 400, body: "Die Dateigröße passt nicht zur Anmeldung des Videos." };
      return {};
    },
    onUploadFinish: async (_req, upload) => {
      await db.update(s.videos).set({ status: "queued" }).where(and(eq(s.videos.id, upload.id), eq(s.videos.status, "uploading")));
      return {};
    },
  });

  const say = (req: express.Request, t: string) => translateServerText(t, requestLocale(req));
  const deny = (req: express.Request, res: express.Response, status: number, text: string) => void res.status(status).type("text/plain").send(say(req, text));

  instance.all([VIDEO_UPLOAD_PATH, `${VIDEO_UPLOAD_PATH}/{*rest}`], async (req: express.Request, res: express.Response) => {
    try {
      if (req.method === "OPTIONS") return void (await tus.handle(req as IncomingMessage, res as ServerResponse));
      if (req.method === "DELETE") return deny(req, res, 405, "Nicht erlaubt");
      const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
      if (!session) return deny(req, res, 401, "Bitte anmelden.");
      const scope = await sessionScope(db, session.user.id, session.session);
      if (!scope) return deny(req, res, 401, "Bitte anmelden.");
      const clubs = scope.clubs;
      const wanted = req.header("x-club-id");
      const clubId = wanted ? (clubs.includes(wanted) ? wanted : undefined) : clubs.length === 1 ? clubs[0] : undefined;
      if (!clubId) return deny(req, res, 400, "Kein Zugang zu diesem Verein");
      const from = session.session.switchedFrom;
      const switched = from ? await checkSwitch(db, cfg, from, clubs) : undefined;
      if (switched === null) return deny(req, res, 401, "Bitte anmelden.");
      const actor = await loadActorContext(db, session.user.id, clubId, { ignoreMfa: switched?.ignoreMfa });
      if (!actor.modules.has("video")) return deny(req, res, 404, "Nicht gefunden");
      const rest = req.path.slice(VIDEO_UPLOAD_PATH.length).replace(/^\//, "");
      const id = req.method === "POST" && !rest ? metadataVideoId(req.header("upload-metadata")) : isUuid(rest) ? rest.toLowerCase() : null;
      if (!id) return deny(req, res, 400, "Bitte Eingaben prüfen.");
      const [v] = await db.select().from(s.videos).where(and(eq(s.videos.id, id), eq(s.videos.clubId, clubId)));
      if (!v || !can(actor, "video:manage", { type: "team", clubId, teamId: v.teamId }, new Date())) return deny(req, res, 404, "Nicht gefunden");
      if (v.status !== "uploading") return deny(req, res, 409, "Das Video ist schon hochgeladen.");
      (req as any)[OWN] = { id, bytes: v.bytes } satisfies Uploading;
      await tus.handle(req as IncomingMessage, res as ServerResponse);
    } catch (e) {
      if (!res.headersSent) deny(req, res, 500, "Interner Fehler");
      console.error("Video-Upload:", e);
    }
  });
}
