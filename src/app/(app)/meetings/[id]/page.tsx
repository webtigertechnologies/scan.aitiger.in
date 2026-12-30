import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton, ActionForm, AutoRefresh } from "@/components/client";
import { Badge, Card, Field, Head } from "@/components/ui";
import { aiConfigured, transcriptionConfigured } from "@/server/adapters/ai";
import { moduleCtx } from "@/server/page";
import { getMeeting } from "@/server/services/meetings";

export const metadata = { title: "Meeting" };
export default async function Page({ params }: PageProps<"/meetings/[id]">) {
  const c = await moduleCtx("meetings");
  const m = await getMeeting(c.orgId, (await params).id).catch(() => notFound());
  const edit = c.can("MEMBER");
  const p = `meetings/${m.id}`;
  return (
    <>
      <Head title={m.title} sub={`${c.when(m.heldAt)}${m.participants.length ? `. With ${m.participants.join(", ")}` : ""}`}><Badge s={m.status} />{edit && <ActionButton className="btn danger" to={p} method="DELETE" next="/meetings" confirm="Delete this meeting and its recording?">Delete</ActionButton>}</Head>
      {["TRANSCRIBING", "SUMMARISING"].includes(m.status) && <AutoRefresh />}
      {m.error && <p className="note bad">{m.error}</p>}
      {m.deleteAfter && <p className="small soft">Deleted automatically on {c.day(m.deleteAfter)}.</p>}
      {!m.consentAt ? (
        <Card title="Consent"><p>Everyone who was recorded or quoted has to agree first.</p>{edit && <ActionForm to={`${p}/consent`} submit="Everyone agreed"><Field label="How was consent given?"><input name="note" required placeholder="Asked at the start of the call" /></Field></ActionForm>}</Card>
      ) : (
        <div className="half">
          <Card title="Recording and transcript">
            <p className="small soft">Consent: {m.consentNote}, {c.when(m.consentAt)}</p>
            {m.recordingId && <audio controls preload="none" src={`/api/v1/attachments/${m.recordingId}`} />}
            {edit && (!c.org.aiAllowed ? <p className="note">AI data sharing is off for this workspace. Paste a transcript instead.</p> : transcriptionConfigured() ? <ActionForm files to={`${p}/recording`} submit="Upload and transcribe" busy="Uploading…"><Field label="Audio file" hint="Up to 25 MB. It is sent to the server's transcription service."><input type="file" name="file" accept="audio/*" required /></Field></ActionForm> : <p className="note">Automatic transcription is not set up on this server. Paste a transcript instead.</p>)}
            {edit ? <ActionForm key={m.transcript?.text.length} to={`${p}/transcript`} method="PUT" submit="Save transcript" done="Saved."><Field label="Transcript"><textarea name="text" rows={12} defaultValue={m.transcript?.text} required /></Field></ActionForm> : <p className="pre">{m.transcript?.text}</p>}
          </Card>
          <Card title="Summary">
            {edit && m.transcript && c.org.aiAllowed && aiConfigured() && <div className="stack-s"><ActionButton to={`${p}/summarise`} className="btn">Draft a summary with AI</ActionButton><span className="small soft">The transcript is sent to Anthropic. Check the draft before relying on it.</span></div>}
            {m.summary?.source === "ai" && <p className="small soft">Drafted by AI. Edit and save to confirm it.</p>}
            {edit ? <ActionForm key={m.summary?.createdAt.toISOString() + String(m.actions.length)} to={`${p}/summary`} method="PUT" submit="Save summary" done="Saved."><Field label="Summary"><textarea name="summary" rows={6} defaultValue={m.summary?.summary} required /></Field><Field label="Decisions" hint="One per line."><textarea name="decisions" defaultValue={m.summary?.decisions.join("\n")} /></Field><Field label="Next steps" hint="One per line. Turn them into follow-ups below."><textarea name="actions" defaultValue={m.actions.filter((a) => !a.taskId).map((a) => a.title).join("\n")} /></Field></ActionForm> : <p className="pre">{m.summary?.summary}</p>}
            {m.actions.length > 0 && <ul className="plain stack">{m.actions.map((a) => <li key={a.id} className="row between"><span>{a.title}</span>{a.taskId ? <Link href={`/tasks?status=all&task=${a.taskId}`}>Open follow-up</Link> : edit && <ActionButton to={`${p}/actions/${a.id}/task`}>Make a follow-up</ActionButton>}</li>)}</ul>}
          </Card>
        </div>
      )}
    </>
  );
}
