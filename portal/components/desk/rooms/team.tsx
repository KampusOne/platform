"use client";
import { useState } from "react";
import { preparePhoto } from "../portrait";
import { useDesk } from "../context";
import { FileButton } from "../files";
import { problem, useRead } from "../read";
import { Block, Button, Empty, Field, Go, Head, Note, Pick, Sheet, Show, Switch, Table, Tag, Text, Trouble, useAct } from "../ui";

const endpoint = "/v1/website/admin/team";
type Person = { id: string; name: string; role: string; bio: string; published: boolean; bylineOnly?: boolean; photo: string | null };
type Directory = { members: Person[]; revision: string };
type Editing = { data: Directory; existing?: Person };

export default function Team() {
  const { school, can } = useDesk();
  const list = useRead<Directory>(school ? null : endpoint);
  const [editing, setEditing] = useState<Editing | null>(null);
  const manage = can("content.manage"), remove = can("content.delete");
  if (school) return <><Head title="Website team" /><Empty title="The team is shared across schools">Choose “All schools” to view the team.</Empty></>;
  return <>
    <Head title="Website team" lead="Manage team portraits and the writers who appear on the blog.">
      <Go href="https://kampusone.app/team" icon="expand">View team</Go>
      {manage && list.data && <Button icon="plus" kind="main" disabled={list.busy || list.data.members.length >= 100} onClick={() => setEditing({ data: list.data! })}>Add member</Button>}
    </Head>
    <Block title="Team members" note="Select a name to see the photo, bio and display order." side={<Button small icon="refresh" busy={list.busy} onClick={list.reload}>Refresh</Button>}>
      <Show read={list} rows={3}>{data =>
        <Table label="Team profiles" rows={data.members} keyOf={person => person.id}
          onOpen={existing => { if (!list.busy) setEditing({ data, existing }); }}
          empty={<Empty title="No team profiles yet">Add a member to start the directory.</Empty>}
          columns={[
            { label: "Name", phone: "full", show: person => <>{person.name}<span className="d-sub">{person.bylineOnly ? "Blog author" : person.role}</span></> },
            { label: "Position", show: person => data.members.indexOf(person) + 1 },
            { label: "Portrait", phone: "hide", show: person => person.photo ? "Photo" : "Initials" },
            { label: "Website", end: true, show: person => person.published ? <Tag tone="good">Published</Tag> : <Tag>Draft</Tag> },
          ]} />
      }</Show>
    </Block>
    {editing && <Editor {...editing} manage={manage} remove={remove} close={() => setEditing(null)} done={() => { setEditing(null); list.reload(); }} />}
  </>;
}

function Editor({ data, existing, manage, remove, close, done }: Editing & { manage: boolean; remove: boolean; close(): void; done(): void }) {
  const [name, setName] = useState(existing?.name ?? "");
  const [role, setRole] = useState(existing?.role ?? "");
  const [bio, setBio] = useState(existing?.bio ?? "");
  const [bylineOnly, setBylineOnly] = useState(existing?.bylineOnly ?? false);
  const [published, setPublished] = useState(existing?.published ?? false);
  const [position, setPosition] = useState(String(existing ? data.members.indexOf(existing) + 1 : data.members.length + 1));
  const [jpeg, setJpeg] = useState<string | null>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const { act, busy } = useAct();
  const initial = existing?.photo;
  const builtIn = initial && ["gideon", "orobosa", "joshua"].includes(initial);
  const prior = useRead<{ jpeg: string }>(!builtIn && initial && jpeg === undefined ? endpoint + "/photo/" + initial : null);
  const image = jpeg || (jpeg === undefined && prior.data?.jpeg);
  const preview = image ? "data:image/jpeg;base64," + image : jpeg === undefined && builtIn ? "https://kampusone.app/assets/images/team/" + initial + "-kampusone-team-640.webp" : null;
  const blocked = !manage || busy || working;
  const positions = Array.from({ length: data.members.length + (existing ? 0 : 1) }, (_, i) => ({ label: String(i + 1), value: String(i + 1) }));

  async function photo(file: File) {
    setWorking(true); setError("");
    try { setJpeg(await preparePhoto(file)); } catch (caught) { setError(problem(caught)); } finally { setWorking(false); }
  }
  async function save() {
    setError("");
    const fields = { revision: data.revision, id: existing?.id };
    const failed = deleting
      ? await act("DELETE", endpoint, fields, "Profile removed", done)
      : await act("PUT", endpoint, { ...fields, name, role, bio, published, ...(bylineOnly || existing?.bylineOnly ? { bylineOnly } : {}), position: Number(position), jpeg }, published ? "Team profile published" : "Draft saved", done);
    if (failed) setError(failed);
  }
  if (deleting) return <Sheet title={"Delete " + existing?.name + "?"} onClose={() => { if (!busy) setDeleting(false); }}
    foot={<><Button disabled={busy} onClick={() => setDeleting(false)}>Cancel</Button><Button kind="stop" busy={busy} onClick={() => void save()}>Delete profile</Button></>}>
    <Trouble text={error} /><p>This removes the profile from the directory and deletes its uploaded photo. To hide the profile temporarily, turn off publishing instead.</p>
  </Sheet>;

  return <Sheet title={!existing ? "Add a team member" : manage ? "Edit team member" : "Team member"}
    lead="The website refreshes published profiles in about a minute."
    onClose={() => { if (!busy && !working) close(); }}
    foot={<>
      {existing && remove && <Button kind="danger" disabled={busy || working} onClick={() => { setError(""); setDeleting(true); }}>Delete</Button>}
      <Button disabled={busy || working} onClick={close}>{manage ? "Cancel" : "Close"}</Button>
      {manage && <Button kind="main" busy={busy} disabled={working || !name.trim() || !role.trim()} onClick={() => void save()}>
        {published ? existing?.published ? "Save changes" : "Publish" : existing?.published ? "Move to draft" : "Save draft"}
      </Button>}
    </>}>
    <Trouble text={error} />
    <div className="d-row">
      {preview ?
        // eslint-disable-next-line @next/next/no-img-element -- Local preview or existing public seed photo.
        <img alt="Team portrait preview" width={104} height={130} style={{ borderRadius: 6, objectFit: "cover" }} src={preview} />
        : <span className="d-hint">{prior.busy ? "Opening photo…" : "Initials appear without a photo."}</span>}
      {manage && <div className="d-stack" style={{ gap: 8 }}>
        <FileButton accept="image/jpeg,image/png,image/webp" label={preview ? "Replace photo" : "Upload photo"} busy={working || busy} onFile={file => void photo(file)} />
        {(preview || prior.error) && <Button small disabled={blocked} onClick={() => setJpeg(null)}>Remove photo</Button>}
        {jpeg !== undefined && <Button small disabled={blocked} onClick={() => setJpeg(undefined)}>Undo photo change</Button>}
      </div>}
    </div>
    {prior.error && <Note tone="warn">{prior.error} <Button small onClick={prior.reload}>Retry</Button></Note>}
    <Field label="Name"><Text value={name} onChange={setName} required max={90} disabled={blocked} /></Field>
    <Field label="Role"><Text value={role} onChange={setRole} required max={100} disabled={blocked} /></Field>
    <Field label="Short bio" hint={bio.length + " / 360"}><Text value={bio} onChange={setBio} rows={4} max={360} disabled={blocked} /></Field>
    <Field label="Display position"><Pick value={position} options={positions} onChange={setPosition} disabled={blocked} /></Field>
    <Switch title="Blog only" note="Use this portrait on articles with the same byline. Keep it off the homepage and Team page." on={bylineOnly} onChange={setBylineOnly} disabled={blocked} />
    <Switch title="Publish on the website" note="Leave off to keep this profile and its uploaded photo private." on={published} onChange={setPublished} disabled={blocked} />
  </Sheet>;
}
