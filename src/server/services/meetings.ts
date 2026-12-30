import type { Actor } from "../audit";
import { summariseMeeting, transcribe } from "../adapters/ai";
import { db } from "../db";
import { badRequest, notFound, PermanentError } from "../errors";
import { enqueue } from "../queues";
import { getFile, readFileData } from "./files";

export async function getMeeting(orgId: string, id: string) {
  const m = await db.meeting.findFirst({ where: { id, organisationId: orgId }, include: { transcript: true, summary: true, actions: true, contact: { select: { id: true, name: true } } } });
  if (!m) throw notFound("Meeting");
  return m;
}

const AI_OFF = "AI data sharing is off for this workspace.";
const needConsent = (m: { consentAt: Date | null }) => {
  if (!m.consentAt) throw badRequest("Confirm that every participant agreed before adding a recording or transcript.");
};

export async function attachRecording(a: Actor, id: string, attachmentId: string) {
  needConsent(await getMeeting(a.orgId, id));
  await db.meeting.update({ where: { id }, data: { recordingId: attachmentId, status: "TRANSCRIBING", error: null } });
  await enqueue("maintenance", "transcribe", { orgId: a.orgId, id });
}

export async function setTranscript(a: Actor, id: string, text: string) {
  needConsent(await getMeeting(a.orgId, id));
  await db.transcript.upsert({ where: { meetingId: id }, create: { meetingId: id, text, source: "typed" }, update: { text, source: "typed" } });
  await db.meeting.update({ where: { id }, data: { status: "TRANSCRIBED", error: null } });
}

export async function requestSummary(a: Actor, id: string) {
  const m = await getMeeting(a.orgId, id);
  if (!m.transcript) throw badRequest("Add a transcript first.");
  await db.meeting.update({ where: { id }, data: { status: "SUMMARISING", error: null } });
  await enqueue("maintenance", "summarise", { orgId: a.orgId, id });
}

export async function saveSummary(id: string, s: { summary: string; decisions: string[]; actions: string[] }, source: string) {
  await db.$transaction(async (tx) => {
    await tx.meetingSummary.upsert({ where: { meetingId: id }, create: { meetingId: id, summary: s.summary, decisions: s.decisions, source }, update: { summary: s.summary, decisions: s.decisions, source } });
    // Actions that already became tasks stay.
    await tx.meetingAction.deleteMany({ where: { meetingId: id, taskId: null } });
    await tx.meetingAction.createMany({ data: s.actions.map((title) => ({ meetingId: id, title })) });
    await tx.meeting.update({ where: { id }, data: { status: "READY", error: null } });
  });
}

/** Worker side. */
export async function meetingJob(kind: "transcribe" | "summarise", id: string) {
  const m = await db.meeting.findUnique({ where: { id }, include: { transcript: true } });
  if (!m?.consentAt) return;
  try {
    const org = await db.organisation.findUniqueOrThrow({ where: { id: m.organisationId }, select: { aiAllowed: true } });
    if (!org.aiAllowed) throw new PermanentError(AI_OFF);
    if (kind === "transcribe") {
      const f = await getFile(m.organisationId, m.recordingId ?? "");
      const text = await transcribe(await readFileData(f), f.fileName, f.mimeType);
      await db.transcript.upsert({ where: { meetingId: id }, create: { meetingId: id, text, source: "recording" }, update: { text, source: "recording" } });
      await db.meeting.update({ where: { id }, data: { status: "TRANSCRIBED", error: null } });
    } else if (m.transcript) await saveSummary(id, await summariseMeeting(m.transcript.text), "ai");
  } catch (e) {
    await db.meeting.update({ where: { id }, data: { status: "FAILED", error: (e as Error).message.slice(0, 300) } });
    throw e;
  }
}
