"use client";
import { useState } from "react";
import { useDesk } from "./context";
import { FileButton } from "./files";
import { preparePhoto } from "./portrait";
import { problem, type Read } from "./read";
import { Button, Field, Pick, Sheet, Text, Trouble, useAct } from "./ui";

type Writer = { name:string; photo:string|null; published:boolean };
export type Authors = { members:Writer[]; revision:string };
type Props = { read:Read<Authors>; value:string };
const team = "KampusOne team";
const key = (value:string) => value.trim().toLowerCase().replace(/\s+/g," ");
const matching = ({read,value}:Props) => read.data?.members.find(member => member.published && key(member.name) === key(value));

function Portrait({value,read}: Props) {
  const photo = matching({value,read})?.photo;
  const source = photo ? ["gideon","joshua","orobosa"].includes(photo)
    ? "https://www.kampusone.app/assets/images/team/"+photo+"-kampusone-team-640.webp"
    : "https://www.kampusone.app/api/v1/website/team/photo/"+encodeURIComponent(photo)
    : key(value) === key(team) ? "/brand/kampusone-symbol-gradient.svg" : "";
  const [failed,setFailed] = useState("");
  return source && failed!==source ?
    // eslint-disable-next-line @next/next/no-img-element -- Public team portrait or the official symbol.
    <img className="d-author-photo" width={40} height={40} alt="" src={source} onError={()=>setFailed(source)} />
    : <span className="d-author-photo" aria-hidden="true">{value.trim().slice(0,1).toUpperCase()}</span>;
}
export function AuthorPreview(props:Props) {
  return <div className="d-row"><Portrait {...props}/><strong>{props.value}</strong></div>;
}

export function AuthorChoice({read,value,choose}: Props & {choose(name:string):void}) {
  const {can} = useDesk(), [creating,setCreating] = useState(false);
  const [manual,setManual] = useState(false);
  const names = [team,...(read.data?.members.filter(row=>row.published).map(row=>row.name) ?? [])];
  if (value && !names.includes(value)) names.push(value);
  return <div className="d-stack d-stack--tight">
    <div className="d-byline">
      <Portrait value={value} read={read} />
      <Field label="Written by">
        <Pick value={manual?"":value} options={[...Array.from(new Set(names),name=>({value:name,label:name})),{value:"",label:"Enter a name"}]}
          onChange={name=>{setManual(!name);if(name)choose(name);}}/>
      </Field>
      {can("content.manage") && <Button small icon="plus" disabled={!read.data || read.busy} onClick={()=>setCreating(true)}>New author</Button>}
    </div>
    {manual && <Field label="Author name"><Text value={value} onChange={choose} max={120}/></Field>}
    {read.error && <div role="alert">Profiles could not load. <Button small onClick={read.reload}>Retry</Button></div>}
    {creating && read.data && <NewAuthor data={read.data} close={()=>setCreating(false)} done={name=>{
      setCreating(false);setManual(false);choose(name);read.reload();
    }}/>}
  </div>;
}

function NewAuthor({data,close,done}:{data:Authors;close():void;done(name:string):void}) {
  const [name,setName] = useState(""), [jpeg,setJpeg] = useState(""), [working,setWorking] = useState(false);
  const [error,setError] = useState(""), {act,busy} = useAct();
  async function prepare(file:File) {
    setWorking(true);setError("");setJpeg("");
    try {setJpeg(await preparePhoto(file));} catch(e) {setError(problem(e));} finally {setWorking(false);}
  }
  async function save() {
    const failed = await act("PUT","/v1/website/admin/team",{
      revision:data.revision, position:data.members.length+1, name:name.trim(), jpeg,
      role:"Writer",bio:"",published:true,bylineOnly:true,
    },"Author saved",()=>done(name.trim()));
    if(failed)setError(failed);
  }
  return <Sheet title="New author" lead="This public photo will appear on articles with this name. You can edit it later under Team." onClose={()=>{if(!busy)close();}}
    foot={<><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="main" busy={busy} disabled={working||!jpeg||name.trim().length<2} onClick={()=>void save()}>Save and select</Button></>}>
    <Trouble text={error}/>
    <Field label="Author name"><Text disabled={busy} value={name} onChange={setName} max={90} required/></Field>
    <div className="d-row">
      {jpeg &&
        // eslint-disable-next-line @next/next/no-img-element -- Preview the re-encoded local photo before upload.
        <img className="d-author-photo" alt="Author preview" src={"data:image/jpeg;base64,"+jpeg}/>}
      <FileButton label={jpeg?"Change picture":"Choose picture"} accept="image/png,image/jpeg,image/webp" busy={working||busy} onFile={file=>void prepare(file)}/>
    </div>
  </Sheet>;
}
